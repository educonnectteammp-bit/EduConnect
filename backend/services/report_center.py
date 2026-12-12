"""Central reports (Phase 10, ADR-043).

One catalogue of the fourteen reports the prompt lists, one set of filters, and one
CSV/PDF export path. Every number is computed from the database when the report is
asked for; nothing is stored or hard-coded. Administrators only (register §11):
teachers keep the class-scoped reports of Phases 4 and 6.

    GET /reports                    the catalogue: each report's filters
    GET /reports/options            values for the filter lists (this college only)
    GET /reports/<key>?filters…&format=json|csv|pdf

Filters (each report accepts the subset it lists; any other filter answers 422):
    from, to (dates), academic_year_id, semester_id, department_id, course_id,
    division_id, subject_id, student_id, notification_type, delivery_status, channel,
    examination_id, form_id, parent_id, status

Every id must belong to the administrator's college, otherwise 404, like every other
out-of-scope record (A-41). Where an existing report already computes something
(attendance percentages with the leave policy, fee balances, examination results),
this module calls it instead of computing it a second way.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import attendance_policy as att
from services import attendance_reports, exam_calc, exam_reports, result_service
from services import fee_calc as fees
from services.admin_common import db, institution_scope, serialise
from services.notifications.admin import DELIVERY_STATUSES
from services.notifications.catalogue import TRIGGERS
from utils.errors import NotFoundError
from utils.validation import Errors

MAX_ROWS = 5000
MAX_RANGE_DAYS = 400

ACADEMIC = ("academic_year_id", "semester_id", "department_id", "course_id", "division_id")

STATUS_CHOICES: dict[str, tuple[str, ...]] = {
    "students": ("active", "inactive", "graduated", "dropped", "suspended"),
    "fee-collection": ("collected", "awaiting_clearance", "bounced", "reversed"),
    "fee-pending": ("overdue", "unpaid", "partial"),
    "form-submissions": (
        "pending",
        "overdue",
        "submitted",
        "approved",
        "rejected",
        "resubmission_requested",
    ),
    "incomplete-documents": ("missing", "rejected", "awaiting_verification"),
}

CHANNEL_NAMES = {"email": "Email", "whatsapp": "WhatsApp", "push": "Mobile push"}


@dataclass(frozen=True)
class ReportDef:
    key: str
    title: str
    group: str
    description: str
    filters: tuple[str, ...]
    required: tuple[str, ...] = ()


CATALOGUE: tuple[ReportDef, ...] = (
    ReportDef(
        "students",
        "Student information",
        "Students",
        "Students with course, class, contact details and guardians.",
        (*ACADEMIC, "student_id", "status"),
    ),
    ReportDef(
        "attendance-daily",
        "Daily attendance",
        "Attendance",
        "Every lecture of one day (the From date), with present, absent and leave.",
        ("from", "division_id", "subject_id"),
        ("from",),
    ),
    ReportDef(
        "attendance-monthly",
        "Monthly attendance",
        "Attendance",
        "One class for the month of the From date: each student per subject.",
        ("from", "division_id", "subject_id"),
        ("from", "division_id"),
    ),
    ReportDef(
        "attendance-subject",
        "Subject-wise attendance",
        "Attendance",
        "One subject of one class over a date range.",
        ("from", "to", "division_id", "subject_id"),
        ("division_id", "subject_id"),
    ),
    ReportDef(
        "attendance-shortage",
        "Attendance shortage",
        "Attendance",
        "Students below the required attendance, overall and per subject, with the "
        "college's leave policy.",
        ("from", "to", *ACADEMIC, "subject_id", "student_id"),
    ),
    ReportDef(
        "fee-collection",
        "Fee collection",
        "Fees",
        "Payments recorded in the date range. Cheques and DDs count once cleared.",
        ("from", "to", *ACADEMIC, "student_id", "status"),
    ),
    ReportDef(
        "fee-pending",
        "Pending fees",
        "Fees",
        "Fees with a balance still to pay; the date range applies to the due date.",
        ("from", "to", *ACADEMIC, "student_id", "status"),
    ),
    ReportDef(
        "fee-defaulters",
        "Fee defaulters",
        "Fees",
        "Students with fees past their due date, one row per student.",
        (*ACADEMIC, "student_id"),
    ),
    ReportDef(
        "exam-results",
        "Examination results",
        "Examinations",
        "The result sheet of one examination.",
        ("examination_id", "division_id", "student_id"),
        ("examination_id",),
    ),
    ReportDef(
        "academic-performance",
        "Academic performance",
        "Examinations",
        "Each student's published results across examinations: average, passes and "
        "failures. The date range applies to the examination start date.",
        ("from", "to", *ACADEMIC, "examination_id", "student_id"),
    ),
    ReportDef(
        "form-submissions",
        "Form submissions",
        "Forms and documents",
        "Each student's status on published forms; the date range applies to the submission date.",
        ("from", "to", *ACADEMIC, "form_id", "student_id", "status"),
    ),
    ReportDef(
        "incomplete-documents",
        "Incomplete documents",
        "Forms and documents",
        "Required documents not uploaded, rejected, or waiting for verification.",
        (*ACADEMIC, "form_id", "student_id", "status"),
    ),
    ReportDef(
        "notification-delivery",
        "Notification delivery",
        "Communication",
        "Every email and WhatsApp message with its delivery status.",
        (
            "from",
            "to",
            *ACADEMIC,
            "student_id",
            "notification_type",
            "delivery_status",
            "channel",
        ),
    ),
    ReportDef(
        "parent-communication",
        "Parent communication history",
        "Communication",
        "Everything sent to one guardian (in-app, email, WhatsApp) and their queries "
        "and replies, in date order.",
        ("from", "to", "parent_id", "notification_type"),
        ("parent_id",),
    ),
)
REPORTS = {r.key: r for r in CATALOGUE}

FILTER_NAMES = (
    "from",
    "to",
    "academic_year_id",
    "semester_id",
    "department_id",
    "course_id",
    "division_id",
    "subject_id",
    "student_id",
    "notification_type",
    "delivery_status",
    "channel",
    "examination_id",
    "form_id",
    "parent_id",
    "status",
)
_UUID_FILTERS = {
    "academic_year_id": ("academic_years", "Academic year"),
    "semester_id": ("semesters", "Semester"),
    "department_id": ("departments", "Department"),
    "course_id": ("courses", "Course"),
    "division_id": ("divisions", "Division"),
    "subject_id": ("subjects", "Subject"),
    "student_id": ("students", "Student"),
    "examination_id": ("examinations", "Examination"),
    "form_id": ("forms", "Form"),
    "parent_id": ("parents", "Guardian"),
}


def catalogue() -> list[dict[str, Any]]:
    return [
        {
            "key": r.key,
            "title": r.title,
            "group": r.group,
            "description": r.description,
            "filters": list(r.filters),
            "required": list(r.required),
            "statuses": list(STATUS_CHOICES.get(r.key, ())),
        }
        for r in CATALOGUE
    ]


# ------------------------------------------------------------------ filters


def parse_filters(definition: ReportDef, args: dict[str, Any]) -> dict[str, Any]:
    """Validate the query string for one report: known filters only, well-formed
    values, required filters present."""
    errors = Errors()
    values: dict[str, Any] = {}
    for name in FILTER_NAMES:
        raw = args.get(name)
        if raw is None or str(raw).strip() == "":
            continue
        if name not in definition.filters:
            errors.add(name, "This report does not use this filter.")
            continue
        text = str(raw).strip()
        if name in _UUID_FILTERS:
            try:
                values[name] = str(uuid.UUID(text))
            except ValueError:
                errors.add(name, "Not a valid id.")
        elif name in ("from", "to"):
            try:
                values[name] = date.fromisoformat(text)
            except ValueError:
                errors.add(name, "Use a date like 2026-12-31.")
        elif name == "notification_type":
            if text not in TRIGGERS:
                errors.add(name, "Unknown notification type.")
            values[name] = text
        elif name == "delivery_status":
            if text not in DELIVERY_STATUSES:
                errors.add(name, "Unknown delivery status.")
            values[name] = text
        elif name == "channel":
            if text not in ("email", "whatsapp", "push"):
                errors.add(name, "Use email, whatsapp or push.")
            values[name] = text
        elif name == "status":
            choices = STATUS_CHOICES.get(definition.key, ())
            if text not in choices:
                errors.add(name, f"Use one of: {', '.join(choices)}.")
            values[name] = text
    for name in definition.required:
        if name not in values and name not in errors.fields:
            errors.add(name, "This filter is required for this report.")
    start, end = values.get("from"), values.get("to")
    if start and end:
        if end < start:
            errors.add("to", "The end date is before the start date.")
        elif (end - start).days > MAX_RANGE_DAYS:
            errors.add("from", "Choose at most about a year.")
    errors.raise_if_any()
    return values


def _check_ids(conn: psycopg.Connection, institution: str, f: dict[str, Any]) -> None:
    """Every id filter must name a record of this college (404 otherwise, A-41)."""
    for name, (table, label) in _UUID_FILTERS.items():
        value = f.get(name)
        if value is None:
            continue
        row = conn.execute(
            f"select 1 from public.{table} where id = %s and institution_id = %s",  # noqa: S608
            (value, institution),
        ).fetchone()
        if row is None:
            raise NotFoundError(f"{label} not found.")


def _scope_params(institution: str, f: dict[str, Any], *, year: bool = True) -> dict[str, Any]:
    return {
        "i": institution,
        "year": f.get("academic_year_id") if year else None,
        "semester": f.get("semester_id"),
        "division": f.get("division_id"),
        "department": f.get("department_id"),
        "course": f.get("course_id"),
        "student": f.get("student_id"),
    }


# The student's enrollment that matches the academic filters (the active one first),
# plus course and department. Used by every student-based report.
_ENROLLMENT = """
    join public.courses c on c.id = s.course_id
    join public.departments dep on dep.id = c.department_id
    left join lateral (
        select e.division_id, d.code as division_code, e.semester_id,
               sem.number as semester_number, sem.academic_year_id, ay.label as academic_year,
               e.roll_no, e.status as enrollment_status
        from public.student_enrollments e
        join public.divisions d on d.id = e.division_id
        join public.semesters sem on sem.id = e.semester_id
        join public.academic_years ay on ay.id = sem.academic_year_id
        where e.student_id = s.id
          and (%(year)s::uuid is null or sem.academic_year_id = %(year)s::uuid)
          and (%(semester)s::uuid is null or e.semester_id = %(semester)s::uuid)
          and (%(division)s::uuid is null or e.division_id = %(division)s::uuid)
        order by (e.status = 'active') desc, sem.number desc, e.created_at desc
        limit 1
    ) en on true
"""
_SCOPE = """
    s.institution_id = %(i)s and s.deleted_at is null
    and (%(department)s::uuid is null or c.department_id = %(department)s::uuid)
    and (%(course)s::uuid is null or s.course_id = %(course)s::uuid)
    and (%(student)s::uuid is null or s.id = %(student)s::uuid)
    and ((%(year)s::uuid is null and %(semester)s::uuid is null
          and %(division)s::uuid is null) or en.division_id is not null)
"""


def _scope_note(conn: psycopg.Connection, f: dict[str, Any]) -> str:
    """A readable line naming the filters used, for the report subtitle."""
    parts = []
    lookups = {
        "academic_year_id": "select 'Year ' || label from public.academic_years where id = %s",
        "semester_id": "select c.code || ' semester ' || s.number from public.semesters s "
        "join public.courses c on c.id = s.course_id where s.id = %s",
        "department_id": "select name from public.departments where id = %s",
        "course_id": "select code || ' ' || name from public.courses where id = %s",
        "division_id": "select 'Division ' || code from public.divisions where id = %s",
        "subject_id": "select code || ' ' || name from public.subjects where id = %s",
        "student_id": "select full_name || ' (' || enrollment_no || ')' from public.students "
        "where id = %s",
        "examination_id": "select name from public.examinations where id = %s",
        "form_id": "select title from public.forms where id = %s",
        "parent_id": "select full_name from public.parents where id = %s",
    }
    for name, query in lookups.items():
        if f.get(name):
            row = conn.execute(query, (f[name],)).fetchone()
            if row:
                parts.append(str(row[0]))
    if f.get("from") or f.get("to"):
        parts.append(
            f"{_d(f.get('from')) if f.get('from') else 'start'} to "
            f"{_d(f.get('to')) if f.get('to') else 'today'}"
        )
    for name in ("notification_type", "delivery_status", "channel", "status"):
        if f.get(name):
            label = TRIGGERS[f[name]].label if name == "notification_type" else f[name]
            parts.append(f"{name.replace('_', ' ').capitalize()}: {label}")
    return "Filters: " + ("; ".join(parts) if parts else "none (whole college)")


def _d(value: date | datetime | None) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%d %b %Y %H:%M")
    return value.strftime("%d %b %Y")


def _money(value: Any) -> str:
    return f"{fees.money(value):.2f}"


def _college(conn: psycopg.Connection, institution: str) -> str:
    row = conn.execute("select name from public.institutions where id = %s", (institution,))
    found = row.fetchone()
    return str(found[0]) if found else ""


def _range(
    conn: psycopg.Connection, institution: str, f: dict[str, Any]
) -> tuple[datetime | None, datetime | None]:
    """The date filters as instants in the college's time zone (end exclusive)."""
    zone = fees.institution_zone(conn, institution)
    start = datetime.combine(f["from"], time(0), tzinfo=zone) if f.get("from") else None
    end = (
        datetime.combine(f["to"] + timedelta(days=1), time(0), tzinfo=zone) if f.get("to") else None
    )
    return start, end


def _table(
    title: str, subtitle: list[str], columns: list[str], rows: list[list[Any]]
) -> dict[str, Any]:
    return {"title": title, "subtitle": subtitle, "columns": columns, "rows": rows}


def _cap(rows: list[Any]) -> tuple[list[Any], bool]:
    return (rows[:MAX_ROWS], True) if len(rows) > MAX_ROWS else (rows, False)


# ------------------------------------------------------------------ 1. students


def _students(conn: psycopg.Connection, user: CurrentUser, inst: str, f: dict[str, Any]):
    params = _scope_params(inst, f) | {"status": f.get("status")}
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            select s.enrollment_no, s.full_name, c.code as course_code, dep.name as department,
                   en.semester_number, en.division_code, en.roll_no, s.status, s.gender,
                   s.date_of_birth, s.phone, s.email, s.admission_year,
                   (select string_agg(pa.full_name || ' (' || sp.relationship || ') '
                                      || pa.phone, '; ' order by sp.is_primary desc,
                                      pa.full_name)
                      from public.student_parents sp
                      join public.parents pa on pa.id = sp.parent_id and pa.deleted_at is null
                     where sp.student_id = s.id) as guardians
            from public.students s
            {_ENROLLMENT}
            where {_SCOPE} and (%(status)s::text is null or s.status = %(status)s)
            order by c.code, en.semester_number nulls last, en.division_code nulls last,
                     en.roll_no nulls last, s.full_name
            """,  # noqa: S608
            params,
        )
        found = cur.fetchall()
    by_status: dict[str, int] = {}
    for r in found:
        by_status[r["status"]] = by_status.get(r["status"], 0) + 1
    rows = [
        [
            r["enrollment_no"],
            r["full_name"],
            r["course_code"],
            r["department"],
            r["semester_number"] or "",
            r["division_code"] or "",
            r["roll_no"] or "",
            r["status"],
            r["gender"] or "",
            _d(r["date_of_birth"]),
            r["phone"] or "",
            r["email"] or "",
            r["admission_year"] or "",
            r["guardians"] or "",
        ]
        for r in found
    ]
    summary = {"students": len(found), "by_status": by_status}
    subtitle = [
        f"Students: {len(found)}" + "".join(f", {k} {v}" for k, v in sorted(by_status.items()))
    ]
    columns = [
        "Enrollment no.",
        "Student",
        "Course",
        "Department",
        "Semester",
        "Division",
        "Roll",
        "Status",
        "Gender",
        "Date of birth",
        "Phone",
        "Email",
        "Admission year",
        "Guardians",
    ]
    return columns, rows, summary, subtitle


# ------------------------------------------------------------------ 2-4. attendance


def _delegated(report: dict[str, Any]) -> tuple[list[str], list[list[Any]], dict[str, Any], list]:
    table = report["table"]
    return (
        table["columns"],
        table["rows"],
        {"rows": len(table["rows"])},
        table.get("subtitle", []),
    )


def _attendance_daily(conn, user, inst, f):  # type: ignore[no-untyped-def]
    return _delegated(
        attendance_reports.daily(
            user,
            day=f["from"].isoformat(),
            division_id=f.get("division_id"),
            subject_id=f.get("subject_id"),
        )
    )


def _attendance_monthly(conn, user, inst, f):  # type: ignore[no-untyped-def]
    return _delegated(
        attendance_reports.monthly(
            user,
            division_id=f["division_id"],
            month=f["from"].strftime("%Y-%m"),
            subject_id=f.get("subject_id"),
        )
    )


def _attendance_subject(conn, user, inst, f):  # type: ignore[no-untyped-def]
    return _delegated(
        attendance_reports.subject_report(
            user,
            division_id=f["division_id"],
            subject_id=f["subject_id"],
            date_from=f["from"].isoformat() if f.get("from") else None,
            date_to=f["to"].isoformat() if f.get("to") else None,
        )
    )


# ------------------------------------------------------------------ 5. shortage


def _divisions(conn: psycopg.Connection, inst: str, f: dict[str, Any]) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select d.id::text as id, d.code, d.semester_id::text as semester_id,
                   sem.number as semester_number, c.code as course_code
            from public.divisions d
            join public.semesters sem on sem.id = d.semester_id
            join public.courses c on c.id = sem.course_id
            where d.institution_id = %(i)s and d.deleted_at is null
              and (%(year)s::uuid is null or sem.academic_year_id = %(year)s::uuid)
              and (%(semester)s::uuid is null or d.semester_id = %(semester)s::uuid)
              and (%(division)s::uuid is null or d.id = %(division)s::uuid)
              and (%(course)s::uuid is null or sem.course_id = %(course)s::uuid)
              and (%(department)s::uuid is null or c.department_id = %(department)s::uuid)
            order by c.code, sem.number, d.code
            """,
            _scope_params(inst, f),
        )
        return cur.fetchall()


def shortage_rows(
    conn: psycopg.Connection, inst: str, f: dict[str, Any]
) -> tuple[list[dict[str, Any]], att.AttendancePolicy]:
    """Students short of the threshold now (or in the date range), overall and per
    subject, from the attendance records and the college's policy."""
    policy = att.load_policy(conn, inst)
    found: list[dict[str, Any]] = []
    for division in _divisions(conn, inst, f):
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select s.id::text as student_id, s.full_name, s.enrollment_no, e.roll_no
                from public.student_enrollments e
                join public.students s on s.id = e.student_id and s.deleted_at is null
                where e.division_id = %s and e.status = 'active'
                  and (%s::uuid is null or s.id = %s::uuid)
                """,
                (division["id"], f.get("student_id"), f.get("student_id")),
            )
            students = {r["student_id"]: r for r in cur.fetchall()}
            if not students:
                continue
            cur.execute(
                "select id::text as id, code, name from public.subjects where id in "
                "(select subject_id from public.attendance_sessions where division_id = %s)",
                (division["id"],),
            )
            subjects = {r["id"]: r for r in cur.fetchall()}
        common = {
            "institution_id": inst,
            "semester_id": division["semester_id"],
            "division_id": division["id"],
            "student_ids": list(students),
            "date_from": f.get("from"),
            "date_to": f.get("to"),
        }
        if not f.get("subject_id"):
            for sid, summary in att.student_summaries(conn, policy, **common).items():
                if summary.is_short and sid in students:
                    found.append(
                        {
                            **students[sid],
                            "division": division,
                            "subject": None,
                            **summary.as_dict(),
                        }
                    )
        subject_filter = [f["subject_id"]] if f.get("subject_id") else None
        per = att.student_subject_summaries(conn, policy, subject_ids=subject_filter, **common)
        for (sid, sub), summary in per.items():
            if summary.is_short and sid in students:
                found.append(
                    {
                        **students[sid],
                        "division": division,
                        "subject": subjects.get(sub),
                        **summary.as_dict(),
                    }
                )
    found.sort(
        key=lambda r: (
            r["division"]["course_code"],
            r["division"]["semester_number"],
            r["division"]["code"],
            r["roll_no"] or 0,
            r["subject"]["code"] if r["subject"] else "",
        )
    )
    return found, policy


def _attendance_shortage(conn, user, inst, f):  # type: ignore[no-untyped-def]
    found, policy = shortage_rows(conn, inst, f)
    rows = [
        [
            r["division"]["code"],
            r["roll_no"] or "",
            r["enrollment_no"],
            r["full_name"],
            f"{r['subject']['code']} {r['subject']['name']}" if r["subject"] else "Overall",
            r["attended"],
            r["counted"],
            f"{r['percentage']:.2f}" if r["percentage"] is not None else "",
        ]
        for r in found
    ]
    students = len({r["student_id"] for r in found})
    overall = sum(1 for r in found if r["subject"] is None)
    summary = {
        "students": students,
        "rows": len(found),
        "overall_short": overall,
        "threshold": float(policy.threshold),
    }
    subtitle = [
        f"Required attendance {policy.threshold}% (leave policy: {policy.leave_policy}, "
        f"at least {policy.min_sessions} lectures counted).",
        f"Students short: {students}; short overall: {overall}; rows: {len(found)}.",
    ]
    columns = [
        "Division",
        "Roll",
        "Enrollment no.",
        "Student",
        "Overall or subject",
        "Attended",
        "Counted",
        "Percentage",
    ]
    return columns, rows, summary, subtitle


# ------------------------------------------------------------------ 6-8. fees

_FEE_FROM = (
    """
    from public.student_fees sf
    join public.students s on s.id = sf.student_id
"""
    + _ENROLLMENT
)


def _fee_scope(inst: str, f: dict[str, Any], today: date) -> dict[str, Any]:
    # A fee's academic year is its own, not the enrollment's.
    return _scope_params(inst, f, year=False) | {
        "fee_year": f.get("academic_year_id"),
        "today": today,
    }


_FEE_WHERE = (
    _SCOPE
    + """
    and sf.institution_id = %(i)s and sf.deleted_at is null
    and (%(fee_year)s::uuid is null or sf.academic_year_id = %(fee_year)s::uuid)
"""
)


def _fee_collection(conn, user, inst, f):  # type: ignore[no-untyped-def]
    today = fees.institution_today(conn, inst)
    start, end = _range(conn, inst, f)
    if start is None:
        zone = fees.institution_zone(conn, inst)
        start = datetime.combine(today.replace(day=1), time(0), tzinfo=zone)
    params = _fee_scope(inst, f, today) | {"start": start, "end": end}
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            select p.paid_at, p.receipt_no, p.amount, p.method, p.reference_no, p.status,
                   p.verification_status, s.full_name, s.enrollment_no, c.code as course_code,
                   en.division_code, sf.name as fee_name
            from public.fee_payments p
            join public.student_fees sf on sf.id = p.student_fee_id
            join public.students s on s.id = sf.student_id
            {_ENROLLMENT}
            where {_FEE_WHERE}
              and p.paid_at >= %(start)s and (%(end)s::timestamptz is null or p.paid_at < %(end)s)
            order by p.paid_at, p.receipt_no
            """,  # noqa: S608
            params,
        )
        payments = cur.fetchall()
    zone = fees.institution_zone(conn, inst)
    totals = {k: Decimal("0.00") for k in STATUS_CHOICES["fee-collection"]}
    counts = dict.fromkeys(STATUS_CHOICES["fee-collection"], 0)
    by_method: dict[str, Decimal] = {}
    rows = []
    for p in payments:
        if p["status"] == "reversed":
            state = "reversed"
        else:
            state = {
                "verified": "collected",
                "pending_clearance": "awaiting_clearance",
                "bounced": "bounced",
            }[p["verification_status"]]
        if f.get("status") and state != f["status"]:
            continue
        amount = fees.money(p["amount"])
        totals[state] += amount
        counts[state] += 1
        if state == "collected":
            by_method[p["method"]] = by_method.get(p["method"], Decimal("0.00")) + amount
        rows.append(
            [
                _d(p["paid_at"].astimezone(zone).date()),
                p["receipt_no"],
                p["full_name"],
                p["enrollment_no"],
                p["course_code"],
                p["division_code"] or "",
                p["fee_name"],
                fees.METHOD_LABELS.get(p["method"], p["method"]),
                p["reference_no"] or "",
                _money(amount),
                state.replace("_", " ").capitalize(),
            ]
        )
    if rows:
        rows.append(
            ["Total collected", "", "", "", "", "", "", "", "", _money(totals["collected"]), ""]
        )
    summary = {
        "payments": sum(counts.values()),
        "collected": float(totals["collected"]),
        "awaiting_clearance": float(totals["awaiting_clearance"]),
        "bounced": float(totals["bounced"]),
        "reversed": float(totals["reversed"]),
        "by_method": {k: float(v) for k, v in sorted(by_method.items())},
    }
    subtitle = [
        f"{_d(start.date())} to {_d(f['to'] if f.get('to') else today)}: collected "
        f"{_money(totals['collected'])}, awaiting clearance "
        f"{_money(totals['awaiting_clearance'])}, bounced {_money(totals['bounced'])}, "
        f"reversed {_money(totals['reversed'])}.",
        "Cheques and DDs count as collected only once cleared. Amounts in rupees.",
    ]
    columns = [
        "Date",
        "Receipt no.",
        "Student",
        "Enrollment no.",
        "Course",
        "Division",
        "Fee",
        "Method",
        "Reference",
        "Amount",
        "Status",
    ]
    return columns, rows, summary, subtitle


def _fee_pending(conn, user, inst, f):  # type: ignore[no-untyped-def]
    today = fees.institution_today(conn, inst)
    params = _fee_scope(inst, f, today) | {
        "due_from": f.get("from"),
        "due_to": f.get("to"),
        "status": f.get("status"),
    }
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            select s.full_name, s.enrollment_no, c.code as course_code, en.division_code,
                   sf.name, ay.label as fee_year, sf.due_date, sf.status,
                   sf.amount_due + sf.late_fee_total as due_total,
                   sf.concession + sf.waived_amount as adjustments, sf.amount_paid,
                   sf.pending_clearance, sf.balance
            {_FEE_FROM}
            join public.academic_years ay on ay.id = sf.academic_year_id
            where {_FEE_WHERE} and {fees.OPEN_SQL} and sf.balance > 0
              and (%(due_from)s::date is null or sf.due_date >= %(due_from)s::date)
              and (%(due_to)s::date is null or sf.due_date <= %(due_to)s::date)
            order by sf.due_date nulls last, s.full_name
            """,
            params,
        )
        found = cur.fetchall()
    rows = []
    outstanding = overdue_amount = Decimal("0.00")
    overdue_count = 0
    students: set[str] = set()
    for r in found:
        shown = fees.display_status(r["status"], r["balance"], r["due_date"], today)
        if f.get("status") and shown != f["status"]:
            continue
        balance = fees.money(r["balance"])
        outstanding += balance
        students.add(r["enrollment_no"])
        if shown == "overdue":
            overdue_count += 1
            overdue_amount += balance
        rows.append(
            [
                r["full_name"],
                r["enrollment_no"],
                r["course_code"],
                r["division_code"] or "",
                r["name"],
                r["fee_year"],
                _d(r["due_date"]),
                _money(r["due_total"]),
                _money(r["adjustments"]),
                _money(r["amount_paid"]),
                _money(r["balance"]),
                fees.STATUS_LABELS.get(shown, shown.capitalize()),
            ]
        )
    if rows:
        rows.append(["Total", "", "", "", "", "", "", "", "", "", _money(outstanding), ""])
    summary = {
        "fees": len(rows) - (1 if rows else 0),
        "students": len(students),
        "outstanding": float(outstanding),
        "overdue_count": overdue_count,
        "overdue_amount": float(overdue_amount),
    }
    subtitle = [
        f"As of {_d(today)}: {summary['fees']} fees, {len(students)} students, outstanding "
        f"{_money(outstanding)}; overdue {overdue_count} ({_money(overdue_amount)}).",
        "Balance = due + late fees - concessions - paid. Amounts in rupees.",
    ]
    columns = [
        "Student",
        "Enrollment no.",
        "Course",
        "Division",
        "Fee",
        "Academic year",
        "Due date",
        "Due",
        "Concession / waiver",
        "Paid",
        "Balance",
        "Status",
    ]
    return columns, rows, summary, subtitle


def _fee_defaulters(conn, user, inst, f):  # type: ignore[no-untyped-def]
    today = fees.institution_today(conn, inst)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            select s.full_name, s.enrollment_no, c.code as course_code, en.division_code,
                   count(*) as fees, sum(sf.balance) as overdue, min(sf.due_date) as oldest,
                   (select string_agg(pa.full_name || ' ' || pa.phone, '; '
                                      order by sp.is_primary desc)
                      from public.student_parents sp
                      join public.parents pa on pa.id = sp.parent_id and pa.deleted_at is null
                     where sp.student_id = s.id) as guardians
            {_FEE_FROM}
            where {_FEE_WHERE} and {fees.OPEN_SQL} and {fees.OVERDUE_SQL}
            group by s.id, s.full_name, s.enrollment_no, c.code, en.division_code
            order by sum(sf.balance) desc, s.full_name
            """,  # noqa: S608
            _fee_scope(inst, f, today),
        )
        found = cur.fetchall()
    total = sum((fees.money(r["overdue"]) for r in found), Decimal("0.00"))
    rows = [
        [
            r["full_name"],
            r["enrollment_no"],
            r["course_code"],
            r["division_code"] or "",
            r["fees"],
            _money(r["overdue"]),
            _d(r["oldest"]),
            (today - r["oldest"]).days,
            r["guardians"] or "",
        ]
        for r in found
    ]
    if rows:
        rows.append(["Total", "", "", "", sum(r["fees"] for r in found), _money(total), "", "", ""])
    summary = {"students": len(found), "overdue_amount": float(total)}
    subtitle = [
        f"As of {_d(today)}: {len(found)} students with overdue fees, {_money(total)} overdue.",
        "Overdue: a balance after the due date. Amounts in rupees.",
    ]
    columns = [
        "Student",
        "Enrollment no.",
        "Course",
        "Division",
        "Overdue fees",
        "Overdue amount",
        "Oldest due date",
        "Days overdue",
        "Guardians",
    ]
    return columns, rows, summary, subtitle


# ------------------------------------------------------------------ 9-10. examinations


def _exam_results(conn, user, inst, f):  # type: ignore[no-untyped-def]
    report = exam_reports.result_sheet(user, f["examination_id"], f.get("division_id"))
    table = report["table"]
    rows = table["rows"]
    students = report["students"]
    if f.get("student_id"):
        keep = [i for i, s in enumerate(students) if s["student_id"] == f["student_id"]]
        rows = [rows[i] for i in keep]
        students = [students[i] for i in keep]
    passed = sum(1 for s in students if s["result"] == "pass")
    summary = {
        "students": len(students),
        "passed": passed,
        "failed": sum(1 for s in students if s["complete"] and s["result"] != "pass"),
        "incomplete": sum(1 for s in students if not s["complete"]),
        "status": report["exam"]["status"],
    }
    return table["columns"], rows, summary, table.get("subtitle", [])


def _academic_performance(conn, user, inst, f):  # type: ignore[no-untyped-def]
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select ex.id::text as id
            from public.examinations ex
            join public.semesters sem on sem.id = ex.semester_id
            join public.courses c on c.id = sem.course_id
            where ex.institution_id = %(i)s and ex.deleted_at is null
              and ex.status = 'published' and ex.result_published_at is not null
              and (%(exam)s::uuid is null or ex.id = %(exam)s::uuid)
              and (%(year)s::uuid is null or sem.academic_year_id = %(year)s::uuid)
              and (%(semester)s::uuid is null or ex.semester_id = %(semester)s::uuid)
              and (%(course)s::uuid is null or sem.course_id = %(course)s::uuid)
              and (%(department)s::uuid is null or c.department_id = %(department)s::uuid)
              and (%(from)s::date is null or ex.starts_on >= %(from)s::date)
              and (%(to)s::date is null or ex.starts_on <= %(to)s::date)
            order by ex.starts_on nulls last, ex.name
            """,
            _scope_params(inst, f)
            | {"exam": f.get("examination_id"), "from": f.get("from"), "to": f.get("to")},
        )
        exam_ids = [r["id"] for r in cur.fetchall()]
    per: dict[str, dict[str, Any]] = {}
    from services import exam_service

    for exam_id in exam_ids:
        exam = exam_service.load_exam(conn, inst, exam_id)
        data = result_service.compute(conn, exam)
        for s in data["students"]:
            if f.get("division_id") and s["division_id"] != f["division_id"]:
                continue
            if f.get("student_id") and s["student_id"] != f["student_id"]:
                continue
            result: exam_calc.StudentResult = s["result"]
            if not result.complete:
                continue
            entry = per.setdefault(
                s["student_id"],
                {
                    "full_name": s["full_name"],
                    "enrollment_no": s["enrollment_no"],
                    "division_code": s["division_code"],
                    "roll_no": s["roll_no"],
                    "course_code": exam["course_code"],
                    "percentages": [],
                    "passed": 0,
                    "failed": 0,
                    "latest": None,
                },
            )
            entry["percentages"].append(float(result.percentage))
            if result.passed:
                entry["passed"] += 1
            else:
                entry["failed"] += 1
            entry["latest"] = f"{exam['name']}: {exam_calc.format_marks(result.percentage)}%"
    ordered = sorted(
        per.values(), key=lambda e: (e["course_code"], e["division_code"], e["roll_no"] or 0)
    )
    rows = []
    for e in ordered:
        values = e["percentages"]
        rows.append(
            [
                e["enrollment_no"],
                e["full_name"],
                e["course_code"],
                e["division_code"],
                len(values),
                f"{sum(values) / len(values):.2f}",
                f"{max(values):.2f}",
                f"{min(values):.2f}",
                e["passed"],
                e["failed"],
                e["latest"],
            ]
        )
    averages = [sum(e["percentages"]) / len(e["percentages"]) for e in ordered]
    summary = {
        "examinations": len(exam_ids),
        "students": len(ordered),
        "average_percentage": round(sum(averages) / len(averages), 2) if averages else None,
        "results_passed": sum(e["passed"] for e in ordered),
        "results_failed": sum(e["failed"] for e in ordered),
    }
    subtitle = [
        f"Published examinations: {len(exam_ids)}; students: {len(ordered)}"
        + (f"; average {summary['average_percentage']:.2f}%" if averages else "")
        + ".",
        "Only published results count. Average of each examination's percentage.",
    ]
    columns = [
        "Enrollment no.",
        "Student",
        "Course",
        "Division",
        "Examinations",
        "Average %",
        "Best %",
        "Lowest %",
        "Passed",
        "Failed",
        "Latest",
    ]
    return columns, rows, summary, subtitle


# ------------------------------------------------------------------ 11-12. forms


_ASSIGNMENTS = (
    """
    from public.student_form_assignments a
    join public.forms f on f.id = a.form_id and f.deleted_at is null
                       and f.status in ('published', 'closed')
    join public.students s on s.id = a.student_id
"""
    + _ENROLLMENT
)


def _form_submissions(conn, user, inst, f):  # type: ignore[no-untyped-def]
    start, end = _range(conn, inst, f)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            select f.title, s.full_name, s.enrollment_no, en.division_code, a.status,
                   f.due_at, a.submitted_at, a.reviewed_at,
                   (a.status in ('pending', 'rejected', 'resubmission_requested')
                    and f.due_at is not null and f.due_at < now()) as overdue,
                   (a.submitted_at is not null and f.due_at is not null
                    and a.submitted_at > f.due_at) as late
            {_ASSIGNMENTS}
            where {_SCOPE} and a.institution_id = %(i)s
              and (%(form)s::uuid is null or a.form_id = %(form)s::uuid)
              and (%(start)s::timestamptz is null or a.submitted_at >= %(start)s)
              and (%(end)s::timestamptz is null or a.submitted_at < %(end)s)
            order by f.title, en.division_code nulls last, en.roll_no nulls last, s.full_name
            """,
            _scope_params(inst, f) | {"form": f.get("form_id"), "start": start, "end": end},
        )
        found = cur.fetchall()
    zone = fees.institution_zone(conn, inst)
    counts = dict.fromkeys(STATUS_CHOICES["form-submissions"], 0)
    rows = []
    for r in found:
        shown = "overdue" if r["overdue"] else r["status"]
        if f.get("status") and f["status"] not in (shown, r["status"]):
            continue
        counts[r["status"]] += 1
        if r["overdue"]:
            counts["overdue"] += 1
        rows.append(
            [
                r["title"],
                r["full_name"],
                r["enrollment_no"],
                r["division_code"] or "",
                shown.replace("_", " ").capitalize(),
                _d(r["due_at"].astimezone(zone)) if r["due_at"] else "",
                _d(r["submitted_at"].astimezone(zone)) if r["submitted_at"] else "",
                "Yes" if r["late"] else "",
                _d(r["reviewed_at"].astimezone(zone)) if r["reviewed_at"] else "",
            ]
        )
    incomplete = counts["pending"] + counts["rejected"] + counts["resubmission_requested"]
    summary = {"assignments": len(rows), "incomplete": incomplete, **counts}
    subtitle = [
        f"Assigned {len(rows)}: submitted {counts['submitted']}, approved {counts['approved']}, "
        f"not yet submitted {counts['pending']}, needs changes "
        f"{counts['rejected'] + counts['resubmission_requested']}, overdue {counts['overdue']}."
    ]
    columns = [
        "Form",
        "Student",
        "Enrollment no.",
        "Division",
        "Status",
        "Due",
        "Submitted",
        "Late",
        "Reviewed",
    ]
    return columns, rows, summary, subtitle


def _incomplete_documents(conn, user, inst, f):  # type: ignore[no-untyped-def]
    params = _scope_params(inst, f) | {"form": f.get("form_id")}
    with conn.cursor(row_factory=dict_row) as cur:
        # Required documents of open assignments with no current upload.
        cur.execute(
            f"""
            select f.title as form, s.full_name, s.enrollment_no, en.division_code,
                   doc ->> 'label' as document, 'missing' as problem, f.due_at,
                   null::text as remarks
            {_ASSIGNMENTS}
            cross join lateral jsonb_array_elements(f.required_documents) doc
            where {_SCOPE} and a.institution_id = %(i)s
              and (%(form)s::uuid is null or a.form_id = %(form)s::uuid)
              and a.status in ('pending', 'rejected', 'resubmission_requested')
              and coalesce((doc ->> 'required')::boolean, true)
              and not exists (
                  select 1 from public.documents d
                  where d.assignment_id = a.id and d.document_key = doc ->> 'key'
                    and d.deleted_at is null
                    and d.verification_status in ('pending', 'verified'))
            union all
            select coalesce(f.title, 'Documents'), s.full_name, s.enrollment_no,
                   en.division_code, d.title,
                   case d.verification_status when 'rejected' then 'rejected'
                        else 'awaiting_verification' end,
                   f.due_at, d.verification_remarks
            from public.documents d
            join public.students s on s.id = d.student_id
            left join public.student_form_assignments a on a.id = d.assignment_id
            left join public.forms f on f.id = a.form_id
            {_ENROLLMENT}
            where {_SCOPE} and d.institution_id = %(i)s and d.deleted_at is null
              and d.verification_status in ('pending', 'rejected')
              and (%(form)s::uuid is null or a.form_id = %(form)s::uuid)
              -- a rejected file that was already replaced is not a problem any more
              and not (d.verification_status = 'rejected' and exists (
                  select 1 from public.documents n
                  where n.student_id = d.student_id and n.deleted_at is null
                    and n.document_key is not distinct from d.document_key
                    and n.assignment_id is not distinct from d.assignment_id
                    and n.document_key is not null
                    and n.verification_status in ('pending', 'verified')
                    and n.version > d.version))
            order by 2, 1, 5
            """,  # noqa: S608
            params,
        )
        found = cur.fetchall()
    zone = fees.institution_zone(conn, inst)
    counts = dict.fromkeys(STATUS_CHOICES["incomplete-documents"], 0)
    labels = {
        "missing": "Not uploaded",
        "rejected": "Rejected",
        "awaiting_verification": "Waiting for verification",
    }
    rows = []
    for r in found:
        if f.get("status") and r["problem"] != f["status"]:
            continue
        counts[r["problem"]] += 1
        rows.append(
            [
                r["full_name"],
                r["enrollment_no"],
                r["division_code"] or "",
                r["form"],
                r["document"],
                labels[r["problem"]],
                _d(r["due_at"].astimezone(zone)) if r["due_at"] else "",
                r["remarks"] or "",
            ]
        )
    summary = {
        "documents": len(rows),
        "students": len({r[1] for r in rows}),
        **counts,
    }
    subtitle = [
        f"Not uploaded {counts['missing']}, rejected {counts['rejected']}, waiting for "
        f"verification {counts['awaiting_verification']}."
    ]
    columns = [
        "Student",
        "Enrollment no.",
        "Division",
        "Form",
        "Document",
        "Problem",
        "Due",
        "Remarks",
    ]
    return columns, rows, summary, subtitle


# ------------------------------------------------------------------ 13-14. communication


def _notification_delivery(conn, user, inst, f):  # type: ignore[no-untyped-def]
    start, end = _range(conn, inst, f)
    scoped = any(f.get(k) for k in (*ACADEMIC, "student_id"))
    params = _scope_params(inst, f) | {
        "start": start,
        "end": end,
        "trigger": f.get("notification_type"),
        "status": f.get("delivery_status"),
        "channel": f.get("channel"),
        "scoped": scoped,
    }
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            select d.created_at, d.channel, d.trigger_code, d.recipient_kind, d.recipient_name,
                   d.destination, d.status, d.status_reason, d.failure_reason,
                   d.attempt_count, d.delivered_at, d.read_at, st.full_name as student_name
            from public.notification_deliveries d
            left join public.students st on st.id = d.student_id
            where d.institution_id = %(i)s
              and (%(start)s::timestamptz is null or d.created_at >= %(start)s)
              and (%(end)s::timestamptz is null or d.created_at < %(end)s)
              and (%(trigger)s::text is null or d.trigger_code = %(trigger)s)
              and (%(status)s::text is null or d.status = %(status)s)
              and (%(channel)s::text is null or d.channel = %(channel)s)
              and (not %(scoped)s or d.student_id in (
                  select s.id from public.students s {_ENROLLMENT} where {_SCOPE}))
            order by d.created_at, d.id
            limit {MAX_ROWS + 1}
            """,  # noqa: S608
            params,
        )
        found = cur.fetchall()
        cur.execute(
            f"""
            select d.channel, d.status, count(*) as n
            from public.notification_deliveries d
            where d.institution_id = %(i)s
              and (%(start)s::timestamptz is null or d.created_at >= %(start)s)
              and (%(end)s::timestamptz is null or d.created_at < %(end)s)
              and (%(trigger)s::text is null or d.trigger_code = %(trigger)s)
              and (%(status)s::text is null or d.status = %(status)s)
              and (%(channel)s::text is null or d.channel = %(channel)s)
              and (not %(scoped)s or d.student_id in (
                  select s.id from public.students s {_ENROLLMENT} where {_SCOPE}))
            group by d.channel, d.status
            """,  # noqa: S608
            params,
        )
        totals = cur.fetchall()
    zone = fees.institution_zone(conn, inst)
    rows = [
        [
            _d(r["created_at"].astimezone(zone)),
            CHANNEL_NAMES.get(r["channel"], r["channel"]),
            TRIGGERS[r["trigger_code"]].label
            if r["trigger_code"] in TRIGGERS
            else r["trigger_code"],
            r["recipient_name"] or r["recipient_kind"],
            r["destination"] or "",
            r["student_name"] or "",
            r["status"].replace("_", " ").capitalize(),
            r["failure_reason"] or r["status_reason"] or "",
            r["attempt_count"],
        ]
        for r in found
    ]
    by_status: dict[str, int] = {}
    by_channel: dict[str, dict[str, int]] = {"email": {}, "whatsapp": {}, "push": {}}
    for t in totals:
        by_status[t["status"]] = by_status.get(t["status"], 0) + int(t["n"])
        by_channel[t["channel"]][t["status"]] = int(t["n"])
    total = sum(by_status.values())
    success = sum(by_status.get(s, 0) for s in ("accepted", "delivered", "read"))
    failed = sum(by_status.get(s, 0) for s in ("failed", "dead"))
    summary = {
        "messages": total,
        "sent": success,
        "failed": failed,
        "by_status": by_status,
        "by_channel": by_channel,
    }
    subtitle = [
        f"Messages {total}: sent {success}, failed {failed}, skipped "
        f"{by_status.get('skipped', 0)}, waiting "
        f"{sum(by_status.get(s, 0) for s in ('pending', 'sending', 'retry_scheduled'))}.",
        "Sent = accepted by the provider (delivered and read included).",
    ]
    columns = [
        "Created",
        "Channel",
        "Notification type",
        "Recipient",
        "Address or number",
        "Student",
        "Status",
        "Reason",
        "Attempts",
    ]
    return columns, rows, summary, subtitle


def _parent_communication(conn, user, inst, f):  # type: ignore[no-untyped-def]
    start, end = _range(conn, inst, f)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, profile_id::text as profile_id, full_name, phone, email "
            "from public.parents where id = %s and institution_id = %s",
            (f["parent_id"], inst),
        )
        parent = cur.fetchone()
        assert parent is not None  # _check_ids
        params = {
            "i": inst,
            "parent": parent["id"],
            "profile": parent["profile_id"],
            "start": start,
            "end": end,
            "trigger": f.get("notification_type"),
        }
        cur.execute(
            """
            select n.created_at as at, 'In-app' as kind, n.category, n.title,
                   st.full_name as student, case when r.read_at is null then 'Unread'
                   else 'Read' end as status, '' as detail
            from public.notification_recipients r
            join public.notifications n on n.id = r.notification_id
            left join public.students st on st.id = r.student_id
            where r.institution_id = %(i)s
              and (r.parent_id = %(parent)s::uuid
                   or (%(profile)s::uuid is not null and r.profile_id = %(profile)s::uuid))
              and (%(start)s::timestamptz is null or n.created_at >= %(start)s)
              and (%(end)s::timestamptz is null or n.created_at < %(end)s)
              and (%(trigger)s::text is null or n.trigger_code = %(trigger)s)
            union all
            select d.created_at,
                   case d.channel when 'email' then 'Email' when 'push' then 'Mobile push'
                        else 'WhatsApp' end,
                   n.category, coalesce(d.subject, n.title), st.full_name, d.status,
                   coalesce(d.failure_reason, d.status_reason, d.destination, '')
            from public.notification_deliveries d
            join public.notifications n on n.id = d.notification_id
            left join public.students st on st.id = d.student_id
            where d.institution_id = %(i)s
              and (d.parent_id = %(parent)s::uuid
                   or (%(profile)s::uuid is not null and d.profile_id = %(profile)s::uuid))
              and (%(start)s::timestamptz is null or d.created_at >= %(start)s)
              and (%(end)s::timestamptz is null or d.created_at < %(end)s)
              and (%(trigger)s::text is null or d.trigger_code = %(trigger)s)
            union all
            select e.created_at,
                   case e.kind when 'submitted' then 'Query' when 'reply' then 'Reply'
                        else 'Query update' end,
                   q.category, q.subject, st.full_name,
                   coalesce(e.to_status, q.status), coalesce(e.body, '')
            from public.feedback_query_events e
            join public.feedback_queries q on q.id = e.query_id and q.deleted_at is null
            left join public.students st on st.id = q.student_id
            where %(trigger)s::text is null and %(profile)s::uuid is not null
              and q.submitted_by = %(profile)s::uuid and q.institution_id = %(i)s
              and e.kind in ('submitted', 'reply', 'closed', 'reopened', 'status')
              and (%(start)s::timestamptz is null or e.created_at >= %(start)s)
              and (%(end)s::timestamptz is null or e.created_at < %(end)s)
            order by 1, 2
            """,
            params,
        )
        found = cur.fetchall()
    zone = fees.institution_zone(conn, inst)
    counts: dict[str, int] = {}
    rows = []
    for r in found:
        counts[r["kind"]] = counts.get(r["kind"], 0) + 1
        detail = r["detail"] or ""
        rows.append(
            [
                _d(r["at"].astimezone(zone)),
                r["kind"],
                (r["category"] or "").replace("_", " ").capitalize(),
                r["title"],
                r["student"] or "",
                str(r["status"]).replace("_", " ").capitalize(),
                detail if len(detail) <= 300 else detail[:297] + "...",
            ]
        )
    summary = {"items": len(rows), "by_kind": counts, "guardian": parent["full_name"]}
    subtitle = [
        f"Guardian: {parent['full_name']}, {parent['phone']}"
        + (f", {parent['email']}" if parent["email"] else ""),
        "Items: " + (", ".join(f"{k} {v}" for k, v in sorted(counts.items())) or "none"),
    ]
    columns = ["Date", "Type", "Category", "Subject", "Student", "Status", "Detail"]
    return columns, rows, summary, subtitle


_BUILDERS: dict[str, Callable[..., Any]] = {
    "students": _students,
    "attendance-daily": _attendance_daily,
    "attendance-monthly": _attendance_monthly,
    "attendance-subject": _attendance_subject,
    "attendance-shortage": _attendance_shortage,
    "fee-collection": _fee_collection,
    "fee-pending": _fee_pending,
    "fee-defaulters": _fee_defaulters,
    "exam-results": _exam_results,
    "academic-performance": _academic_performance,
    "form-submissions": _form_submissions,
    "incomplete-documents": _incomplete_documents,
    "notification-delivery": _notification_delivery,
    "parent-communication": _parent_communication,
}
assert set(_BUILDERS) == set(REPORTS)


def run(user: CurrentUser, key: str, args: dict[str, Any]) -> dict[str, Any]:
    """Build one report: {key, title, table, summary, truncated, filters}."""
    definition = REPORTS.get(key)
    if definition is None:
        raise NotFoundError("Report not found.")
    f = parse_filters(definition, args)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        _check_ids(conn, institution, f)
        columns, rows, summary, subtitle = _BUILDERS[key](conn, user, institution, f)
        rows, truncated = _cap(rows)
        lines = [_college(conn, institution), _scope_note(conn, f), *subtitle]
        if truncated:
            lines.append(f"Only the first {MAX_ROWS} rows are included; narrow the filters.")
        today = fees.institution_today(conn, institution)
    table = _table(definition.title, [line for line in lines if line], columns, rows)
    return serialise(
        {
            "key": key,
            "title": definition.title,
            "institution_id": institution,
            "generated_on": today,
            "filters": {k: (v.isoformat() if isinstance(v, date) else v) for k, v in f.items()},
            "summary": summary,
            "truncated": truncated,
            "table": table,
        }
    )


def options(user: CurrentUser) -> dict[str, Any]:
    """Values for the filter lists, limited to the administrator's college."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        inst = institution_scope(user, conn)
        p = {"i": inst}
        cur.execute(
            "select id::text as id, label, is_current from public.academic_years "
            "where institution_id = %(i)s order by starts_on desc",
            p,
        )
        years = cur.fetchall()
        cur.execute(
            "select id::text as id, name, code from public.departments "
            "where institution_id = %(i)s and deleted_at is null order by name",
            p,
        )
        departments = cur.fetchall()
        cur.execute(
            "select id::text as id, code, name, department_id::text as department_id "
            "from public.courses where institution_id = %(i)s and deleted_at is null "
            "order by code",
            p,
        )
        courses = cur.fetchall()
        cur.execute(
            """
            select sem.id::text as id, sem.number, sem.name, sem.course_id::text as course_id,
                   c.code as course_code, sem.academic_year_id::text as academic_year_id,
                   ay.label as academic_year, sem.is_current
            from public.semesters sem
            join public.courses c on c.id = sem.course_id
            join public.academic_years ay on ay.id = sem.academic_year_id
            where sem.institution_id = %(i)s
            order by ay.starts_on desc, c.code, sem.number
            """,
            p,
        )
        semesters = cur.fetchall()
        cur.execute(
            """
            select d.id::text as id, d.code, d.name, d.semester_id::text as semester_id
            from public.divisions d
            where d.institution_id = %(i)s and d.deleted_at is null order by d.code
            """,
            p,
        )
        divisions = cur.fetchall()
        cur.execute(
            "select id::text as id, code, name, course_id::text as course_id, semester_number "
            "from public.subjects where institution_id = %(i)s and deleted_at is null "
            "order by code",
            p,
        )
        subjects = cur.fetchall()
        cur.execute(
            """
            select ex.id::text as id, ex.name, ex.status, ex.starts_on,
                   ex.semester_id::text as semester_id
            from public.examinations ex
            where ex.institution_id = %(i)s and ex.deleted_at is null and ex.status <> 'draft'
            order by ex.starts_on desc nulls last, ex.name
            """,
            p,
        )
        examinations = cur.fetchall()
        cur.execute(
            "select id::text as id, title, status from public.forms "
            "where institution_id = %(i)s and deleted_at is null and status <> 'draft' "
            "order by published_at desc nulls last",
            p,
        )
        forms = cur.fetchall()
    return serialise(
        {
            "academic_years": years,
            "departments": departments,
            "courses": courses,
            "semesters": semesters,
            "divisions": divisions,
            "subjects": subjects,
            "examinations": examinations,
            "forms": forms,
            "notification_types": [{"value": k, "label": t.label} for k, t in TRIGGERS.items()],
            "delivery_statuses": list(DELIVERY_STATUSES),
            "channels": ["email", "whatsapp", "push"],
        }
    )
