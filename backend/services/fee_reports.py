"""Fee reports with CSV / PDF export (Phase 5).

* outstanding   every fee with a balance (filters as the fee list), with totals
* defaulters    students with at least one overdue fee: amount overdue, oldest due
                date, days overdue, and the primary guardian to contact
* collections   verified payments in a date range, by method, plus the cheques still
                awaiting clearance (not counted as collected)
* structures    per fee structure: students assigned, collected, outstanding, overdue

Every figure comes from the same columns the fee screens use (student_fees.balance
and the verified payments), so a report always agrees with the screens. Each report
carries a printable `table` ({title, subtitle, columns, rows}) for utils.exports.
College administrators only (fees.manage + reports via the admin routes).
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any

from psycopg import sql
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import fee_calc as calc
from services import student_fee_service as fees
from services.admin_common import db, institution_scope, serialise
from utils.errors import ValidationError


def _college(conn: Any, institution: str) -> str:
    row = conn.execute(
        "select name from public.institutions where id = %s", (institution,)
    ).fetchone()
    return row[0] if row else ""


def _d(value: Any) -> str:
    return value.strftime("%d %b %Y") if isinstance(value, date) else ""


def _amount(value: Any) -> str:
    return f"{calc.money(value):.2f}"


def outstanding(user: CurrentUser, **filters: Any) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        today = calc.institution_today(conn, institution)
        status = filters.pop("status", None) or "pending"
        if status not in ("pending", "overdue", "unpaid", "partial"):
            raise ValidationError(details={"status": ["Use pending, overdue, unpaid or partial."]})
        where, params = fees._filters(
            institution=institution, today=today, status=status, **filters
        )
        cur.execute(
            sql.SQL("select {c} {f} where {w} and sf.balance > 0 order by {o}").format(
                c=sql.SQL(fees._COLUMNS),
                f=sql.SQL(fees._FROM),
                w=sql.SQL(where),
                o=sql.SQL("en.division_code nulls last, s.full_name, sf.due_date nulls last"),
            ),
            params,
        )
        rows = [calc.enrich(r, today) for r in cur.fetchall()]
        college = _college(conn, institution)
    total = sum((calc.money(r["balance"]) for r in rows), calc.ZERO)
    overdue = sum((calc.money(r["balance"]) for r in rows if r["is_overdue"]), calc.ZERO)
    label = {
        "pending": "Pending",
        "overdue": "Overdue",
        "unpaid": "Unpaid",
        "partial": "Partly paid",
    }
    table = {
        "title": f"{label[status]} fees",
        "subtitle": [
            college,
            f"As on {_d(today)}: {len(rows)} fees, outstanding {calc.rupees(total)}"
            f" (overdue {calc.rupees(overdue)})",
        ],
        "columns": [
            "Student", "Enrollment no.", "Course", "Division", "Fee", "Due date", "Total",
            "Adjusted", "Paid", "Awaiting clearance", "Balance", "Status",
        ],
        "rows": [
            [
                r["full_name"], r["enrollment_no"], r["course_code"], r["division_code"],
                r["name"], _d(r["due_date"]), _amount(r["total_assigned"]),
                _amount(r["adjustments_total"]), _amount(r["amount_paid"]),
                _amount(r["pending_clearance"]), _amount(r["balance"]),
                calc.STATUS_LABELS[r["display_status"]]
                + (f" ({r['days_overdue']} days)" if r["is_overdue"] else ""),
            ]
            for r in rows
        ],
    }  # fmt: skip
    return serialise(
        {
            "kind": "outstanding",
            "today": today,
            "status": status,
            "fees": rows,
            "totals": {"count": len(rows), "outstanding": total, "overdue": overdue},
            "table": table,
        }
    )


def defaulters(
    user: CurrentUser,
    *,
    academic_year_id: str | None = None,
    course_id: str | None = None,
    division_id: str | None = None,
    min_days: int = 1,
) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        today = calc.institution_today(conn, institution)
        where, params = fees._filters(
            institution=institution,
            today=today,
            status="overdue",
            academic_year_id=academic_year_id,
            course_id=course_id,
            division_id=division_id,
        )
        params["cutoff"] = today - timedelta(days=min_days - 1)
        cur.execute(
            sql.SQL(
                """
                select sf.student_id::text as student_id, s.full_name, s.enrollment_no,
                       c.code as course_code, en.division_code,
                       count(*) as overdue_fees,
                       sum(sf.balance) as overdue_amount,
                       sum(sf.pending_clearance) as pending_clearance,
                       min(sf.due_date) as oldest_due_date,
                       string_agg(sf.name, '; ' order by sf.due_date) as fee_names,
                       g.full_name as guardian_name, g.phone as guardian_phone,
                       g.relationship as guardian_relationship
                {f}
                left join lateral (
                    select pa.full_name, pa.phone, sp.relationship
                    from public.student_parents sp
                    join public.parents pa on pa.id = sp.parent_id and pa.deleted_at is null
                    where sp.student_id = s.id
                    order by sp.is_primary desc, pa.full_name
                    limit 1
                ) g on true
                where {w} and sf.due_date < %(cutoff)s
                group by sf.student_id, s.full_name, s.enrollment_no, c.code,
                         en.division_code, g.full_name, g.phone, g.relationship
                order by sum(sf.balance) desc, s.full_name
                """
            ).format(f=sql.SQL(fees._FROM), w=sql.SQL(where)),
            params,
        )
        rows = cur.fetchall()
        college = _college(conn, institution)
    for r in rows:
        r["days_overdue"] = calc.days_overdue(r["oldest_due_date"], today)
    total = sum((calc.money(r["overdue_amount"]) for r in rows), calc.ZERO)
    table = {
        "title": "Fee defaulters",
        "subtitle": [
            college,
            f"As on {_d(today)}: {len(rows)} students with fees overdue"
            + (f" by {min_days} days or more" if min_days > 1 else "")
            + f", total overdue {calc.rupees(total)}",
        ],
        "columns": [
            "Student", "Enrollment no.", "Course", "Division", "Overdue fees", "Amount overdue",
            "Oldest due date", "Days overdue", "Guardian", "Phone",
        ],
        "rows": [
            [
                r["full_name"], r["enrollment_no"], r["course_code"], r["division_code"],
                r["overdue_fees"], _amount(r["overdue_amount"]), _d(r["oldest_due_date"]),
                r["days_overdue"], r["guardian_name"], r["guardian_phone"],
            ]
            for r in rows
        ],
    }  # fmt: skip
    return serialise(
        {
            "kind": "defaulters",
            "today": today,
            "min_days": min_days,
            "students": rows,
            "totals": {"students": len(rows), "overdue": total},
            "table": table,
        }
    )


def collections(
    user: CurrentUser, *, date_from: str | None, date_to: str | None, method: str | None
) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        today = calc.institution_today(conn, institution)
        start = date.fromisoformat(date_from) if date_from else today.replace(day=1)
        end = date.fromisoformat(date_to) if date_to else today
        if end < start:
            raise ValidationError(details={"to": ["The end date is before the start date."]})
        if (end - start).days > 400:
            raise ValidationError(details={"from": ["Choose at most about a year."]})
        zone = calc.institution_zone(conn, institution)
        params: dict[str, Any] = {
            "i": institution,
            "start": datetime.combine(start, time(0), tzinfo=zone),
            "end": datetime.combine(end + timedelta(days=1), time(0), tzinfo=zone),
            "method": method,
        }
        cur.execute(
            """
            select p.receipt_no, p.paid_at, p.amount, p.method, p.reference_no, p.status,
                   p.verification_status, s.full_name, s.enrollment_no, sf.name as fee_name,
                   rb.full_name as recorded_by_name
            from public.fee_payments p
            join public.student_fees sf on sf.id = p.student_fee_id
            join public.students s on s.id = sf.student_id
            left join public.profiles rb on rb.id = p.recorded_by
            where p.institution_id = %(i)s and p.paid_at >= %(start)s and p.paid_at < %(end)s
              and (%(method)s::text is null or p.method = %(method)s)
            order by p.paid_at, p.receipt_no
            """,
            params,
        )
        payments = cur.fetchall()
        college = _college(conn, institution)
    by_method: dict[str, Any] = {}
    collected = pending = calc.ZERO
    for p in payments:
        p["paid_on"] = p["paid_at"].astimezone(zone).date()
        counted = p["status"] == "completed" and p["verification_status"] == "verified"
        if counted:
            collected += calc.money(p["amount"])
            entry = by_method.setdefault(p["method"], {"count": 0, "amount": calc.ZERO})
            entry["count"] += 1
            entry["amount"] += calc.money(p["amount"])
        elif p["status"] == "completed" and p["verification_status"] == "pending_clearance":
            pending += calc.money(p["amount"])
        p["state"] = (
            "Reversed" if p["status"] == "reversed"
            else {"verified": "Collected", "pending_clearance": "Awaiting clearance",
                  "bounced": "Bounced"}[p["verification_status"]]
        )  # fmt: skip
    table = {
        "title": "Fee collections",
        "subtitle": [
            college,
            f"{_d(start)} to {_d(end)}"
            + (f", {calc.METHOD_LABELS[method]} only" if method else "")
            + f": collected {calc.rupees(collected)}; awaiting clearance {calc.rupees(pending)}",
            "Office-recorded payments. Cheques and DDs count as collected only once cleared.",
        ],
        "columns": [
            "Date", "Receipt no.", "Student", "Enrollment no.", "Fee", "Method", "Reference",
            "Amount", "Status",
        ],
        "rows": [
            [
                _d(p["paid_on"]), p["receipt_no"], p["full_name"], p["enrollment_no"],
                p["fee_name"], calc.METHOD_LABELS[p["method"]], p["reference_no"],
                _amount(p["amount"]), p["state"],
            ]
            for p in payments
        ],
    }  # fmt: skip
    return serialise(
        {
            "kind": "collections",
            "from": start,
            "to": end,
            "method": method,
            "payments": payments,
            "by_method": [
                {"method": m, "label": calc.METHOD_LABELS[m], **v}
                for m, v in sorted(by_method.items())
            ],
            "totals": {
                "collected": collected,
                "pending_clearance": pending,
                "count": len(payments),
            },
            "table": table,
        }
    )


def structures(user: CurrentUser, *, academic_year_id: str | None) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        today = calc.institution_today(conn, institution)
        cur.execute(
            """
            select fs.id::text as id, fs.name, ay.label as academic_year, c.code as course_code,
                   fs.semester_number, fs.amount, fs.due_date, fs.is_active,
                   count(sf.id) as assigned,
                   coalesce(sum(sf.amount_due + sf.late_fee_total), 0) as total_assigned,
                   coalesce(sum(sf.concession + sf.waived_amount), 0) as adjustments,
                   coalesce(sum(sf.amount_paid), 0) as collected,
                   coalesce(sum(sf.balance), 0) as outstanding,
                   count(sf.id) filter (where sf.balance > 0 and sf.due_date < %(today)s)
                       as overdue
            from public.fee_structures fs
            join public.academic_years ay on ay.id = fs.academic_year_id
            join public.courses c on c.id = fs.course_id
            left join public.student_fees sf
                   on sf.fee_structure_id = fs.id and sf.deleted_at is null
            where fs.institution_id = %(i)s and fs.deleted_at is null
              and (%(year)s::uuid is null or fs.academic_year_id = %(year)s)
            group by fs.id, ay.label, c.code
            order by ay.label desc, c.code, fs.semester_number nulls first, fs.name
            """,
            {"i": institution, "today": today, "year": academic_year_id},
        )
        rows = cur.fetchall()
        college = _college(conn, institution)
    table = {
        "title": "Fee structures: collection summary",
        "subtitle": [college, f"As on {_d(today)}"],
        "columns": [
            "Fee", "Year", "Course", "Semester", "Amount", "Students", "Total assigned",
            "Adjusted", "Collected", "Outstanding", "Overdue",
        ],
        "rows": [
            [
                r["name"], r["academic_year"], r["course_code"], r["semester_number"] or "All",
                _amount(r["amount"]), r["assigned"], _amount(r["total_assigned"]),
                _amount(r["adjustments"]), _amount(r["collected"]), _amount(r["outstanding"]),
                r["overdue"],
            ]
            for r in rows
        ],
    }  # fmt: skip
    return serialise({"kind": "structures", "today": today, "structures": rows, "table": table})
