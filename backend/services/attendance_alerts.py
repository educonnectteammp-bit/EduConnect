"""Low-attendance alerts (notification trigger NT-01, ADR-020).

`evaluate()` runs inside the transaction that saved, corrected or cancelled
attendance, for the students that change touched. For each student it recomputes the
overall semester percentage (and, with alert scope "overall_and_subject", the
percentage of the affected subjects) through attendance_policy, compares it with the
student's last known position (attendance_alert_states) and acts on transitions:

    not short -> short        event "crossed_below": alert the guardians now
    short -> still short      event "reminder" once every `cooldown_days`
    short -> not short        event "recovered": state cleared; guardians are told only
                              when `attendance_notify_on_recovery` is on (A-23)

Every event stores the condition that fired it (percentage, threshold, counts,
policy). A unique dedupe_key per rule and event (the episode start and, for reminders,
the cooldown period number) makes a second alert for the same event impossible, even
when two saves run at the same time: the state row is locked, and the event insert
uses ON CONFLICT DO NOTHING.

Notifications are created as `pending` rows, one per guardian who receives
notifications, personalised with the guardian's and student's names. Guardians with a
login see them in their inbox at once; external delivery (email, WhatsApp) is the
notification phase's job, which reads the same rows.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from services import attendance_policy as calc
from services.attendance_policy import AttendancePolicy, Summary

logger = logging.getLogger(__name__)

RULE_CODE = "attendance_low"


@dataclass(frozen=True)
class Scope:
    """One position a student is judged on: overall (subject None) or one subject."""

    student_id: str
    semester_id: str
    subject_id: str | None


def _fmt(value: Decimal | None) -> str:
    if value is None:
        return "-"
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return text


def _active_semester(conn: psycopg.Connection, student_id: str) -> str | None:
    row = conn.execute(
        """
        select d.semester_id::text
        from public.student_enrollments e
        join public.divisions d on d.id = e.division_id
        where e.student_id = %s and e.status = 'active'
        order by e.created_at desc limit 1
        """,
        (student_id,),
    ).fetchone()
    return row[0] if row else None


def evaluate(
    conn: psycopg.Connection,
    *,
    institution_id: str,
    semester_id: str,
    student_ids: list[str],
    subject_ids: list[str] | None,
    source_session_id: str | None,
    actor_profile_id: str | None,
    today: date,
    now: datetime | None = None,
    policy: AttendancePolicy | None = None,
) -> list[dict[str, Any]]:
    """Re-evaluate the given students; returns the events created (for the response
    and the audit log). `subject_ids=None` re-evaluates every subject with records."""
    if not student_ids:
        return []
    policy = policy or calc.load_policy(conn, institution_id)
    now = now or conn.execute("select now()").fetchone()[0]  # type: ignore[index]

    overall = calc.student_summaries(
        conn,
        policy,
        institution_id=institution_id,
        semester_id=semester_id,
        student_ids=student_ids,
    )
    per_subject: dict[tuple[str, str], Summary] = {}
    if policy.alerts_per_subject:
        per_subject = calc.student_subject_summaries(
            conn,
            policy,
            institution_id=institution_id,
            semester_id=semester_id,
            student_ids=student_ids,
            subject_ids=subject_ids,
        )

    events: list[dict[str, Any]] = []
    for student_id in student_ids:
        summary = overall.get(student_id, calc.summarise(calc.Counts(), policy))
        event = _judge(
            conn,
            Scope(student_id, semester_id, None),
            summary,
            policy=policy,
            institution_id=institution_id,
            source_session_id=source_session_id,
            actor_profile_id=actor_profile_id,
            today=today,
            now=now,
        )
        if event:
            events.append(event)
        if not policy.alerts_per_subject:
            continue
        subjects = (
            subject_ids
            if subject_ids is not None
            else sorted({sub for (stu, sub) in per_subject if stu == student_id})
        )
        for subject_id in subjects:
            summary = per_subject.get(
                (student_id, subject_id), calc.summarise(calc.Counts(), policy)
            )
            event = _judge(
                conn,
                Scope(student_id, semester_id, subject_id),
                summary,
                policy=policy,
                institution_id=institution_id,
                source_session_id=source_session_id,
                actor_profile_id=actor_profile_id,
                today=today,
                now=now,
            )
            if event:
                events.append(event)
    return events


def evaluate_student(
    conn: psycopg.Connection,
    *,
    institution_id: str,
    student_id: str,
    actor_profile_id: str | None,
    today: date,
) -> list[dict[str, Any]]:
    """Re-evaluate one student for their current semester (e.g. after a policy change
    or from the sweep command)."""
    semester_id = _active_semester(conn, student_id)
    if semester_id is None:
        return []
    return evaluate(
        conn,
        institution_id=institution_id,
        semester_id=semester_id,
        student_ids=[student_id],
        subject_ids=None,
        source_session_id=None,
        actor_profile_id=actor_profile_id,
        today=today,
    )


def _lock_state(
    conn: psycopg.Connection, scope: Scope, institution_id: str
) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, is_short, short_since, last_alert_at
            from public.attendance_alert_states
            where student_id = %s and semester_id = %s
              and subject_id is not distinct from %s::uuid
            for update
            """,
            (scope.student_id, scope.semester_id, scope.subject_id),
        )
        return cur.fetchone()


def _judge(
    conn: psycopg.Connection,
    scope: Scope,
    summary: Summary,
    *,
    policy: AttendancePolicy,
    institution_id: str,
    source_session_id: str | None,
    actor_profile_id: str | None,
    today: date,
    now: datetime,
) -> dict[str, Any] | None:
    state = _lock_state(conn, scope, institution_id)
    if state is None:
        # Nothing known yet: only create a row once there is something to judge.
        if summary.counted == 0:
            return None
        conn.execute(
            """
            insert into public.attendance_alert_states
                (institution_id, student_id, semester_id, subject_id, attended, absent,
                 approved_leave, counted, percentage, threshold, is_short, short_since,
                 evaluated_at)
            values (%s, %s, %s, %s, 0, 0, 0, 0, null, %s, false, null, %s)
            on conflict (student_id, semester_id, subject_id) do nothing
            """,
            (
                institution_id,
                scope.student_id,
                scope.semester_id,
                scope.subject_id,
                policy.threshold,
                now,
            ),
        )
        state = _lock_state(conn, scope, institution_id)
        assert state is not None

    was_short: bool = state["is_short"]
    short_since: datetime | None = state["short_since"]
    last_alert_at: datetime | None = state["last_alert_at"]
    event_type: str | None = None
    period = 0

    if summary.is_short and not was_short:
        event_type = "crossed_below"
        short_since = now
        last_alert_at = now
    elif summary.is_short and was_short:
        assert short_since is not None
        cooldown = timedelta(days=policy.cooldown_days)
        if last_alert_at is None or now - last_alert_at >= cooldown:
            event_type = "reminder"
            period = int((now - short_since) / cooldown)
            last_alert_at = now
    elif not summary.is_short and was_short:
        event_type = "recovered"

    episode = short_since
    if event_type == "recovered":
        short_since = None

    conn.execute(
        """
        update public.attendance_alert_states
        set attended = %s, absent = %s, approved_leave = %s, counted = %s, percentage = %s,
            threshold = %s, is_short = %s, short_since = %s, last_alert_at = %s,
            evaluated_at = %s
        where id = %s
        """,
        (
            summary.attended,
            summary.counts.absent,
            summary.counts.approved_leave,
            summary.counted,
            summary.percentage,
            policy.threshold,
            summary.is_short,
            short_since,
            last_alert_at,
            now,
            state["id"],
        ),
    )
    if event_type is None:
        return None

    assert episode is not None
    subject_part = scope.subject_id or "overall"
    dedupe_key = (
        f"{RULE_CODE}:{scope.student_id}:{scope.semester_id}:{subject_part}:"
        f"{episode.isoformat()}:{event_type}:{period}"
    )
    condition = {
        **summary.as_dict(),
        "threshold": float(policy.threshold),
        "leave_policy": policy.leave_policy,
        "min_sessions": policy.min_sessions,
        "scope": "subject" if scope.subject_id else "overall",
        "evaluated_on": today.isoformat(),
        "alerts_enabled": policy.alerts_enabled,
    }
    notify = policy.alerts_enabled and (
        event_type in ("crossed_below", "reminder") or policy.notify_on_recovery
    )
    context = _context(conn, scope) if notify else None
    guardians = context["guardians"] if context else []
    condition["guardians_notified"] = len(guardians)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            insert into public.attendance_alert_events
                (institution_id, student_id, semester_id, subject_id, rule_code, event_type,
                 condition, source_session_id, notification_count, dedupe_key, created_by)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            on conflict (dedupe_key) do nothing
            returning id::text as id
            """,
            (
                institution_id,
                scope.student_id,
                scope.semester_id,
                scope.subject_id,
                RULE_CODE,
                event_type,
                Jsonb(condition),
                source_session_id,
                len(guardians),
                dedupe_key,
                actor_profile_id,
            ),
        )
        inserted = cur.fetchone()
    if inserted is None:
        return None  # the same event was already recorded: no second alert

    if context:
        _notify_guardians(
            conn,
            context=context,
            event_id=inserted["id"],
            event_type=event_type,
            dedupe_key=dedupe_key,
            scope=scope,
            summary=summary,
            policy=policy,
            institution_id=institution_id,
            actor_profile_id=actor_profile_id,
            today=today,
        )
    return {
        "id": inserted["id"],
        "student_id": scope.student_id,
        "subject_id": scope.subject_id,
        "event_type": event_type,
        "percentage": condition["percentage"],
        "notifications": len(guardians),
    }


def _context(conn: psycopg.Connection, scope: Scope) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.full_name as student_name, sem.number as semester_number,
                   c.name as course_name, i.name as college_name, i.code as college_code,
                   sub.name as subject_name, sub.code as subject_code
            from public.students s
            join public.semesters sem on sem.id = %(semester)s
            join public.courses c on c.id = sem.course_id
            join public.institutions i on i.id = s.institution_id
            left join public.subjects sub on sub.id = %(subject)s::uuid
            where s.id = %(student)s
            """,
            {
                "semester": scope.semester_id,
                "subject": scope.subject_id,
                "student": scope.student_id,
            },
        )
        context = cur.fetchone() or {}
        cur.execute(
            """
            select pa.id::text as parent_id, pa.full_name, pa.profile_id::text as profile_id,
                   sp.relationship
            from public.student_parents sp
            join public.parents pa on pa.id = sp.parent_id and pa.deleted_at is null
            where sp.student_id = %s and sp.receives_notifications
            order by sp.is_primary desc, pa.full_name
            """,
            (scope.student_id,),
        )
        context["guardians"] = cur.fetchall()
    return context


def _message(
    event_type: str,
    guardian: str,
    context: dict[str, Any],
    summary: Summary,
    policy: AttendancePolicy,
    today: date,
) -> tuple[str, str]:
    first_name = (context.get("student_name") or "Your ward").split()[0]
    where = (
        f"{context['subject_code']} {context['subject_name']}"
        if context.get("subject_code")
        else f"all subjects of {context.get('course_name', '')} semester "
        f"{context.get('semester_number', '')}".strip()
    )
    pct = _fmt(summary.percentage)
    threshold = _fmt(policy.threshold)
    day = today.strftime("%d %b %Y")
    college = context.get("college_code") or context.get("college_name") or "EduConnect"
    if event_type == "recovered":
        title = f"Attendance back above {threshold}%"
        body = (
            f"Dear {guardian}, {first_name}'s attendance in {where} is now {pct}% as of {day}, "
            f"at or above the required {threshold}%. - {college}"
        )
    else:
        title = f"Attendance below {threshold}%"
        body = (
            f"Dear {guardian}, {first_name}'s attendance in {where} is {pct}% as of {day}, "
            f"below the required {threshold}% ({summary.attended} of {summary.counted} "
            "lectures). Please sign in to EduConnect for subject-wise details or contact the "
            f"class teacher. - {college}"
        )
    return title, body


def _notify_guardians(
    conn: psycopg.Connection,
    *,
    event_id: str,
    event_type: str,
    dedupe_key: str,
    scope: Scope,
    summary: Summary,
    policy: AttendancePolicy,
    institution_id: str,
    actor_profile_id: str | None,
    today: date,
    context: dict[str, Any],
) -> int:
    created = 0
    for guardian in context["guardians"]:
        title, body = _message(event_type, guardian["full_name"], context, summary, policy, today)
        data = {
            "event_id": event_id,
            "event_type": event_type,
            "student_id": scope.student_id,
            "student_name": context.get("student_name"),
            "guardian_name": guardian["full_name"],
            "subject_id": scope.subject_id,
            "subject_code": context.get("subject_code"),
            "semester_id": scope.semester_id,
            "attendance_percent": (
                float(summary.percentage) if summary.percentage is not None else None
            ),
            "attended": summary.attended,
            "counted": summary.counted,
            "threshold": float(policy.threshold),
            "date": today.isoformat(),
        }
        with conn.cursor() as cur:
            cur.execute(
                """
                insert into public.notifications
                    (institution_id, template_code, category, priority, title, body, data,
                     source_type, source_id, dedupe_key, status, created_by)
                values (%s, %s, 'attendance', %s, %s, %s, %s, 'attendance_alert_event', %s,
                        %s, 'pending', %s)
                on conflict (dedupe_key) do nothing
                returning id
                """,
                (
                    institution_id,
                    RULE_CODE if event_type != "recovered" else f"{RULE_CODE}_recovered",
                    "important" if event_type != "recovered" else "normal",
                    title,
                    body,
                    Jsonb(data),
                    event_id,
                    f"{dedupe_key}:{guardian['parent_id']}",
                    actor_profile_id,
                ),
            )
            row = cur.fetchone()
            if row is None:
                continue
            cur.execute(
                """
                insert into public.notification_recipients
                    (institution_id, notification_id, profile_id, parent_id, student_id)
                values (%s, %s, %s, %s, %s)
                """,
                (
                    institution_id,
                    row[0],
                    guardian["profile_id"],
                    guardian["parent_id"],
                    scope.student_id,
                ),
            )
        created += 1
    return created
