"""Template variables for one notification and recipient (ADR-037).

The producing modules store the facts of the event in notifications.data (ids, amounts,
percentages). The values a template shows are built here, at planning time, from that
data and the records it points to (the fee event, the form assignment, the
announcement, the examination), formatted for people: dates in the college's time zone,
amounts in rupees with Indian digit grouping, percentages without trailing zeros.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

import psycopg
from psycopg.rows import dict_row

from services.fee_calc import METHOD_LABELS, rupees

KIND_LABELS = {
    "announcement": "Announcement",
    "notice": "College notice",
    "exam_schedule": "Examination schedule",
    "event": "Event",
}


def pct(value: Any) -> str:
    if value is None or value == "":
        return ""
    number = Decimal(str(value)).quantize(Decimal("0.01"))
    text = f"{number:f}".rstrip("0").rstrip(".")
    return text or "0"


def day(value: Any, zone: Any) -> str:
    if value is None or value == "":
        return ""
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value) if "T" in value else date.fromisoformat(value)
        except ValueError:
            return value
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            value = value.astimezone(zone)
        return value.strftime("%d %b %Y").lstrip("0")
    return value.strftime("%d %b %Y").lstrip("0")


def moment(value: Any, zone: Any) -> str:
    if value is None or value == "":
        return ""
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value)
        except ValueError:
            return value
    if value.tzinfo is not None:
        value = value.astimezone(zone)
    return value.strftime("%d %b %Y, %I:%M %p").lstrip("0").replace(" 0", " ")


def _one(conn: psycopg.Connection, query: str, params: tuple[Any, ...]) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(query, params)
        return cur.fetchone() or {}


def _attendance(conn: psycopg.Connection, data: dict[str, Any], zone: Any) -> dict[str, Any]:
    subject = "all subjects"
    if data.get("subject_id"):
        row = _one(
            conn,
            "select code, name from public.subjects where id = %s",
            (data["subject_id"],),
        )
        if row:
            subject = f"{row['code']} {row['name']}"
        elif data.get("subject_code"):
            subject = str(data["subject_code"])
    return {
        "attendance_percentage": pct(data.get("attendance_percent")),
        "required_percentage": pct(data.get("threshold")),
        "subject_name": subject,
        "attended": data.get("attended", ""),
        "conducted": data.get("counted", ""),
        "as_of_date": day(data.get("date"), zone),
    }


def _fee(conn: psycopg.Connection, data: dict[str, Any], zone: Any, today: date) -> dict[str, Any]:
    cond: dict[str, Any] = {}
    if data.get("event_id"):
        row = _one(
            conn,
            "select condition from public.fee_notification_events where id = %s",
            (data["event_id"],),
        )
        cond = row.get("condition") or {}
    due = data.get("due_date") or cond.get("due_date")
    days_overdue: Any = cond.get("days_overdue")
    if days_overdue is None and due:
        try:
            days_overdue = max((today - date.fromisoformat(str(due)[:10])).days, 0)
        except ValueError:
            days_overdue = ""
    method = cond.get("method")
    return {
        "fee_name": data.get("fee_name") or "",
        "amount_due": rupees(data.get("balance", cond.get("balance", 0)) or 0),
        "due_date": day(due, zone),
        "days_overdue": days_overdue if days_overdue is not None else "",
        "late_fee": rupees(cond.get("late_fee_total") or 0),
        "amount_paid": rupees(data.get("amount") or cond.get("amount") or 0),
        "payment_method": METHOD_LABELS.get(str(method), "") if method else "",
        "receipt_no": data.get("receipt_no") or cond.get("receipt_no") or "",
    }


def _result(conn: psycopg.Connection, data: dict[str, Any]) -> dict[str, Any]:
    name = data.get("examination_name")
    if not name and data.get("examination_id"):
        name = _one(
            conn, "select name from public.examinations where id = %s", (data["examination_id"],)
        ).get("name")
    passed = str(data.get("result") or "").lower()
    result = {"pass": "Passed", "passed": "Passed"}.get(passed, "Not passed" if passed else "")
    percentage = pct(data.get("percentage"))
    grade = data.get("grade") or ""
    summary = ", ".join(x for x in (result, f"{percentage}%" if percentage else "") if x)
    if grade:
        summary += f" ({grade})"
    return {
        "examination_name": name or "",
        "result": result,
        "percentage": percentage,
        "grade": grade,
        "result_summary": summary,
    }


def _form(conn: psycopg.Connection, data: dict[str, Any], zone: Any) -> dict[str, Any]:
    row: dict[str, Any] = {}
    if data.get("assignment_id"):
        row = _one(
            conn,
            """
            select f.title, f.due_at, a.review_notes, a.reopened_until
            from public.student_form_assignments a
            join public.forms f on f.id = a.form_id
            where a.id = %s
            """,
            (data["assignment_id"],),
        )
    elif data.get("form_id"):
        row = _one(conn, "select title, due_at from public.forms where id = %s", (data["form_id"],))
    return {
        "form_title": row.get("title") or "",
        "due_date": moment(row.get("due_at"), zone) if row.get("due_at") else "no closing date",
        "review_remarks": row.get("review_notes") or "",
        "reopened_until": moment(row.get("reopened_until"), zone),
    }


def _timetable(data: dict[str, Any]) -> dict[str, Any]:
    return {
        "examination_name": data.get("examination_name") or "",
        "subject_name": data.get("subject_name") or "",
        "exam_date": data.get("exam_date") or "",
        "exam_time": data.get("exam_time") or "",
        "venue": data.get("venue") or "",
    }


def _announcement(conn: psycopg.Connection, data: dict[str, Any], zone: Any) -> dict[str, Any]:
    row: dict[str, Any] = {}
    if data.get("announcement_id"):
        row = _one(
            conn,
            "select title, kind, event_starts_at, event_venue from public.announcements "
            "where id = %s",
            (data["announcement_id"],),
        )
    return {
        "announcement_title": row.get("title") or "",
        "announcement_kind": KIND_LABELS.get(row.get("kind") or "", "Announcement"),
        "event_date": moment(row.get("event_starts_at"), zone),
        "event_venue": row.get("event_venue") or "the college",
    }


def build(
    conn: psycopg.Connection,
    *,
    notification: dict[str, Any],
    recipient_kind: str,
    recipient_name: str,
    student_name: str | None,
    college_name: str,
    portal_url: str,
    zone: Any,
    today: date,
) -> dict[str, Any]:
    data = notification.get("data") or {}
    student = student_name or data.get("student_name") or ""
    variables: dict[str, Any] = {
        "recipient_name": recipient_name,
        "parent_name": recipient_name,
        "student_name": student,
        "student_first_name": student.split()[0] if student else "",
        "whose": "Your" if recipient_kind == "student" or not student else f"{student}'s",
        "college_name": college_name,
        "portal_url": portal_url,
        "message_title": notification.get("title") or "",
        "message_body": notification.get("body") or "",
    }
    category = notification.get("category")
    if notification.get("template_code") == "exam_timetable_changed":
        variables.update(_timetable(data))
    elif category == "attendance":
        variables.update(_attendance(conn, data, zone))
    elif category == "fee":
        variables.update(_fee(conn, data, zone, today))
    elif category == "exam":
        variables.update(_result(conn, data))
    elif category == "form":
        variables.update(_form(conn, data, zone))
    elif category == "announcement":
        variables.update(_announcement(conn, data, zone))
    return variables


def sample(code_variables: tuple[str, ...]) -> dict[str, Any]:
    """Example values for the template preview in the admin app."""
    examples: dict[str, Any] = {
        "recipient_name": "Sunita Patil",
        "parent_name": "Sunita Patil",
        "student_name": "Aarav Patil",
        "student_first_name": "Aarav",
        "whose": "Aarav Patil's",
        "college_name": "Your College",
        "portal_url": "https://portal.example.edu",
        "message_title": "Message title",
        "message_body": "The full text of the in-app message appears here.",
        "attendance_percentage": "68.5",
        "required_percentage": "75",
        "subject_name": "CS201 Data Structures",
        "attended": "37",
        "conducted": "54",
        "as_of_date": "8 Dec 2026",
        "fee_name": "Tuition fee, semester 3",
        "amount_due": "Rs. 12,500.00",
        "due_date": "15 Dec 2026",
        "days_overdue": "5",
        "late_fee": "Rs. 250.00",
        "amount_paid": "Rs. 5,000.00",
        "payment_method": "UPI",
        "receipt_no": "RC-2026-0142",
        "examination_name": "Semester 3 end-semester examination",
        "result": "Passed",
        "percentage": "77.5",
        "grade": "Distinction",
        "result_summary": "Passed, 77.5% (Distinction)",
        "form_title": "Scholarship application",
        "review_remarks": "Please attach the income certificate.",
        "reopened_until": "20 Dec 2026, 5:00 PM",
        "announcement_title": "Annual sports day",
        "announcement_kind": "Event",
        "event_date": "12 Dec 2026, 9:00 AM",
        "event_venue": "College ground",
        "exam_date": "18 Dec 2026",
        "exam_time": "10:00 AM to 1:00 PM",
        "venue": "Hall A",
    }
    return {name: examples.get(name, "") for name in code_variables}
