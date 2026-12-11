"""Attendance marking, correction and cancellation (Phase 4, ADR-019).

Flow: choose academic year -> semester -> division -> subject -> date and period
(`options`), load the roll (`sheet`), mark every student present, absent or on
approved leave and save (`create_session`). Saving again is a correction
(`update_session`); a lecture that did not happen is cancelled (`cancel_session`).

Rules
* Teachers work only on divisions and subjects they are assigned to (a class teacher
  covers every subject of their division); admins on their institution (scope.py).
  Anything else answers 404.
* One session per division, subject, date and period, and one record per student
  per session (database constraints). Creating an existing session answers 409
  `attendance_exists` with its id: open it and correct it instead.
* A teacher may create or correct attendance until `attendance_edit_window_hours`
  after it was first saved (lectures dated inside the window for new sessions).
  Later, only people with `attendance.correct` (college admins; grantable) may, and
  they must give a reason. Future dates are refused.
* Only statuses are accepted. Percentages are always computed from records
  (attendance_policy); unknown fields such as "percentage" are refused (422).
* Every mark and correction is written to attendance_record_changes (who, when,
  old -> new, reason) and summarised in audit_logs, in the same transaction.
* After every change the affected students' shortage status is re-evaluated
  (attendance_alerts), so a correction immediately clears or raises an alert.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import attendance_alerts, audit_service, scope
from services import attendance_policy as calc
from services.admin_common import db, institution_scope, page_meta, serialise
from services.attendance_policy import STATUSES, AttendancePolicy
from services.permissions import Permission, Role
from utils.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from utils.validation import Errors, date_field, int_field, present, string_field, uuid_field

CREATE_FIELDS = frozenset(
    {
        "division_id",
        "subject_id",
        "session_date",
        "period_no",
        "topic",
        "records",
        "reason",
        "cancelled",
        "cancel_reason",
    }
)
UPDATE_FIELDS = frozenset({"records", "topic", "reason"})
CANCEL_FIELDS = frozenset({"reason"})
RECORD_FIELDS = frozenset({"student_id", "status", "remarks"})


# ------------------------------------------------------------------ helpers


def _reject_unknown(body: dict[str, Any], allowed: frozenset[str], errors: Errors) -> None:
    """Refuse fields the API does not know (e.g. a typed-in "percentage"), at the top
    level and in each record, so nothing but statuses can ever be stored."""
    for key in body:
        if key not in allowed:
            errors.add(key, "Unknown field. Attendance is recorded as statuses only.")
    records = body.get("records")
    if isinstance(records, list):
        for index, item in enumerate(records):
            if isinstance(item, dict):
                for key in item:
                    if key not in RECORD_FIELDS:
                        errors.add(
                            f"records.{index}.{key}",
                            "Unknown field. Attendance is recorded as statuses only.",
                        )


def local_clock(conn: psycopg.Connection, institution_id: str) -> tuple[date, datetime]:
    """(today in the college's time zone, current timestamp)."""
    row = conn.execute(
        "select timezone, now() from public.institutions where id = %s", (institution_id,)
    ).fetchone()
    timezone, now = (row[0], row[1]) if row else ("Asia/Kolkata", datetime.now().astimezone())
    try:
        zone = ZoneInfo(timezone or "Asia/Kolkata")
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo("Asia/Kolkata")
    return now.astimezone(zone).date(), now


def _division(conn: psycopg.Connection, division_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select d.id::text as id, d.name, d.code, d.institution_id::text as institution_id,
                   d.semester_id::text as semester_id, sem.number as semester_number,
                   c.id::text as course_id, c.name as course_name, c.code as course_code,
                   ay.id::text as academic_year_id, ay.label as academic_year
            from public.divisions d
            join public.semesters sem on sem.id = d.semester_id
            join public.courses c on c.id = sem.course_id
            join public.academic_years ay on ay.id = sem.academic_year_id
            where d.id = %s and d.deleted_at is null
            """,
            (division_id,),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Class not found.")
    return row


def _subject(conn: psycopg.Connection, subject_id: str, semester_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select sub.id::text as id, sub.code, sub.name
            from public.subjects sub
            join public.semesters sem
              on sem.course_id = sub.course_id and sem.number = sub.semester_number
            where sub.id = %s and sem.id = %s and sub.deleted_at is null
            """,
            (subject_id, semester_id),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Subject not found for this class.")
    return row


def _ensure_access(
    conn: psycopg.Connection, user: CurrentUser, division_id: str, subject_id: str
) -> tuple[dict[str, Any], dict[str, Any]]:
    division = _division(conn, division_id)
    scope.ensure_division_access(conn, user, division_id, subject_id)
    subject = _subject(conn, subject_id, division["semester_id"])
    return division, subject


def _roll(conn: psycopg.Connection, division_id: str) -> list[dict[str, Any]]:
    """Students on the roll today: active enrollment in the division, active student."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as student_id, s.full_name, s.enrollment_no, e.roll_no
            from public.student_enrollments e
            join public.students s on s.id = e.student_id
            where e.division_id = %s and e.status = 'active'
              and s.status = 'active' and s.deleted_at is null
            order by e.roll_no nulls last, s.full_name
            """,
            (division_id,),
        )
        return cur.fetchall()


def _people(conn: psycopg.Connection, ids: set[str]) -> dict[str, str]:
    if not ids:
        return {}
    rows = conn.execute(
        "select id::text, full_name from public.profiles where id = any(%s::uuid[])",
        (list(ids),),
    ).fetchall()
    return {r[0]: r[1] for r in rows}


def rights(
    user: CurrentUser,
    *,
    submitted_at: datetime | None,
    session_date: date,
    policy: AttendancePolicy,
    today: date,
    now: datetime,
) -> dict[str, Any]:
    """What the caller may do with a lecture's attendance (already in scope)."""
    window = timedelta(hours=policy.edit_window_hours)
    can_correct = user.has(Permission.ATTENDANCE_CORRECT)
    if submitted_at is None:
        # New attendance: lectures dated inside the window (48 h = today and the two
        # days before), never in the future.
        earliest = today - timedelta(days=policy.edit_window_hours // 24)
        if session_date > today:
            return {
                "can_edit": False,
                "reason_required": False,
                "deadline": None,
                "message": "Attendance cannot be taken for a future date.",
            }
        within = session_date >= earliest
        deadline = None
    else:
        deadline = submitted_at + window
        within = now <= deadline
    if within:
        return {
            "can_edit": True,
            "reason_required": False,
            "deadline": deadline,
            "message": None,
        }
    if can_correct:
        return {
            "can_edit": True,
            "reason_required": True,
            "deadline": deadline,
            "message": "The teacher's edit window has passed: give a reason for this change.",
        }
    return {
        "can_edit": False,
        "reason_required": False,
        "deadline": deadline,
        "message": (
            "The edit window has passed. Ask a college administrator to correct this attendance."
        ),
    }


def _clean_records(
    body: dict[str, Any], errors: Errors, allowed_students: set[str], *, require_all: bool
) -> list[dict[str, Any]]:
    raw = body.get("records")
    if not isinstance(raw, list) or not raw:
        errors.add("records", "Mark at least one student.")
        return []
    seen: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    for index, item in enumerate(raw):
        prefix = f"records.{index}"
        if not isinstance(item, dict):
            errors.add(prefix, "Each record must be an object.")
            continue
        sub = Errors()
        student_id = uuid_field(item, "student_id", sub)
        status = item.get("status")
        if status not in STATUSES:
            sub.add("status", "Choose present, absent or approved leave.")
        remarks = string_field(item, "remarks", sub, required=False, max_length=500)
        for field, messages in sub.fields.items():
            for message in messages:
                errors.add(f"{prefix}.{field}", message)
        if student_id is None or sub.fields:
            continue
        if student_id in seen:
            errors.add(f"{prefix}.student_id", "This student is listed twice.")
            continue
        if student_id not in allowed_students:
            errors.add(f"{prefix}.student_id", "This student is not on this class's roll.")
            continue
        seen.add(student_id)
        cleaned.append({"student_id": student_id, "status": status, "remarks": remarks})
    if require_all and not errors.fields:
        missing = allowed_students - seen
        if missing:
            errors.add(
                "records",
                f"Mark every student on the roll: {len(missing)} not marked.",
            )
    return cleaned


def _counts(records: list[dict[str, Any]]) -> dict[str, int]:
    return {s: sum(1 for r in records if r["status"] == s) for s in STATUSES}


def _require_reason(right: dict[str, Any], reason: str | None) -> None:
    if not right["can_edit"]:
        raise ForbiddenError(right["message"], code="edit_window_closed")
    if right["reason_required"] and not reason:
        raise ValidationError(
            "Give a reason for this change.",
            details={"reason": ["Give a reason: the teacher's edit window has passed."]},
        )


# ------------------------------------------------------------------ options


def options(user: CurrentUser) -> dict[str, Any]:
    """Every (academic year, semester, division, subject) the caller may take
    attendance for, flattened; the screen builds its cascading selects from it."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if user.role is Role.TEACHER:
            institution_id = user.institution_id
            cur.execute(
                """
                select distinct ay.id::text as academic_year_id, ay.label as academic_year,
                       ay.is_current, sem.id::text as semester_id, sem.number as semester_number,
                       c.code as course_code, c.name as course_name,
                       d.id::text as division_id, d.name as division_name,
                       d.code as division_code, sub.id::text as subject_id,
                       sub.code as subject_code, sub.name as subject_name,
                       bool_or(ta.assignment_type = 'class_teacher')
                           over (partition by d.id) as is_class_teacher
                from public.teacher_assignments ta
                join public.teachers t on t.id = ta.teacher_id
                join public.divisions d on d.id = ta.division_id and d.deleted_at is null
                join public.semesters sem on sem.id = d.semester_id
                join public.courses c on c.id = sem.course_id
                join public.academic_years ay on ay.id = sem.academic_year_id
                join public.subjects sub
                  on sub.course_id = sem.course_id and sub.semester_number = sem.number
                 and sub.deleted_at is null
                 and (ta.assignment_type = 'class_teacher' or sub.id = ta.subject_id)
                where t.profile_id = %s and ta.is_active and t.status = 'active'
                  and t.deleted_at is null
                order by ay.label desc, c.code, sem.number, d.name, sub.code
                """,
                (user.profile_id,),
            )
        else:
            institution_id = institution_scope(user, conn)
            cur.execute(
                """
                select ay.id::text as academic_year_id, ay.label as academic_year,
                       ay.is_current, sem.id::text as semester_id, sem.number as semester_number,
                       c.code as course_code, c.name as course_name,
                       d.id::text as division_id, d.name as division_name,
                       d.code as division_code, sub.id::text as subject_id,
                       sub.code as subject_code, sub.name as subject_name,
                       true as is_class_teacher
                from public.divisions d
                join public.semesters sem on sem.id = d.semester_id
                join public.courses c on c.id = sem.course_id and c.deleted_at is null
                join public.academic_years ay on ay.id = sem.academic_year_id
                join public.subjects sub
                  on sub.course_id = sem.course_id and sub.semester_number = sem.number
                 and sub.deleted_at is null
                where d.institution_id = %s and d.deleted_at is null
                order by ay.label desc, c.code, sem.number, d.name, sub.code
                """,
                (institution_id,),
            )
        rows = cur.fetchall()
        policy = calc.load_policy(conn, institution_id) if institution_id else None
        periods = (
            conn.execute(
                "select coalesce((settings->>'periods_per_day')::int, 8) "
                "from public.institutions where id = %s",
                (institution_id,),
            ).fetchone()
            if institution_id
            else None
        )
        today, _ = local_clock(conn, institution_id) if institution_id else (date.today(), None)
    return {
        "classes": serialise(rows),
        "periods_per_day": int(periods[0]) if periods else 8,
        "today": today.isoformat(),
        "policy": policy.describe() if policy else None,
        "can_correct": user.has(Permission.ATTENDANCE_CORRECT),
    }


# ------------------------------------------------------------------ sheet / read


def _session_row(conn: psycopg.Connection, session_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select ses.id::text as id, ses.institution_id::text as institution_id,
                   ses.division_id::text as division_id, ses.subject_id::text as subject_id,
                   ses.session_date, ses.period_no, ses.topic, ses.status, ses.cancel_reason,
                   ses.submitted_at, ses.created_by::text as created_by, ses.created_at,
                   ses.last_edited_by::text as last_edited_by, ses.last_edited_at,
                   ses.edit_count, ses.teacher_id::text as teacher_id
            from public.attendance_sessions ses
            where ses.id = %s
            """,
            (session_id,),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Attendance session not found.")
    return row


def _session_detail(
    conn: psycopg.Connection, user: CurrentUser, session: dict[str, Any]
) -> dict[str, Any]:
    division = _division(conn, session["division_id"])
    subject = _subject(conn, session["subject_id"], division["semester_id"])
    policy = calc.load_policy(conn, session["institution_id"])
    today, now = local_clock(conn, session["institution_id"])
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select ar.student_id::text as student_id, s.full_name, s.enrollment_no,
                   e.roll_no, ar.status, ar.remarks, ar.marked_by::text as marked_by,
                   ar.marked_at, ar.updated_at
            from public.attendance_records ar
            join public.students s on s.id = ar.student_id
            left join public.student_enrollments e
              on e.student_id = ar.student_id and e.division_id = %s
            where ar.session_id = %s
            order by e.roll_no nulls last, s.full_name
            """,
            (session["division_id"], session["id"]),
        )
        records = cur.fetchall()
        cur.execute(
            """
            select c.id::text as id, c.student_id::text as student_id, s.full_name,
                   c.change_type, c.old_status, c.new_status, c.old_remarks, c.new_remarks,
                   c.reason, c.changed_by::text as changed_by, c.changed_at
            from public.attendance_record_changes c
            join public.students s on s.id = c.student_id
            where c.session_id = %s
            order by c.changed_at desc, s.full_name
            """,
            (session["id"],),
        )
        changes = cur.fetchall()
    people = _people(
        conn,
        {
            p
            for p in [session["created_by"], session["last_edited_by"]]
            + [r["marked_by"] for r in records]
            + [c["changed_by"] for c in changes]
            if p
        },
    )
    for record in records:
        record["marked_by_name"] = people.get(record["marked_by"] or "")
    for change in changes:
        change["changed_by_name"] = people.get(change["changed_by"] or "")
    # Students on today's roll who have no record in this session yet (joined later).
    recorded = {r["student_id"] for r in records}
    unrecorded = [s for s in _roll(conn, session["division_id"]) if s["student_id"] not in recorded]
    right = rights(
        user,
        submitted_at=session["submitted_at"],
        session_date=session["session_date"],
        policy=policy,
        today=today,
        now=now,
    )
    return serialise(
        {
            **session,
            "division": division,
            "subject": subject,
            "created_by_name": people.get(session["created_by"] or ""),
            "last_edited_by_name": people.get(session["last_edited_by"] or ""),
            "records": records,
            "unrecorded_students": unrecorded,
            "counts": _counts(records),
            "changes": changes,
            "rights": right,
        }
    )


def sheet(
    user: CurrentUser, division_id: str, subject_id: str, session_date: str, period_no: int
) -> dict[str, Any]:
    """The marking sheet for one lecture: the existing session if attendance was taken,
    otherwise today's roll with what the caller may do."""
    with db().connection() as conn:
        division, subject = _ensure_access(conn, user, division_id, subject_id)
        row = conn.execute(
            """
            select id::text from public.attendance_sessions
            where division_id = %s and subject_id = %s and session_date = %s and period_no = %s
            """,
            (division_id, subject_id, session_date, period_no),
        ).fetchone()
        if row:
            return {
                "exists": True,
                "session": _session_detail(conn, user, _session_row(conn, row[0])),
            }
        policy = calc.load_policy(conn, division["institution_id"])
        today, now = local_clock(conn, division["institution_id"])
        right = rights(
            user,
            submitted_at=None,
            session_date=date.fromisoformat(session_date),
            policy=policy,
            today=today,
            now=now,
        )
        return serialise(
            {
                "exists": False,
                "division": division,
                "subject": subject,
                "session_date": session_date,
                "period_no": period_no,
                "students": _roll(conn, division_id),
                "rights": right,
            }
        )


def get_session(user: CurrentUser, session_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        session = _session_row(conn, session_id)
        scope.ensure_division_access(conn, user, session["division_id"], session["subject_id"])
        detail = _session_detail(conn, user, session)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select ev.id::text as id, ev.student_id::text as student_id, s.full_name,
                       ev.subject_id::text as subject_id, ev.event_type, ev.condition,
                       ev.notification_count, ev.created_at
                from public.attendance_alert_events ev
                join public.students s on s.id = ev.student_id
                where ev.source_session_id = %s
                order by ev.created_at, s.full_name
                """,
                (session_id,),
            )
            detail["alert_events"] = serialise(cur.fetchall())
        return detail


def list_sessions(
    user: CurrentUser,
    *,
    division_id: str | None,
    subject_id: str | None,
    date_from: str | None,
    date_to: str | None,
    status: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution_id = (
            user.institution_id if user.role is Role.TEACHER else institution_scope(user, conn)
        )
        cur.execute(
            """
            select ses.id::text as id, ses.session_date, ses.period_no, ses.status, ses.topic,
                   ses.cancel_reason, ses.submitted_at, ses.last_edited_at, ses.edit_count,
                   d.id::text as division_id, d.name as division_name, d.code as division_code,
                   sub.id::text as subject_id, sub.code as subject_code,
                   sub.name as subject_name, sem.number as semester_number,
                   p.full_name as marked_by_name,
                   count(ar.id) filter (where ar.status = 'present') as present,
                   count(ar.id) filter (where ar.status = 'absent') as absent,
                   count(ar.id) filter (where ar.status = 'approved_leave') as approved_leave,
                   count(*) over () as _total
            from public.attendance_sessions ses
            join public.divisions d on d.id = ses.division_id
            join public.semesters sem on sem.id = d.semester_id
            join public.subjects sub on sub.id = ses.subject_id
            left join public.profiles p on p.id = ses.created_by
            left join public.attendance_records ar on ar.session_id = ses.id
            where ses.institution_id = %(institution)s
              and (%(teacher)s::uuid is null or exists (
                    select 1 from public.teacher_assignments ta
                    join public.teachers t on t.id = ta.teacher_id
                    where ta.division_id = ses.division_id and ta.is_active
                      and t.profile_id = %(teacher)s::uuid and t.status = 'active'
                      and t.deleted_at is null
                      and (ta.assignment_type = 'class_teacher' or ta.subject_id = ses.subject_id)))
              and (%(division)s::uuid is null or ses.division_id = %(division)s::uuid)
              and (%(subject)s::uuid is null or ses.subject_id = %(subject)s::uuid)
              and (%(date_from)s::date is null or ses.session_date >= %(date_from)s::date)
              and (%(date_to)s::date is null or ses.session_date <= %(date_to)s::date)
              and (%(status)s::text is null or ses.status = %(status)s::text)
            group by ses.id, d.id, sub.id, sem.number, p.full_name
            order by ses.session_date desc, ses.period_no desc, d.name, sub.code
            limit %(limit)s offset %(offset)s
            """,
            {
                "institution": institution_id,
                "teacher": user.profile_id if user.role is Role.TEACHER else None,
                "division": division_id,
                "subject": subject_id,
                "date_from": date_from,
                "date_to": date_to,
                "status": status,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    return serialise(rows), page_meta(page, page_size, rows)


# ------------------------------------------------------------------ writes


def _write_changes(
    conn: psycopg.Connection,
    *,
    institution_id: str,
    session_id: str,
    changes: list[dict[str, Any]],
    actor: str,
    reason: str | None,
) -> None:
    with conn.cursor() as cur:
        cur.executemany(
            """
            insert into public.attendance_record_changes
                (institution_id, session_id, student_id, change_type, old_status, new_status,
                 old_remarks, new_remarks, reason, changed_by)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            [
                (
                    institution_id,
                    session_id,
                    c["student_id"],
                    c["change_type"],
                    c.get("old_status"),
                    c["new_status"],
                    c.get("old_remarks"),
                    c.get("new_remarks"),
                    reason,
                    actor,
                )
                for c in changes
            ],
        )


def _evaluate(
    conn: psycopg.Connection,
    *,
    division: dict[str, Any],
    subject_id: str,
    student_ids: list[str],
    session_id: str,
    user: CurrentUser,
    today: date,
) -> list[dict[str, Any]]:
    return attendance_alerts.evaluate(
        conn,
        institution_id=division["institution_id"],
        semester_id=division["semester_id"],
        student_ids=student_ids,
        subject_ids=[subject_id],
        source_session_id=session_id,
        actor_profile_id=user.profile_id,
        today=today,
    )


def create_session(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, CREATE_FIELDS, errors)
    division_id = uuid_field(body, "division_id", errors)
    subject_id = uuid_field(body, "subject_id", errors)
    session_date = date_field(body, "session_date", errors)
    period_no = int_field(body, "period_no", errors, minimum=1, maximum=12)
    topic = string_field(body, "topic", errors, required=False, max_length=300)
    reason = string_field(body, "reason", errors, required=False, max_length=500)
    cancelled = body.get("cancelled", False)
    if not isinstance(cancelled, bool):
        errors.add("cancelled", "Must be true or false.")
        cancelled = False
    cancel_reason = string_field(body, "cancel_reason", errors, required=cancelled, max_length=500)
    errors.raise_if_any()
    division_id, subject_id = present(division_id), present(subject_id)
    lecture_date = date.fromisoformat(present(session_date))
    assert period_no is not None

    with db().connection() as conn:
        division, subject = _ensure_access(conn, user, division_id, subject_id)
        institution_id = division["institution_id"]
        policy = calc.load_policy(conn, institution_id)
        today, now = local_clock(conn, institution_id)
        periods = conn.execute(
            "select coalesce((settings->>'periods_per_day')::int, 8) from public.institutions "
            "where id = %s",
            (institution_id,),
        ).fetchone()
        if periods and period_no > int(periods[0]):
            raise ValidationError(
                details={"period_no": [f"This college has {periods[0]} periods."]}
            )
        right = rights(
            user, submitted_at=None, session_date=lecture_date, policy=policy, today=today, now=now
        )
        _require_reason(right, reason)

        roll = _roll(conn, division_id)
        records: list[dict[str, Any]] = []
        if not cancelled:
            if not roll:
                raise ValidationError("No students are enrolled in this class.", code="empty_roll")
            errors = Errors()
            records = _clean_records(
                body, errors, {s["student_id"] for s in roll}, require_all=True
            )
            errors.raise_if_any()

        teacher_id = user.teacher_id if user.role is Role.TEACHER else None
        with conn.cursor() as cur:
            cur.execute(
                """
                insert into public.attendance_sessions
                    (institution_id, division_id, subject_id, teacher_id, session_date,
                     period_no, topic, status, cancel_reason, submitted_at, created_by)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                on conflict (division_id, subject_id, session_date, period_no) do nothing
                returning id::text
                """,
                (
                    institution_id,
                    division_id,
                    subject_id,
                    teacher_id,
                    lecture_date,
                    period_no,
                    topic,
                    "cancelled" if cancelled else "submitted",
                    cancel_reason if cancelled else None,
                    now,
                    user.profile_id,
                ),
            )
            inserted = cur.fetchone()
        if inserted is None:
            existing = conn.execute(
                """
                select id::text from public.attendance_sessions
                where division_id = %s and subject_id = %s and session_date = %s
                  and period_no = %s
                """,
                (division_id, subject_id, lecture_date, period_no),
            ).fetchone()
            raise ConflictError(
                "Attendance for this lecture has already been taken. Open it to make a correction.",
                code="attendance_exists",
                details={"session_id": existing[0] if existing else None},
            )
        session_id = inserted[0]
        events: list[dict[str, Any]] = []
        if records:
            with conn.cursor() as cur:
                cur.executemany(
                    """
                    insert into public.attendance_records
                        (institution_id, session_id, student_id, status, remarks, marked_by,
                         marked_at)
                    values (%s, %s, %s, %s, %s, %s, %s)
                    """,
                    [
                        (
                            institution_id,
                            session_id,
                            r["student_id"],
                            r["status"],
                            r["remarks"],
                            user.profile_id,
                            now,
                        )
                        for r in records
                    ],
                )
            _write_changes(
                conn,
                institution_id=institution_id,
                session_id=session_id,
                changes=[
                    {
                        "student_id": r["student_id"],
                        "change_type": "marked",
                        "new_status": r["status"],
                        "new_remarks": r["remarks"],
                    }
                    for r in records
                ],
                actor=user.profile_id,
                reason=reason,
            )
            events = _evaluate(
                conn,
                division=division,
                subject_id=subject_id,
                student_ids=[r["student_id"] for r in records],
                session_id=session_id,
                user=user,
                today=today,
            )
        audit_service.record(
            conn,
            "attendance.cancelled" if cancelled else "attendance.marked",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution_id,
            entity_type="attendance_session",
            entity_id=session_id,
            metadata={
                "division": division["code"],
                "subject": subject["code"],
                "session_date": lecture_date.isoformat(),
                "period_no": period_no,
                **_counts(records),
                "cancel_reason": cancel_reason if cancelled else None,
                "reason": reason,
                "late_entry": right["reason_required"],
                "alert_events": len(events),
            },
        )
        detail = _session_detail(conn, user, _session_row(conn, session_id))
    detail["alert_events"] = events
    return detail


def update_session(user: CurrentUser, session_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, UPDATE_FIELDS, errors)
    reason = string_field(body, "reason", errors, required=False, max_length=500)
    topic_given = "topic" in body
    topic = string_field(body, "topic", errors, required=False, max_length=300)
    errors.raise_if_any()

    with db().connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "select id from public.attendance_sessions where id = %s for update", (session_id,)
            )
            if cur.fetchone() is None:
                raise NotFoundError("Attendance session not found.")
        session = _session_row(conn, session_id)
        division, subject = _ensure_access(
            conn, user, session["division_id"], session["subject_id"]
        )
        if session["status"] == "cancelled":
            raise ConflictError(
                "This lecture was cancelled; its attendance cannot be changed.",
                code="session_cancelled",
            )
        institution_id = session["institution_id"]
        policy = calc.load_policy(conn, institution_id)
        today, now = local_clock(conn, institution_id)
        right = rights(
            user,
            submitted_at=session["submitted_at"],
            session_date=session["session_date"],
            policy=policy,
            today=today,
            now=now,
        )
        _require_reason(right, reason)

        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select student_id::text as student_id, status, remarks
                from public.attendance_records where session_id = %s
                """,
                (session_id,),
            )
            current = {r["student_id"]: r for r in cur.fetchall()}
        allowed = set(current) | {s["student_id"] for s in _roll(conn, session["division_id"])}
        errors = Errors()
        records = _clean_records(body, errors, allowed, require_all=False)
        errors.raise_if_any()

        changes: list[dict[str, Any]] = []
        for record in records:
            old = current.get(record["student_id"])
            if old is None:
                changes.append(
                    {
                        "student_id": record["student_id"],
                        "change_type": "marked",
                        "new_status": record["status"],
                        "new_remarks": record["remarks"],
                    }
                )
            elif old["status"] != record["status"] or (old["remarks"] or None) != record["remarks"]:
                changes.append(
                    {
                        "student_id": record["student_id"],
                        "change_type": "corrected",
                        "old_status": old["status"],
                        "new_status": record["status"],
                        "old_remarks": old["remarks"],
                        "new_remarks": record["remarks"],
                    }
                )
        topic_changed = topic_given and topic != session["topic"]
        if not changes and not topic_changed:
            raise ValidationError("Nothing changed.", code="no_changes")

        with conn.cursor() as cur:
            for change in changes:
                if change["change_type"] == "marked":
                    cur.execute(
                        """
                        insert into public.attendance_records
                            (institution_id, session_id, student_id, status, remarks,
                             marked_by, marked_at)
                        values (%s, %s, %s, %s, %s, %s, %s)
                        """,
                        (
                            institution_id,
                            session_id,
                            change["student_id"],
                            change["new_status"],
                            change["new_remarks"],
                            user.profile_id,
                            now,
                        ),
                    )
                else:
                    cur.execute(
                        """
                        update public.attendance_records
                        set status = %s, remarks = %s
                        where session_id = %s and student_id = %s
                        """,
                        (
                            change["new_status"],
                            change["new_remarks"],
                            session_id,
                            change["student_id"],
                        ),
                    )
            cur.execute(
                """
                update public.attendance_sessions
                set topic = case when %s then %s else topic end,
                    last_edited_by = %s, last_edited_at = %s, edit_count = edit_count + 1
                where id = %s
                """,
                (topic_changed, topic, user.profile_id, now, session_id),
            )
        if changes:
            _write_changes(
                conn,
                institution_id=institution_id,
                session_id=session_id,
                changes=changes,
                actor=user.profile_id,
                reason=reason,
            )
        events = (
            _evaluate(
                conn,
                division=division,
                subject_id=session["subject_id"],
                student_ids=[c["student_id"] for c in changes],
                session_id=session_id,
                user=user,
                today=today,
            )
            if changes
            else []
        )
        audit_service.record(
            conn,
            "attendance.corrected",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution_id,
            entity_type="attendance_session",
            entity_id=session_id,
            metadata={
                "division": division["code"],
                "subject": subject["code"],
                "session_date": session["session_date"].isoformat(),
                "period_no": session["period_no"],
                "changes": [
                    {
                        "student_id": c["student_id"],
                        "from": c.get("old_status"),
                        "to": c["new_status"],
                    }
                    for c in changes
                ],
                "topic_changed": topic_changed,
                "reason": reason,
                "after_window": right["reason_required"],
                "alert_events": len(events),
            },
        )
        detail = _session_detail(conn, user, _session_row(conn, session_id))
    detail["alert_events"] = events
    return detail


def cancel_session(user: CurrentUser, session_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Mark a lecture as not held. Its records stay (history) but stop counting."""
    errors = Errors()
    _reject_unknown(body, CANCEL_FIELDS, errors)
    reason = string_field(body, "reason", errors, max_length=500)
    errors.raise_if_any()
    with db().connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "select id from public.attendance_sessions where id = %s for update", (session_id,)
            )
            if cur.fetchone() is None:
                raise NotFoundError("Attendance session not found.")
        session = _session_row(conn, session_id)
        division, subject = _ensure_access(
            conn, user, session["division_id"], session["subject_id"]
        )
        if session["status"] == "cancelled":
            raise ConflictError("This lecture is already cancelled.", code="session_cancelled")
        institution_id = session["institution_id"]
        policy = calc.load_policy(conn, institution_id)
        today, now = local_clock(conn, institution_id)
        right = rights(
            user,
            submitted_at=session["submitted_at"],
            session_date=session["session_date"],
            policy=policy,
            today=today,
            now=now,
        )
        if not right["can_edit"]:
            raise ForbiddenError(right["message"], code="edit_window_closed")
        conn.execute(
            """
            update public.attendance_sessions
            set status = 'cancelled', cancel_reason = %s, last_edited_by = %s,
                last_edited_at = %s, edit_count = edit_count + 1
            where id = %s
            """,
            (reason, user.profile_id, now, session_id),
        )
        students = [
            r[0]
            for r in conn.execute(
                "select student_id::text from public.attendance_records where session_id = %s",
                (session_id,),
            ).fetchall()
        ]
        events = _evaluate(
            conn,
            division=division,
            subject_id=session["subject_id"],
            student_ids=students,
            session_id=session_id,
            user=user,
            today=today,
        )
        audit_service.record(
            conn,
            "attendance.cancelled",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution_id,
            entity_type="attendance_session",
            entity_id=session_id,
            metadata={
                "division": division["code"],
                "subject": subject["code"],
                "session_date": session["session_date"].isoformat(),
                "period_no": session["period_no"],
                "reason": reason,
                "records_excluded": len(students),
                "alert_events": len(events),
            },
        )
        detail = _session_detail(conn, user, _session_row(conn, session_id))
    detail["alert_events"] = events
    return detail
