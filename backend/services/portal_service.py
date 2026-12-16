"""The parent and student portal home (Phase 9, ADR-039).

    GET /portal/dashboard?student_id=   one screen of everything a family needs today

A parent sees the children linked to them and picks one (the first by name when no
student_id is given); a student always sees themselves and cannot pick anyone else.
Every part is built by the module that owns it, with the same scope check it applies
on its own screen, so the dashboard can never show more than those screens do:

    attendance  attendance_reports.student_report  (policy, overall and per subject)
    fees        student_fee_service.student_overview (respects the college's student
                visibility: full, status only, or hidden)
    results     result_service  (published results only; no marks before publication)
    forms       form_portal_service.overview
    documents   document_service.student_documents
    notices     announcement_service.feed / events  (what this viewer may read)
    inbox       admin_misc_service.my_notifications  (the caller's own notifications)

A student_id outside the caller's scope answers 404, like every other portal call.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any

from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import (
    admin_misc_service,
    announcement_service,
    attendance_reports,
    document_service,
    form_portal_service,
    result_service,
    scope,
    student_fee_service,
)
from services.admin_common import db, serialise
from services.permissions import Role
from utils.errors import ForbiddenError, NotFoundError

DEADLINE_DAYS = 30
LIST_SIZE = 5

_STUDENTS_SQL = """
    select s.id::text as id, s.full_name, s.enrollment_no, s.status,
           c.name as course_name, c.code as course_code, d.name as division_name,
           sem.number as semester_number, e.roll_no, {relationship}
    from public.students s
    join public.courses c on c.id = s.course_id
    left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
    left join public.divisions d on d.id = e.division_id
    left join public.semesters sem on sem.id = e.semester_id
"""


def portal_students(user: CurrentUser) -> list[dict[str, Any]]:
    """The students this portal user may see: a parent's linked children (with the
    relationship), or the student themselves."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if user.role is Role.PARENT:
            cur.execute(
                _STUDENTS_SQL.format(relationship="sp.relationship, sp.is_primary")
                + """
                join public.student_parents sp on sp.student_id = s.id
                join public.parents pa on pa.id = sp.parent_id
                where pa.profile_id = %s and pa.deleted_at is null and s.deleted_at is null
                  and s.institution_id = %s
                order by s.full_name
                """,
                (user.profile_id, user.institution_id),
            )
        elif user.role is Role.STUDENT:
            cur.execute(
                _STUDENTS_SQL.format(relationship="null::text as relationship, null as is_primary")
                + " where s.profile_id = %s and s.deleted_at is null",
                (user.profile_id,),
            )
        else:
            return []
        return serialise(cur.fetchall())


def _attendance(user: CurrentUser, student_id: str) -> dict[str, Any]:
    report = attendance_reports.student_report(user, student_id=student_id)
    subjects = report["subjects"]
    semester = next((s for s in report["semesters"] if s["id"] == report["semester_id"]), None)
    return {
        "semester": semester,
        "threshold": report["policy"]["threshold"],
        "overall": report["overall"],
        "subjects": [
            {
                k: s.get(k)
                for k in ("id", "code", "name", "attended", "counted", "percentage", "is_short")
            }
            for s in subjects
        ],
        "short_subjects": [
            {"code": s["code"], "name": s["name"], "percentage": s["percentage"]}
            for s in subjects
            if s.get("is_short")
        ],
        "is_short": bool(
            (report["overall"] or {}).get("is_short") or any(s.get("is_short") for s in subjects)
        ),
        "recent": report["history"][:LIST_SIZE],
        "today": report["today"],
        "days": report["days"],
    }


def _fees(user: CurrentUser, student_id: str) -> dict[str, Any]:
    try:
        data = student_fee_service.student_overview(user, student_id)
    except ForbiddenError:
        # The college shares fee details with parents only (register §6).
        return {"visibility": "hidden"}
    open_fees = [
        f for f in data["fees"] if f.get("display_status") in ("unpaid", "partial", "overdue")
    ]
    keep = ("id", "name", "category", "due_date", "display_status", "balance")
    return {
        "visibility": data["visibility"],
        "today": data["today"],
        "summary": data["summary"],
        "pending": [{k: f[k] for k in keep if k in f} for f in open_fees],
        "recent_payments": [
            {
                k: p.get(k)
                for k in ("id", "fee_name", "receipt_no", "amount", "paid_at", "method", "status")
            }
            for p in data["payments"][:3]
        ],
    }


def _results(user: CurrentUser, student_id: str) -> dict[str, Any]:
    results = result_service.student_results(user, student_id)
    progress = result_service.progress(user, student_id)
    return {
        "latest": results["results"][0] if results["results"] else None,
        "published_count": len(results["results"]),
        "upcoming": [
            {k: e[k] for k in ("id", "name", "exam_type_name", "starts_on", "ends_on", "papers")}
            for e in results["upcoming"]
        ],
        "progress": {
            "average_percentage": progress["average_percentage"],
            "passed_count": progress["passed_count"],
            "failed_count": progress["failed_count"],
            "trend": [
                {
                    "examination_id": e["examination_id"],
                    "examination_name": e["examination_name"],
                    "percentage": e["percentage"],
                    "result": e["result"],
                }
                for e in progress["examinations"]
            ],
        },
    }


def _forms(user: CurrentUser, student_id: str) -> dict[str, Any]:
    data = form_portal_service.overview(user, student_id)
    pending = [f for f in data["forms"] if f["status"] in ("pending", "resubmission_requested")]
    return {"summary": data["summary"], "pending": pending[:LIST_SIZE]}


def _documents(user: CurrentUser, student_id: str) -> dict[str, Any]:
    docs = document_service.student_documents(user, student_id)["documents"]
    counts = {"pending": 0, "verified": 0, "rejected": 0}
    for d in docs:
        if d["verification_status"] in counts:
            counts[d["verification_status"]] += 1
    return {"total": len(docs), **counts, "recent": docs[:3]}


def _day(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value)
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).date()
    except ValueError:
        return None


def _deadlines(
    today: date,
    fees: dict[str, Any],
    forms: dict[str, Any],
    results: dict[str, Any],
    events: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Fee due dates, form closing dates, examinations and events in the next
    DEADLINE_DAYS days (overdue fees and forms included), soonest first."""
    horizon = today + timedelta(days=DEADLINE_DAYS)
    items: list[dict[str, Any]] = []
    for f in fees.get("pending", []):
        due = _day(f.get("due_date"))
        if due and due <= horizon:
            items.append(
                {
                    "kind": "fee",
                    "id": f["id"],
                    "title": f["name"],
                    "date": due,
                    "overdue": due < today,
                }
            )
    for f in forms.get("pending", []):
        due = _day(f.get("due_at"))
        if due and due <= horizon:
            items.append(
                {
                    "kind": "form",
                    "id": f["id"],
                    "title": f["title"],
                    "date": due,
                    "overdue": due < today,
                }
            )
    for e in results.get("upcoming", []):
        start = _day(e.get("starts_on"))
        if start and today <= start <= horizon:
            items.append(
                {"kind": "exam", "id": e["id"], "title": e["name"], "date": start, "overdue": False}
            )
    for e in events:
        start = _day(e.get("event_starts_at"))
        if start and today <= start <= horizon:
            items.append(
                {
                    "kind": "event",
                    "id": e["id"],
                    "title": e["title"],
                    "date": start,
                    "overdue": False,
                }
            )
    items.sort(key=lambda i: (i["date"], i["kind"]))
    return serialise(items)


def dashboard(user: CurrentUser, student_id: str | None) -> dict[str, Any]:
    students = portal_students(user)
    ids = [s["id"] for s in students]
    if student_id is not None and student_id not in ids:
        raise NotFoundError("Student not found.")
    selected = student_id or (ids[0] if ids else None)

    notices, notice_meta = announcement_service.feed(
        user, kind=None, unread=False, page=1, page_size=LIST_SIZE
    )
    events = announcement_service.events(user, include_past=False)
    inbox, inbox_meta = admin_misc_service.my_notifications(
        user, unread_only=False, page=1, page_size=LIST_SIZE
    )
    out: dict[str, Any] = {
        "viewer": {"role": user.role.value, "full_name": user.full_name},
        "students": students,
        "selected_student_id": selected,
        "announcements": {"items": notices, "unread": notice_meta["unread"]},
        "events": events[:LIST_SIZE],
        "notifications": {"items": inbox, "unread": inbox_meta["unread"]},
        "student": None,
    }
    if selected is None:
        return out

    with db().connection() as conn:
        # Belt and braces: the list above is already scoped.
        scope.ensure_student_access(conn, user, selected)
    attendance = _attendance(user, selected)
    fees = _fees(user, selected)
    results = _results(user, selected)
    forms = _forms(user, selected)
    documents = _documents(user, selected)
    today = _day(attendance["today"]) or date.today()
    out["student"] = {
        "profile": next(s for s in students if s["id"] == selected),
        "attendance": attendance,
        "fees": fees,
        "results": results,
        "forms": forms,
        "documents": documents,
        "deadlines": _deadlines(today, fees, forms, results, events),
    }
    return serialise(out)
