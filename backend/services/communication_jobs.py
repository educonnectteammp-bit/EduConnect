"""Automatic messages for forms, announcements and events (Phase 7, ADR-033).

One run per college (python -m tasks.communications, or "Run reminders now"):

1. Publish scheduled announcements whose time has come and notify their audience.
   One that expired before its time goes back to draft and is never sent.
2. Add newly matching students to open forms (e.g. a student enrolled after the
   form was published).
3. New-form notices for assignments of forms that have opened.
4. Form reminders, to the student and every guardian who receives notifications,
   only while the assignment is pending or returned for correction and the form is
   published (a closed form gets no reminders):
       incomplete   every form_incomplete_reminder_days after assignment (or after the
                    request for correction), at most 4, outside the deadline window
       due          form_deadline_reminder_days before the closing date, and the day
                    before
       overdue      when the closing date passes, then every form_overdue_reminder_days,
                    form_overdue_reminder_max in all
5. Reminders for important and urgent events starting within event_reminder_hours.

Every message has a dedupe key, so the run is safe to repeat as often as wanted
(every 10-15 minutes is recommended, so scheduled announcements go out on time).
Each run is logged in reminder_runs with its counts.
"""

from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from services import announcement_service, notify
from services.fee_calc import institution_zone
from services.institution_service import load_settings

INCOMPLETE_MAX = 4
INCOMPLETE = ("pending", "resubmission_requested")

_ASSIGNMENT = """
    select a.id::text as id, a.student_id::text as student_id, a.status, a.assigned_at,
           a.reviewed_at, a.review_notes, f.id::text as form_id, f.title, f.due_at, f.opens_at,
           f.published_at, f.institution_id::text as institution_id
    from public.student_form_assignments a
    join public.forms f on f.id = a.form_id
    join public.students s on s.id = a.student_id and s.deleted_at is null and s.status = 'active'
"""
_OPEN_ASSIGNMENTS = (
    _ASSIGNMENT
    + """
    where f.status = 'published' and f.deleted_at is null
      and (f.opens_at is null or f.opens_at <= now())
"""
)


def _now() -> datetime:
    return datetime.now(UTC)


def _date(value: datetime | None, zone: Any) -> str:
    if value is None:
        return ""
    return value.astimezone(zone).strftime("%d %b %Y, %I:%M %p").replace(" 0", " ")


def _send_form(
    conn: psycopg.Connection,
    row: dict[str, Any],
    *,
    code: str,
    key: str,
    message: Any,
    actor: str | None,
    priority: str = "normal",
    extra: dict[str, Any] | None = None,
) -> int:
    recipients = notify.students_and_guardians(conn, [row["student_id"]])
    return notify.send(
        conn,
        institution=row["institution_id"],
        category="form",
        template_code=code,
        recipients=recipients,
        key=lambda r: f"{key}:{r.key}",
        message=message,
        data=lambda r: {
            "form_id": row["form_id"],
            "assignment_id": row["id"],
            "student_id": row["student_id"],
            "student_name": r.student_name,
            **(extra or {}),
        },
        source_type="form",
        source_id=row["form_id"],
        created_by=actor,
        priority=priority,
    )


def _due_text(row: dict[str, Any], zone: Any) -> str:
    return f" by {_date(row['due_at'], zone)}" if row["due_at"] else ""


def notify_assigned(conn: psycopg.Connection, form_id: str, actor: str | None) -> int:
    """New-form notices for this form's open, untouched assignments (once each)."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _OPEN_ASSIGNMENTS
            + " and f.id = %s and a.status = 'pending' and a.submission_count = 0",
            (form_id,),
        )
        rows = cur.fetchall()
    return _assigned(conn, rows, actor)


def _assigned(conn: psycopg.Connection, rows: list[dict[str, Any]], actor: str | None) -> int:
    sent = 0
    for row in rows:
        zone = institution_zone(conn, row["institution_id"])
        college = notify.college_name(conn, row["institution_id"])
        sent += _send_form(
            conn,
            row,
            code="form_assigned",
            key=f"form_assigned:{row['id']}",
            message=lambda r, row=row, zone=zone, college=college: (
                f"New form: {row['title']}",
                f'Dear {r.name}, {notify.whose(r)} form "{row["title"]}" is ready to fill in'
                f"{_due_text(row, zone)}. Open EduConnect to submit it. - {college}",
            ),
            actor=actor,
        )
    return sent


def notify_review(conn: psycopg.Connection, assignment_id: str, status: str, actor: str) -> int:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _ASSIGNMENT + " where a.id = %s",
            (assignment_id,),
        )
        row = cur.fetchone()
    if row is None:  # pragma: no cover - the caller just updated it
        return 0
    college = notify.college_name(conn, row["institution_id"])
    version = conn.execute(
        "select submission_count from public.student_form_assignments where id = %s",
        (assignment_id,),
    ).fetchone()
    remarks = row["review_notes"] or ""

    def message(r: notify.Recipient) -> tuple[str, str]:
        greeting = f'Dear {r.name}, {notify.whose(r)} form "{row["title"]}"'
        if status == "approved":
            return (f"Form approved: {row['title']}", f"{greeting} has been approved. - {college}")
        if status == "resubmission_requested":
            return (
                f"Correction needed: {row['title']}",
                f"{greeting} was returned for correction: {remarks} Please submit it again in "
                f"EduConnect. - {college}",
            )
        return (
            f"Form rejected: {row['title']}",
            f"{greeting} was rejected: {remarks} Contact the college office for help. - {college}",
        )

    return _send_form(
        conn,
        row,
        code=f"form_{status}",
        key=f"form_review:{assignment_id}:{version[0] if version else 0}:{status}",
        message=message,
        actor=actor,
        priority="normal" if status == "approved" else "important",
        extra={"status": status},
    )


def notify_reopened(
    conn: psycopg.Connection, assignment_id: str, until: datetime, actor: str
) -> int:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _ASSIGNMENT + " where a.id = %s",
            (assignment_id,),
        )
        row = cur.fetchone()
    if row is None:  # pragma: no cover - the caller just updated it
        return 0
    zone = institution_zone(conn, row["institution_id"])
    college = notify.college_name(conn, row["institution_id"])
    return _send_form(
        conn,
        row,
        code="form_reopened",
        key=f"form_reopened:{assignment_id}:{until.isoformat()}",
        message=lambda r: (
            f"Form reopened: {row['title']}",
            f'Dear {r.name}, the college has reopened {notify.whose(r)} form "{row["title"]}" '
            f"until {_date(until, zone)}. Open EduConnect to submit it. - {college}",
        ),
        actor=actor,
        priority="important",
    )


def manual_form_reminder(conn: psycopg.Connection, form_id: str, actor: str) -> int:
    """'Remind now' from the form page: once per student per day."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _OPEN_ASSIGNMENTS + " and f.id = %s and a.status = any(%s)",
            (form_id, list(INCOMPLETE)),
        )
        rows = cur.fetchall()
    if not rows:
        return 0
    zone = institution_zone(conn, rows[0]["institution_id"])
    college = notify.college_name(conn, rows[0]["institution_id"])
    today = _now().astimezone(zone).date().isoformat()
    sent = 0
    for row in rows:
        sent += _send_form(
            conn,
            row,
            code="form_reminder",
            key=f"form_manual:{row['id']}:{today}",
            message=lambda r, row=row: (
                f"Reminder: {row['title']}",
                f'Dear {r.name}, {notify.whose(r)} form "{row["title"]}" is not complete yet'
                f"{_due_text(row, zone)}. Please submit it in EduConnect. - {college}",
            ),
            actor=actor,
        )
    return sent


def form_reminders(conn: psycopg.Connection, institution: str) -> dict[str, int]:
    settings = load_settings(conn, institution)
    counts = {"form_assigned": 0, "form_incomplete": 0, "form_due": 0, "form_overdue": 0}
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _OPEN_ASSIGNMENTS + " and f.institution_id = %s and a.status = any(%s)",
            (institution, list(INCOMPLETE)),
        )
        rows = cur.fetchall()
    if not rows:
        return counts
    counts["form_assigned"] = _assigned(conn, [r for r in rows if r["status"] == "pending"], None)
    if not settings["form_reminders_enabled"]:
        return counts
    zone = institution_zone(conn, institution)
    college = notify.college_name(conn, institution)
    lead = settings["form_deadline_reminder_days"]
    every = settings["form_incomplete_reminder_days"]
    overdue_every = settings["form_overdue_reminder_days"]
    overdue_max = settings["form_overdue_reminder_max"]
    now = _now()
    day = 86400.0
    for row in rows:
        due = row["due_at"]
        if due is not None and due <= now:
            n = int((now - due).total_seconds() // (overdue_every * day))
            if n < overdue_max:
                counts["form_overdue"] += _send_form(
                    conn,
                    row,
                    code="form_overdue",
                    key=f"form_overdue:{row['id']}:{n}",
                    message=lambda r, row=row: (
                        f"Overdue: {row['title']}",
                        f'Dear {r.name}, {notify.whose(r)} form "{row["title"]}" was due on '
                        f"{_date(row['due_at'], zone)} and has not been completed. It can still "
                        f"be submitted, marked late, until the college closes it. - {college}",
                    ),
                    actor=None,
                    priority="important",
                )
            continue
        if due is not None:
            days_left = math.ceil((due - now).total_seconds() / day)
            if days_left <= lead:
                marker = 1 if days_left <= 1 else lead
                counts["form_due"] += _send_form(
                    conn,
                    row,
                    code="form_due",
                    key=f"form_due:{row['id']}:{marker}",
                    message=lambda r, row=row, marker=marker: (
                        f"Due {'tomorrow' if marker == 1 else f'in {marker} days'}: {row['title']}",
                        f'Dear {r.name}, {notify.whose(r)} form "{row["title"]}" closes on '
                        f"{_date(row['due_at'], zone)}. Please submit it in EduConnect. "
                        f"- {college}",
                    ),
                    actor=None,
                    priority="important" if marker == 1 else "normal",
                )
                continue
        since = row["reviewed_at"] if row["status"] == "resubmission_requested" else None
        since = since or max(
            d for d in (row["assigned_at"], row["opens_at"], row["published_at"]) if d is not None
        )
        n = int((now - since).total_seconds() // (every * day))
        if 1 <= n <= INCOMPLETE_MAX:
            phase = "c" if row["status"] == "resubmission_requested" else "p"
            counts["form_incomplete"] += _send_form(
                conn,
                row,
                code="form_incomplete",
                key=f"form_incomplete:{row['id']}:{phase}{n}",
                message=lambda r, row=row: (
                    f"Not complete yet: {row['title']}",
                    f'Dear {r.name}, {notify.whose(r)} form "{row["title"]}" is still waiting'
                    f"{_due_text(row, zone)}. Please complete it in EduConnect. - {college}",
                ),
                actor=None,
            )
    return counts


def sync_open_forms(conn: psycopg.Connection, institution: str) -> int:
    from services.form_service import sync_assignments

    rows = conn.execute(
        "select id::text from public.forms where institution_id = %s and status = 'published' "
        "and deleted_at is null",
        (institution,),
    ).fetchall()
    return sum(sync_assignments(conn, None, r[0])["assigned"] for r in rows)


def run_institution(
    conn: psycopg.Connection,
    institution: str,
    *,
    trigger: str = "scheduled",
    actor: str | None = None,
) -> dict[str, Any]:
    run = conn.execute(
        "insert into public.reminder_runs (institution_id, trigger_kind, triggered_by) "
        "values (%s, %s, %s) returning id::text, started_at",
        (institution, trigger, actor),
    ).fetchone()
    assert run is not None
    announcements = announcement_service.publish_due(conn, institution)
    counts: dict[str, int] = {
        "announcements_published": announcements["published"],
        "announcement_notifications": announcements["notifications"],
        "announcements_expired_unsent": announcements["expired_unsent"],
        "students_added_to_forms": sync_open_forms(conn, institution),
    }
    counts.update(form_reminders(conn, institution))
    counts["event_reminders"] = announcement_service.event_reminders(conn, institution)
    conn.execute(
        "update public.reminder_runs set counts = %s, finished_at = now() where id = %s",
        (Jsonb(counts), run[0]),
    )
    return {"id": run[0], "started_at": run[1].isoformat(), "counts": counts}


def run_all(conn: psycopg.Connection) -> list[dict[str, Any]]:
    """Every active college, each in its own transaction."""
    institutions = conn.execute(
        "select id::text, code from public.institutions where deleted_at is null "
        "and status = 'active' order by code"
    ).fetchall()
    conn.commit()
    results = []
    for institution_id, code in institutions:
        with conn.transaction():
            result = run_institution(conn, institution_id)
        results.append({"institution": code, **result})
    return results
