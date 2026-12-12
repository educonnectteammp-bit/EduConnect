"""Administrator analytics (Phase 10, ADR-044).

    GET /analytics?from=&to=&academic_year_id=&department_id=&course_id=

Figures for the charts of the Analytics screen, computed from the records each time
(nothing is cached or stored): enrollment, attendance trend, shortages, fee
collection and outstanding fees, examination performance, incomplete forms,
notification success and failure, email versus WhatsApp, and per-department figures.

The date range (default: the last 90 days) applies to attendance, collections,
examinations (the date results were published) and notifications. Enrollment,
outstanding fees, shortages and forms are "as of today". Every figure uses the same
rules as the reports: attendance applies the college's leave policy, collections
count cheques once cleared, and examinations count only published results.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import attendance_policy as att
from services import exam_service, report_center, result_service
from services import fee_calc as fees
from services.admin_common import db, institution_scope, serialise
from utils.errors import ValidationError
from utils.validation import Errors

DEFAULT_DAYS = 90
FILTERS = ("from", "to", "academic_year_id", "department_id", "course_id")
_DEFINITION = report_center.ReportDef("analytics", "Analytics", "", "", FILTERS)


def _filters(args: dict[str, Any], today: date) -> dict[str, Any]:
    f = report_center.parse_filters(_DEFINITION, args)
    f.setdefault("to", today)
    f.setdefault("from", f["to"] - timedelta(days=DEFAULT_DAYS - 1))
    if f["to"] < f["from"]:
        raise ValidationError(details={"to": ["The end date is before the start date."]})
    if (f["to"] - f["from"]).days > report_center.MAX_RANGE_DAYS:
        errors = Errors()
        errors.add("from", "Choose at most about a year.")
        errors.raise_if_any()
    return f


def _local(bucket: int, zone: Any) -> date:
    """The college's calendar date of a 15-minute bucket."""
    return datetime.fromtimestamp(int(bucket) * 900, zone).date()


def _p(inst: str, f: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return {
        "i": inst,
        "year": f.get("academic_year_id"),
        "department": f.get("department_id"),
        "course": f.get("course_id"),
        **extra,
    }


# Courses in scope (department and course filters).
_COURSE = """
    (%(department)s::uuid is null or c.department_id = %(department)s::uuid)
    and (%(course)s::uuid is null or c.id = %(course)s::uuid)
"""


def _enrollment(cur: psycopg.Cursor[Any], p: dict[str, Any]) -> dict[str, Any]:
    cur.execute(
        f"""
        select dep.id::text as department_id, dep.name as department, c.code as course_code,
               c.name as course_name, s.status, en.semester_number, s.admission_year,
               count(*) as n
        from public.students s
        join public.courses c on c.id = s.course_id
        join public.departments dep on dep.id = c.department_id
        left join lateral (
            select sem.number as semester_number
            from public.student_enrollments e
            join public.semesters sem on sem.id = e.semester_id
            where e.student_id = s.id
              and (%(year)s::uuid is null or sem.academic_year_id = %(year)s::uuid)
            order by (e.status = 'active') desc, sem.number desc
            limit 1
        ) en on true
        where s.institution_id = %(i)s and s.deleted_at is null and {_COURSE}
          and (%(year)s::uuid is null or en.semester_number is not null)
        group by dep.id, dep.name, c.code, c.name, s.status, en.semester_number,
                 s.admission_year
        """,  # noqa: S608
        p,
    )
    rows = cur.fetchall()
    by_status: dict[str, int] = {}
    by_department: dict[str, dict[str, Any]] = {}
    by_course: dict[str, dict[str, Any]] = {}
    by_semester: dict[tuple[str, int], int] = {}
    by_admission: dict[int, int] = {}
    for r in rows:
        n = int(r["n"])
        by_status[r["status"]] = by_status.get(r["status"], 0) + n
        if r["status"] != "active":
            continue
        dep = by_department.setdefault(r["department_id"], {"name": r["department"], "students": 0})
        dep["students"] += n
        course = by_course.setdefault(r["course_code"], {"name": r["course_name"], "students": 0})
        course["students"] += n
        if r["semester_number"] is not None:
            key = (r["course_code"], int(r["semester_number"]))
            by_semester[key] = by_semester.get(key, 0) + n
        if r["admission_year"] is not None:
            year = int(r["admission_year"])
            by_admission[year] = by_admission.get(year, 0) + n
    return {
        "total": sum(by_status.values()),
        "active": by_status.get("active", 0),
        "by_status": by_status,
        "by_department": [
            {"id": k, **v} for k, v in sorted(by_department.items(), key=lambda i: i[1]["name"])
        ],
        "by_course": [{"code": k, **v} for k, v in sorted(by_course.items())],
        "by_semester": [
            {"course_code": c, "semester": s, "students": n}
            for (c, s), n in sorted(by_semester.items())
        ],
        "by_admission_year": [{"year": y, "students": n} for y, n in sorted(by_admission.items())],
    }


def _attendance(
    cur: psycopg.Cursor[Any], p: dict[str, Any], policy: att.AttendancePolicy
) -> dict[str, Any]:
    """Weekly attendance percentage (leave policy applied) and per department."""
    cur.execute(
        f"""
        select date_trunc('week', ses.session_date)::date as week,
               c.department_id::text as department_id,
               count(*) filter (where ar.status = 'present') as present,
               count(*) filter (where ar.status = 'absent') as absent,
               count(*) filter (where ar.status = 'approved_leave') as approved_leave
        from public.attendance_records ar
        join public.attendance_sessions ses on ses.id = ar.session_id
        join public.divisions d on d.id = ses.division_id
        join public.semesters sem on sem.id = d.semester_id
        join public.courses c on c.id = sem.course_id
        where ses.institution_id = %(i)s and ses.status = any(%(counted)s)
          and ses.session_date between %(from)s and %(to)s
          and (%(year)s::uuid is null or sem.academic_year_id = %(year)s::uuid)
          and {_COURSE}
        group by 1, 2
        """,  # noqa: S608
        p | {"counted": list(att.COUNTED_SESSION_STATUSES)},
    )
    weeks: dict[date, att.Counts] = {}
    departments: dict[str, att.Counts] = {}
    total = att.Counts(0, 0, 0)
    for r in cur.fetchall():
        counts = att.Counts(int(r["present"]), int(r["absent"]), int(r["approved_leave"]))
        weeks[r["week"]] = _add(weeks.get(r["week"]), counts)
        departments[r["department_id"]] = _add(departments.get(r["department_id"]), counts)
        total = _add(total, counts)

    def pct(counts: att.Counts) -> float | None:
        value = att.summarise(counts, policy).percentage
        return float(value) if value is not None else None

    return {
        "threshold": float(policy.threshold),
        "leave_policy": policy.leave_policy,
        "overall": pct(total),
        "trend": [
            {
                "week": week.isoformat(),
                "percentage": pct(c),
                "marked": c.marked,
            }
            for week, c in sorted(weeks.items())
        ],
        "_departments": {k: pct(v) for k, v in departments.items()},
    }


def _add(a: att.Counts | None, b: att.Counts) -> att.Counts:
    return b if a is None else a + b


def _shortages(conn: psycopg.Connection, inst: str, f: dict[str, Any]) -> dict[str, Any]:
    found, _ = report_center.shortage_rows(
        conn,
        inst,
        {k: f.get(k) for k in ("academic_year_id", "department_id", "course_id")},
    )
    departments = dict(
        conn.execute(
            """
            select d.id::text, c.department_id::text
            from public.divisions d
            join public.semesters sem on sem.id = d.semester_id
            join public.courses c on c.id = sem.course_id
            where d.institution_id = %s
            """,
            (inst,),
        ).fetchall()
    )
    overall: set[str] = set()
    any_short: set[str] = set()
    by_department: dict[str, set[str]] = {}
    by_subject: dict[str, dict[str, Any]] = {}
    for r in found:
        any_short.add(r["student_id"])
        dep = departments.get(r["division"]["id"])
        if dep:
            by_department.setdefault(dep, set()).add(r["student_id"])
        if r["subject"] is None:
            overall.add(r["student_id"])
        else:
            entry = by_subject.setdefault(
                r["subject"]["code"], {"name": r["subject"]["name"], "students": 0}
            )
            entry["students"] += 1
    return {
        "students": len(any_short),
        "overall": len(overall),
        "by_subject": sorted(
            ({"code": k, **v} for k, v in by_subject.items()),
            key=lambda e: -e["students"],
        )[:10],
        "_departments": {k: len(v) for k, v in by_department.items()},
    }


def _fees(cur: psycopg.Cursor[Any], p: dict[str, Any], zone: Any) -> dict[str, Any]:
    cur.execute(
        f"""
        select floor(extract(epoch from p.paid_at) / 900)::bigint as bucket,
               p.method, c.department_id::text as department_id, sum(p.amount) as amount,
               count(*) as n
        from public.fee_payments p
        join public.student_fees sf on sf.id = p.student_fee_id and sf.deleted_at is null
        join public.students s on s.id = sf.student_id and s.deleted_at is null
        join public.courses c on c.id = s.course_id
        where p.institution_id = %(i)s and p.status = 'completed'
          and p.verification_status = 'verified'
          and p.paid_at >= %(start)s and p.paid_at < %(end)s
          and (%(year)s::uuid is null or sf.academic_year_id = %(year)s::uuid)
          and {_COURSE}
        group by 1, 2, 3
        """,  # noqa: S608
        p,
    )
    # Grouped by 15-minute buckets in SQL (every real UTC offset is a multiple of 15
    # minutes) and by the college's month here, so no time-zone data is needed in
    # the database.
    months: dict[date, Decimal] = {}
    methods: dict[str, Decimal] = {}
    departments_collected: dict[str, Decimal] = {}
    collected = Decimal("0.00")
    for r in cur.fetchall():
        amount = fees.money(r["amount"])
        month = _local(r["bucket"], zone).replace(day=1)
        months[month] = months.get(month, Decimal("0.00")) + amount
        methods[r["method"]] = methods.get(r["method"], Decimal("0.00")) + amount
        departments_collected[r["department_id"]] = (
            departments_collected.get(r["department_id"], Decimal("0.00")) + amount
        )
        collected += amount
    cur.execute(
        f"""
        select c.department_id::text as department_id,
               coalesce(sum(sf.amount_due + sf.late_fee_total), 0) as assigned,
               coalesce(sum(sf.amount_paid), 0) as paid,
               coalesce(sum(sf.balance) filter (where {fees.OPEN_SQL}), 0) as outstanding,
               coalesce(sum(sf.balance) filter (where {fees.OPEN_SQL} and {fees.OVERDUE_SQL}),
                        0) as overdue,
               count(distinct sf.student_id) filter (where {fees.OPEN_SQL}
                                                     and {fees.OVERDUE_SQL}) as defaulters
        from public.student_fees sf
        join public.students s on s.id = sf.student_id and s.deleted_at is null
        join public.courses c on c.id = s.course_id
        where sf.institution_id = %(i)s and sf.deleted_at is null
          and (%(year)s::uuid is null or sf.academic_year_id = %(year)s::uuid)
          and {_COURSE}
        group by 1
        """,  # noqa: S608
        p,
    )
    outstanding_rows = cur.fetchall()

    def total(key: str) -> Decimal:
        return sum((fees.money(r[key]) for r in outstanding_rows), Decimal("0.00"))

    return {
        "collected": float(collected),
        "by_month": [
            {"month": m.isoformat()[:7], "amount": float(v)} for m, v in sorted(months.items())
        ],
        "by_method": [
            {"method": k, "label": fees.METHOD_LABELS.get(k, k), "amount": float(v)}
            for k, v in sorted(methods.items(), key=lambda i: -i[1])
        ],
        "assigned": float(total("assigned")),
        "paid": float(total("paid")),
        "outstanding": float(total("outstanding")),
        "overdue": float(total("overdue")),
        "defaulters": sum(int(r["defaulters"]) for r in outstanding_rows),
        "_departments": {
            r["department_id"]: {
                "outstanding": float(fees.money(r["outstanding"])),
                "collected": float(departments_collected.get(r["department_id"], 0)),
            }
            for r in outstanding_rows
        }
        | {
            k: {"outstanding": 0.0, "collected": float(v)}
            for k, v in departments_collected.items()
            if k not in {r["department_id"] for r in outstanding_rows}
        },
    }


def _exams(conn: psycopg.Connection, inst: str, p: dict[str, Any]) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            select ex.id::text as id, c.department_id::text as department_id
            from public.examinations ex
            join public.semesters sem on sem.id = ex.semester_id
            join public.courses c on c.id = sem.course_id
            where ex.institution_id = %(i)s and ex.deleted_at is null
              and ex.status = 'published' and ex.result_published_at is not null
              and ex.result_published_at >= %(start)s and ex.result_published_at < %(end)s
              and (%(year)s::uuid is null or sem.academic_year_id = %(year)s::uuid)
              and {_COURSE}
            order by ex.result_published_at desc
            limit 20
            """,  # noqa: S608
            p,
        )
        exams = cur.fetchall()
    rows = []
    departments: dict[str, list[int]] = {}
    for item in exams:
        exam = exam_service.load_exam(conn, inst, item["id"])
        data = result_service.compute(conn, exam)
        results = [s["result"] for s in data["students"] if s["result"].complete]
        passed = sum(1 for r in results if r.passed)
        stats = departments.setdefault(item["department_id"], [0, 0])
        stats[0] += passed
        stats[1] += len(results)
        rows.append(
            {
                "id": item["id"],
                "name": exam["name"],
                "course_code": exam["course_code"],
                "semester_number": exam["semester_number"],
                "students": len(results),
                "passed": passed,
                "failed": len(results) - passed,
                "pass_rate": round(passed * 100 / len(results), 1) if results else None,
                "average_percentage": round(
                    float(sum(r.percentage for r in results) / len(results)), 2
                )
                if results
                else None,
            }
        )
    rows.reverse()  # oldest first, for a left-to-right chart
    return {
        "examinations": rows,
        "_departments": {
            k: round(v[0] * 100 / v[1], 1) if v[1] else None for k, v in departments.items()
        },
    }


def _forms(cur: psycopg.Cursor[Any], p: dict[str, Any]) -> dict[str, Any]:
    cur.execute(
        f"""
        select f.id::text as id, f.title, f.due_at,
               count(*) as assigned,
               count(*) filter (where a.status in ('submitted', 'approved')) as submitted,
               count(*) filter (where a.status in ('pending', 'rejected',
                                                  'resubmission_requested')) as incomplete,
               count(*) filter (where a.status in ('pending', 'rejected',
                                                  'resubmission_requested')
                                and f.due_at is not null and f.due_at < now()) as overdue
        from public.forms f
        join public.student_form_assignments a on a.form_id = f.id
        join public.students s on s.id = a.student_id and s.deleted_at is null
        join public.courses c on c.id = s.course_id
        where f.institution_id = %(i)s and f.deleted_at is null and f.status = 'published'
          and {_COURSE}
        group by f.id, f.title, f.due_at
        order by count(*) filter (where a.status in ('pending', 'rejected',
                                                     'resubmission_requested')) desc, f.title
        """,  # noqa: S608
        p,
    )
    forms = [
        {
            k: (int(v) if k in ("assigned", "submitted", "incomplete", "overdue") else v)
            for k, v in r.items()
        }
        for r in cur.fetchall()
    ]
    return {
        "open_forms": len(forms),
        "assigned": sum(f["assigned"] for f in forms),
        "incomplete": sum(f["incomplete"] for f in forms),
        "overdue": sum(f["overdue"] for f in forms),
        "forms": forms[:10],
    }


def _notifications(cur: psycopg.Cursor[Any], p: dict[str, Any], zone: Any) -> dict[str, Any]:
    scoped = bool(p["department"] or p["course"])
    cur.execute(
        f"""
        select floor(extract(epoch from d.created_at) / 900)::bigint as bucket, d.channel,
               d.status,
               count(*) as n
        from public.notification_deliveries d
        where d.institution_id = %(i)s and d.created_at >= %(start)s and d.created_at < %(end)s
          and (not %(scoped)s or d.student_id in (
              select s.id from public.students s join public.courses c on c.id = s.course_id
              where s.institution_id = %(i)s and {_COURSE}))
        group by 1, 2, 3
        """,  # noqa: S608
        p | {"scoped": scoped},
    )
    groups = {
        "sent": ("accepted", "delivered", "read"),
        "failed": ("failed", "dead"),
        "pending": ("pending", "sending", "retry_scheduled"),
        "skipped": ("skipped", "cancelled"),
    }

    def group_of(status: str) -> str:
        return next(g for g, members in groups.items() if status in members)

    channels: dict[str, dict[str, int]] = {
        c: dict.fromkeys(groups, 0) for c in ("email", "whatsapp", "push")
    }
    days: dict[date, dict[str, dict[str, int]]] = {}
    for r in cur.fetchall():
        n = int(r["n"])
        g = group_of(r["status"])
        channels[r["channel"]][g] += n
        day = days.setdefault(
            _local(r["bucket"], zone),
            {
                "email": {"sent": 0, "failed": 0},
                "whatsapp": {"sent": 0, "failed": 0},
                "push": {"sent": 0, "failed": 0},
            },
        )
        if g in ("sent", "failed"):
            day[r["channel"]][g] += n
    totals = {g: sum(c[g] for c in channels.values()) for g in groups}
    attempted = totals["sent"] + totals["failed"]
    return {
        "totals": totals,
        "success_rate": round(totals["sent"] * 100 / attempted, 1) if attempted else None,
        "by_channel": [{"channel": c, **v} for c, v in channels.items()],
        "daily": [{"date": d.isoformat(), **v} for d, v in sorted(days.items())],
    }


def analytics(user: CurrentUser, args: dict[str, Any]) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        inst = institution_scope(user, conn)
        today = fees.institution_today(conn, inst)
        f = _filters(args, today)
        report_center._check_ids(conn, inst, f)
        zone = fees.institution_zone(conn, inst)
        p = _p(
            inst,
            f,
            **{
                "from": f["from"],
                "to": f["to"],
                "start": datetime.combine(f["from"], time(0), tzinfo=zone),
                "end": datetime.combine(f["to"] + timedelta(days=1), time(0), tzinfo=zone),
                "today": today,
            },
        )
        policy = att.load_policy(conn, inst)
        enrollment = _enrollment(cur, p)
        attendance = _attendance(cur, p, policy)
        shortages = _shortages(conn, inst, f)
        fee_data = _fees(cur, p, zone)
        exams = _exams(conn, inst, p)
        forms = _forms(cur, p)
        notifications = _notifications(cur, p, zone)
        cur.execute(
            "select id::text as id, name, code from public.departments "
            "where institution_id = %s and deleted_at is null "
            "and (%s::uuid is null or id = %s::uuid) order by name",
            (inst, f.get("department_id"), f.get("department_id")),
        )
        department_rows = cur.fetchall()
    students = {d["id"]: d["students"] for d in enrollment["by_department"]}
    departments = [
        {
            "id": d["id"],
            "name": d["name"],
            "code": d["code"],
            "students": students.get(d["id"], 0),
            "attendance_percentage": attendance["_departments"].get(d["id"]),
            "short_students": shortages["_departments"].get(d["id"], 0),
            "collected": fee_data["_departments"].get(d["id"], {}).get("collected", 0.0),
            "outstanding": fee_data["_departments"].get(d["id"], {}).get("outstanding", 0.0),
            "pass_rate": exams["_departments"].get(d["id"]),
        }
        for d in department_rows
    ]
    for part in (attendance, shortages, fee_data, exams):
        part.pop("_departments", None)
    return serialise(
        {
            "range": {"from": f["from"], "to": f["to"]},
            "filters": {k: (v.isoformat() if isinstance(v, date) else v) for k, v in f.items()},
            "enrollment": enrollment,
            "attendance": attendance,
            "shortages": shortages,
            "fees": fee_data,
            "examinations": exams,
            "forms": forms,
            "notifications": notifications,
            "departments": departments,
        }
    )
