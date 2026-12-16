"""Student fee obligations, adjustments and the portal fee view (Phase 5).

Staff (college administrators, fees.manage):
* list fees with filters, including the derived "overdue" and "pending" (unpaid or
  partly paid) statuses, with totals for the filtered set;
* open one fee: amounts, payments, adjustments, reminders sent and a timeline;
* add an individual obligation (a fine, a hostel fee, ...) for one student;
* change the due date, remarks or late-fee rule of a fee, or its amount while nothing
  has been paid or adjusted; cancel a fee that was assigned by mistake (only while it
  has no payments or adjustments - otherwise it is waived, which keeps the record).

Adjustments (fees.adjust: college administrators only, never grantable; ADR-024):
concession, scholarship or waiver, each with a reason, approved in one step and
audited. Reversing an adjustment (late fees included) also needs a reason. Every
adjustment sends guardians the updated balance.

Portal (GET /fees/students/<id>): parents see their linked children; students their
own fees as the college allows (fee_student_visibility: full / status / hidden);
a teacher granted fees.read sees students in their classes; admins their college.
Anything outside that scope answers 404.
"""

from __future__ import annotations

from datetime import date
from typing import Any

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service, fee_notify, scope
from services import fee_calc as calc
from services.admin_common import db, institution_scope, integrity_error, like, page_meta, serialise
from services.institution_service import load_settings
from services.permissions import Role
from utils.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from utils.validation import (
    Errors,
    choice_field,
    date_field,
    int_field,
    present,
    string_field,
    uuid_field,
)

OBLIGATION_FIELDS = frozenset(
    {
        "student_id",
        "name",
        "category",
        "amount",
        "due_date",
        "academic_year_id",
        "semester_number",
        "remarks",
        "late_fee_amount",
        "late_fee_grace_days",
    }
)
UPDATE_FIELDS = frozenset(
    {"due_date", "remarks", "late_fee_amount", "late_fee_grace_days", "amount", "name"}
)
ADJUSTMENT_FIELDS = frozenset({"kind", "amount", "reason"})
REASON_FIELDS = frozenset({"reason"})

_FROM = """
    from public.student_fees sf
    join public.students s on s.id = sf.student_id
    join public.courses c on c.id = s.course_id
    join public.academic_years ay on ay.id = sf.academic_year_id
    left join lateral (
        select e.division_id, d.code as division_code, d.name as division_name,
               sem.number as current_semester
        from public.student_enrollments e
        join public.divisions d on d.id = e.division_id
        join public.semesters sem on sem.id = e.semester_id
        where e.student_id = s.id and e.status = 'active'
        order by sem.number desc
        limit 1
    ) en on true
"""
_COLUMNS = """
    sf.id::text as id, sf.student_id::text as student_id, s.full_name, s.enrollment_no,
    s.course_id::text as course_id, c.code as course_code, en.division_id::text as division_id,
    en.division_code, sf.fee_structure_id::text as fee_structure_id, sf.name, sf.category,
    sf.academic_year_id::text as academic_year_id, ay.label as academic_year,
    sf.semester_number, sf.amount_due, sf.late_fee_total, sf.concession, sf.waived_amount,
    sf.amount_paid, sf.pending_clearance, sf.balance, sf.due_date, sf.status, sf.remarks,
    sf.late_fee_amount, sf.late_fee_grace_days, sf.created_at, sf.updated_at
"""
_LIST = "select {columns}, count(*) over () as _total {source} where {where} order by {order}"
_SUMMARY = """
    select count(*) as count,
           count(distinct sf.student_id) as students,
           coalesce(sum(sf.amount_due + sf.late_fee_total), 0) as total_assigned,
           coalesce(sum(sf.concession + sf.waived_amount), 0) as adjustments,
           coalesce(sum(sf.amount_paid), 0) as collected,
           coalesce(sum(sf.pending_clearance), 0) as pending_clearance,
           coalesce(sum(sf.balance), 0) as outstanding,
           count(*) filter (where {overdue}) as overdue_count,
           coalesce(sum(sf.balance) filter (where {overdue}), 0) as overdue_amount
    {source} where {where}
"""


def _reject_unknown(body: dict[str, Any], allowed: frozenset[str], errors: Errors) -> None:
    for key in body:
        if key not in allowed:
            errors.add(key, "Unknown field.")


def _reason(body: dict[str, Any], errors: Errors, name: str = "reason") -> str | None:
    reason = string_field(body, name, errors, max_length=500)
    if reason is not None and len(reason) < 2:
        errors.add(name, "Enter a reason.")
    return reason


def _filters(
    *,
    institution: str,
    today: date,
    status: str | None = None,
    academic_year_id: str | None = None,
    course_id: str | None = None,
    semester_number: int | None = None,
    division_id: str | None = None,
    structure_id: str | None = None,
    category: str | None = None,
    student_id: str | None = None,
    q: str | None = None,
    due_from: str | None = None,
    due_to: str | None = None,
) -> tuple[str, dict[str, Any]]:
    where = ["sf.institution_id = %(i)s", "sf.deleted_at is null", "s.deleted_at is null"]
    params: dict[str, Any] = {"i": institution, "today": today}
    if status == "overdue":
        where.append(calc.OVERDUE_SQL)
    elif status == "pending":
        where.append(calc.OPEN_SQL)
    elif status:
        where.append("sf.status = %(status)s")
        params["status"] = status
    for column, key, value in (
        ("sf.academic_year_id", "year", academic_year_id),
        ("s.course_id", "course", course_id),
        ("sf.semester_number", "sem", semester_number),
        ("en.division_id", "division", division_id),
        ("sf.fee_structure_id", "structure", structure_id),
        ("sf.category", "category", category),
        ("sf.student_id", "student", student_id),
    ):
        if value is not None:
            where.append(f"{column} = %({key})s")
            params[key] = value
    if due_from:
        where.append("sf.due_date >= %(due_from)s")
        params["due_from"] = due_from
    if due_to:
        where.append("sf.due_date <= %(due_to)s")
        params["due_to"] = due_to
    if q:
        where.append(
            "(s.full_name ilike %(q)s or s.enrollment_no ilike %(q)s or sf.name ilike %(q)s)"
        )
        params["q"] = like(q)
    return " and ".join(where), params


def list_fees(
    user: CurrentUser, *, page: int, page_size: int, **filters: Any
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        today = calc.institution_today(conn, institution)
        where, params = _filters(institution=institution, today=today, **filters)
        order = (
            "sf.due_date nulls last, s.full_name, sf.name"
            if filters.get("status") in ("overdue", "pending", "unpaid", "partial")
            else "sf.created_at desc, s.full_name, sf.name"
        )
        cur.execute(
            sql.SQL(_LIST + " limit %(limit)s offset %(offset)s").format(
                columns=sql.SQL(_COLUMNS),
                source=sql.SQL(_FROM),
                where=sql.SQL(where),
                order=sql.SQL(order),
            ),
            {**params, "limit": page_size, "offset": (page - 1) * page_size},
        )
        rows = cur.fetchall()
        cur.execute(
            sql.SQL(_SUMMARY).format(
                overdue=sql.SQL(calc.OVERDUE_SQL), source=sql.SQL(_FROM), where=sql.SQL(where)
            ),
            params,
        )
        summary = cur.fetchone() or {}
    meta: dict[str, Any] = page_meta(page, page_size, rows)
    meta["summary"] = serialise(summary)
    meta["today"] = today.isoformat()
    return serialise([calc.enrich(r, today) for r in rows]), meta


def load_fee(
    conn: psycopg.Connection, institution: str, fee_id: str, *, lock: bool = False
) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        if lock:
            cur.execute(
                "select 1 from public.student_fees where id = %s and institution_id = %s"
                " for update",
                (fee_id, institution),
            )
        cur.execute(
            sql.SQL("select {columns} {source} where {where}").format(
                columns=sql.SQL(_COLUMNS),
                source=sql.SQL(_FROM),
                where=sql.SQL(
                    "sf.id = %(id)s and sf.institution_id = %(i)s and sf.deleted_at is null"
                ),
            ),
            {"id": fee_id, "i": institution},
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Fee not found.")
    return row


def _payments(conn: psycopg.Connection, fee_ids: list[str]) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select p.id::text as id, p.student_fee_id::text as student_fee_id, p.amount,
                   p.paid_at, p.method, p.reference_no, p.receipt_no, p.status,
                   p.verification_status, p.verified_at, p.bounce_reason, p.reversed_at,
                   p.reversal_reason, p.source, p.payer_name, p.remarks, p.created_at,
                   rb.full_name as recorded_by_name, vb.full_name as verified_by_name,
                   xb.full_name as reversed_by_name, sf.name as fee_name
            from public.fee_payments p
            join public.student_fees sf on sf.id = p.student_fee_id
            left join public.profiles rb on rb.id = p.recorded_by
            left join public.profiles vb on vb.id = p.verified_by
            left join public.profiles xb on xb.id = p.reversed_by
            where p.student_fee_id = any(%s::uuid[])
            order by p.paid_at desc, p.created_at desc
            """,
            (fee_ids,),
        )
        return cur.fetchall()


def _adjustments(conn: psycopg.Connection, fee_ids: list[str]) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select a.id::text as id, a.student_fee_id::text as student_fee_id, a.kind,
                   a.amount, a.reason, a.source, a.status, a.approved_at, a.reversed_at,
                   a.reversal_reason, ab.full_name as approved_by_name,
                   rb.full_name as reversed_by_name, sf.name as fee_name
            from public.fee_adjustments a
            join public.student_fees sf on sf.id = a.student_fee_id
            left join public.profiles ab on ab.id = a.approved_by
            left join public.profiles rb on rb.id = a.reversed_by
            where a.student_fee_id = any(%s::uuid[])
            order by a.approved_at desc
            """,
            (fee_ids,),
        )
        return cur.fetchall()


def _timeline(
    fee: dict[str, Any],
    assigned_by: str | None,
    payments: list[dict[str, Any]],
    adjustments: list[dict[str, Any]],
    events: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = [
        {
            "at": fee["created_at"],
            "kind": "assigned",
            "text": f"Fee assigned: {calc.rupees(fee['amount_due'])}",
            "by": assigned_by,
        }
    ]
    for p in payments:
        method = calc.METHOD_LABELS.get(p["method"], p["method"])
        items.append(
            {
                "at": p["created_at"],
                "kind": "payment",
                "text": f"{calc.rupees(p['amount'])} received by {method}, "
                f"receipt {p['receipt_no']}"
                + (
                    " (awaiting clearance)"
                    if p["verification_status"] == "pending_clearance"
                    else ""
                ),
                "by": p["recorded_by_name"],
            }
        )
        if (
            p["verification_status"] in ("verified", "bounced")
            and p["verified_at"]
            and (p["method"] in calc.CLEARANCE_METHODS)
        ):
            items.append(
                {
                    "at": p["verified_at"],
                    "kind": "bounced" if p["verification_status"] == "bounced" else "cleared",
                    "text": (
                        f"{method} {p['receipt_no']} bounced: {p['bounce_reason']}"
                        if p["verification_status"] == "bounced"
                        else f"{method} {p['receipt_no']} cleared"
                    ),
                    "by": p["verified_by_name"],
                }
            )
        if p["status"] == "reversed":
            items.append(
                {
                    "at": p["reversed_at"],
                    "kind": "reversed",
                    "text": f"Payment {p['receipt_no']} reversed: {p['reversal_reason']}",
                    "by": p["reversed_by_name"],
                }
            )
    for a in adjustments:
        label = calc.ADJUSTMENT_LABELS.get(a["kind"], a["kind"])
        items.append(
            {
                "at": a["approved_at"],
                "kind": "late_fee" if a["kind"] == "late_fee" else "adjustment",
                "text": f"{label} {calc.rupees(a['amount'])}: {a['reason']}",
                "by": a["approved_by_name"]
                or ("Late fee rule" if a["source"] == "late_fee_rule" else None),
            }
        )
        if a["status"] == "reversed":
            items.append(
                {
                    "at": a["reversed_at"],
                    "kind": "adjustment_reversed",
                    "text": f"{label} {calc.rupees(a['amount'])} reversed: {a['reversal_reason']}",
                    "by": a["reversed_by_name"],
                }
            )
    labels = {
        "upcoming": "Upcoming payment reminder",
        "due_today": "Due-date reminder",
        "overdue": "Overdue reminder",
        "payment_confirmation": "Payment confirmation",
        "balance_update": "Updated balance",
    }
    for e in events:
        items.append(
            {
                "at": e["created_at"],
                "kind": "notification",
                "text": f"{labels.get(e['kind'], e['kind'])} sent to "
                f"{e['notification_count']} guardian{'s' if e['notification_count'] != 1 else ''}",
                "by": None,
            }
        )
    return sorted(items, key=lambda i: i["at"], reverse=True)


def _events(conn: psycopg.Connection, fee_ids: list[str]) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, student_fee_id::text as student_fee_id, kind, condition,
                   notification_count, created_at
            from public.fee_notification_events
            where student_fee_id = any(%s::uuid[])
            order by created_at desc
            """,
            (fee_ids,),
        )
        return cur.fetchall()


def fee_detail(conn: psycopg.Connection, institution: str, fee_id: str) -> dict[str, Any]:
    fee = load_fee(conn, institution, fee_id)
    today = calc.institution_today(conn, institution)
    payments = _payments(conn, [fee_id])
    adjustments = _adjustments(conn, [fee_id])
    events = _events(conn, [fee_id])
    row = conn.execute(
        "select p.full_name from public.student_fees sf join public.profiles p"
        " on p.id = sf.assigned_by where sf.id = %s",
        (fee_id,),
    ).fetchone()
    detail = calc.enrich(fee, today)
    detail["payments"] = payments
    detail["adjustments"] = adjustments
    detail["notification_events"] = events
    detail["timeline"] = _timeline(fee, row[0] if row else None, payments, adjustments, events)
    detail["can_cancel"] = not payments and not adjustments
    detail["today"] = today
    return serialise(detail)


def get_fee(user: CurrentUser, fee_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        return fee_detail(conn, institution, fee_id)


# ------------------------------------------------------------------ obligations


def create_obligation(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, OBLIGATION_FIELDS, errors)
    student_id = uuid_field(body, "student_id", errors)
    name = string_field(body, "name", errors, max_length=200)
    if name is not None and len(name) < 2:
        errors.add("name", "Enter at least 2 characters.")
    category = choice_field(body, "category", calc.CATEGORIES, errors, default="other")
    amount = calc.money_field(body, "amount", errors)
    due = date_field(body, "due_date", errors, required=False)
    year = uuid_field(body, "academic_year_id", errors, required=False)
    semester = int_field(body, "semester_number", errors, required=False, minimum=1, maximum=12)
    remarks = string_field(body, "remarks", errors, required=False, max_length=500)
    late_amount = calc.money_field(body, "late_fee_amount", errors, required=False)
    grace = int_field(body, "late_fee_grace_days", errors, required=False, minimum=0, maximum=365)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        student = conn.execute(
            "select id from public.students where id = %s and institution_id = %s"
            " and deleted_at is null",
            (student_id, institution),
        ).fetchone()
        if student is None:
            raise ValidationError(details={"student_id": ["Choose a student of your college."]})
        if year is None:
            current = conn.execute(
                "select id::text from public.academic_years where institution_id = %s"
                " order by is_current desc, starts_on desc limit 1",
                (institution,),
            ).fetchone()
            if current is None:
                raise ValidationError(
                    details={"academic_year_id": ["Set up an academic year first."]}
                )
            year = current[0]
        elif not conn.execute(
            "select 1 from public.academic_years where id = %s and institution_id = %s",
            (year, institution),
        ).fetchone():
            raise ValidationError(details={"academic_year_id": ["Choose an academic year."]})
        try:
            with conn.transaction():
                row = conn.execute(
                    """
                    insert into public.student_fees
                        (institution_id, student_id, academic_year_id, semester_number, name,
                         category, amount_due, due_date, remarks, late_fee_amount,
                         late_fee_grace_days, assigned_by)
                    values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    returning id::text
                    """,
                    (
                        institution,
                        student_id,
                        year,
                        semester,
                        name,
                        category,
                        amount,
                        due,
                        remarks,
                        late_amount,
                        grace or 0,
                        user.profile_id,
                    ),
                ).fetchone()
                assert row is not None
                audit_service.record(
                    conn,
                    "fee.assigned",
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                    entity_type="student_fee",
                    entity_id=row[0],
                    metadata={
                        "student_id": student_id,
                        "name": name,
                        "amount": str(amount),
                        "due_date": due,
                        "individual": True,
                    },
                )
        except psycopg.Error as exc:
            raise integrity_error(exc) from exc
        return fee_detail(conn, institution, row[0])


def update_fee(user: CurrentUser, fee_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, UPDATE_FIELDS, errors)
    changes: dict[str, Any] = {}
    if "due_date" in body:
        changes["due_date"] = date_field(body, "due_date", errors, required=False)
    if "remarks" in body:
        changes["remarks"] = string_field(body, "remarks", errors, required=False, max_length=500)
    if "name" in body:
        name = string_field(body, "name", errors, max_length=200)
        if name is not None and len(name) < 2:
            errors.add("name", "Enter at least 2 characters.")
        changes["name"] = name
    if "late_fee_amount" in body:
        changes["late_fee_amount"] = calc.money_field(
            body, "late_fee_amount", errors, required=False
        )
    if "late_fee_grace_days" in body:
        changes["late_fee_grace_days"] = (
            int_field(body, "late_fee_grace_days", errors, required=False, minimum=0, maximum=365)
            or 0
        )
    if "amount" in body:
        changes["amount_due"] = calc.money_field(body, "amount", errors)
    errors.raise_if_any()
    if not changes:
        raise ValidationError("Nothing to change.", code="no_changes")
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            fee = load_fee(conn, institution, fee_id, lock=True)
            touched = conn.execute(
                "select exists (select 1 from public.fee_payments where student_fee_id = %(f)s)"
                " or exists (select 1 from public.fee_adjustments where student_fee_id = %(f)s)",
                {"f": fee_id},
            ).fetchone()
            if "amount_due" in changes and touched and touched[0]:
                raise ConflictError(
                    "The amount cannot change once payments or adjustments are recorded. "
                    "Approve a concession or waiver instead.",
                    code="fee_in_use",
                    details={"amount": ["Payments or adjustments exist."]},
                )
            if {"late_fee_amount", "late_fee_grace_days"} & changes.keys() and calc.money(
                fee["late_fee_total"]
            ) > 0:
                raise ConflictError(
                    "A late fee has already been added to this fee. Reverse it first to "
                    "change the rule.",
                    code="late_fee_applied",
                )
            try:
                conn.execute(
                    sql.SQL("update public.student_fees set {} where id = {}").format(
                        sql.SQL(", ").join(
                            sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder(k))
                            for k in changes
                        ),
                        sql.Placeholder("_id"),
                    ),
                    {**changes, "_id": fee_id},
                )
            except psycopg.Error as exc:
                raise integrity_error(exc) from exc
            audit_service.record(
                conn,
                "fee.updated",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="student_fee",
                entity_id=fee_id,
                metadata={
                    "student_id": fee["student_id"],
                    "changes": serialise(
                        {k: {"from": fee.get(k), "to": v} for k, v in changes.items()}
                    ),
                },
            )
        return fee_detail(conn, institution, fee_id)


def cancel_fee(user: CurrentUser, fee_id: str, body: dict[str, Any]) -> None:
    errors = Errors()
    _reject_unknown(body, REASON_FIELDS, errors)
    reason = _reason(body, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            fee = load_fee(conn, institution, fee_id, lock=True)
            touched = conn.execute(
                "select exists (select 1 from public.fee_payments where student_fee_id = %(f)s)"
                " or exists (select 1 from public.fee_adjustments where student_fee_id = %(f)s)",
                {"f": fee_id},
            ).fetchone()
            if touched and touched[0]:
                raise ConflictError(
                    "Payments or adjustments are recorded against this fee, so it cannot be "
                    "removed. Waive the remaining balance instead.",
                    code="fee_in_use",
                )
            conn.execute(
                "update public.student_fees set deleted_at = now() where id = %s", (fee_id,)
            )
            audit_service.record(
                conn,
                "fee.cancelled",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="student_fee",
                entity_id=fee_id,
                metadata={
                    "student_id": fee["student_id"],
                    "name": fee["name"],
                    "amount": str(fee["amount_due"]),
                    "reason": reason,
                },
            )


# ------------------------------------------------------------------ adjustments


def add_adjustment(user: CurrentUser, fee_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, ADJUSTMENT_FIELDS, errors)
    kind = choice_field(body, "kind", calc.ADJUSTMENT_KINDS, errors)
    amount = calc.money_field(body, "amount", errors, required=kind != "waiver")
    reason = _reason(body, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        settings = load_settings(conn, institution)
        with conn.transaction():
            fee = load_fee(conn, institution, fee_id, lock=True)
            amounts = calc.FeeAmounts.of(fee)
            limit = amounts.payable_now
            if limit <= 0:
                raise ConflictError(
                    "Nothing is outstanding on this fee"
                    + (
                        " apart from cheques awaiting clearance."
                        if amounts.pending_clearance > 0
                        else "."
                    ),
                    code="nothing_outstanding",
                )
            value = amount if amount is not None else limit
            if value > limit:
                raise ValidationError(
                    f"The most that can be adjusted is {calc.rupees(limit)}.",
                    code="exceeds_balance",
                    details={"amount": [f"At most {calc.rupees(limit)}."]},
                )
            row = conn.execute(
                """
                insert into public.fee_adjustments
                    (institution_id, student_fee_id, kind, amount, reason, approved_by)
                values (%s, %s, %s, %s, %s, %s)
                returning id::text
                """,
                (institution, fee_id, kind, value, reason, user.profile_id),
            ).fetchone()
            assert row is not None
            audit_service.record(
                conn,
                "fee.adjustment_approved",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="fee_adjustment",
                entity_id=row[0],
                metadata={
                    "student_fee_id": fee_id,
                    "student_id": fee["student_id"],
                    "kind": kind,
                    "amount": str(value),
                    "reason": reason,
                    "balance_before": str(amounts.balance),
                },
            )
            label = calc.ADJUSTMENT_LABELS[present(kind)].lower()
            fee_notify.notify(
                conn,
                settings,
                institution_id=institution,
                student_fee_id=fee_id,
                kind="balance_update",
                dedupe_key=f"fee_balance:adjustment:{row[0]}",
                condition={
                    "reason": f"a {label} of {calc.rupees(value)} was approved",
                    "adjustment_kind": kind,
                    "amount": value,
                },
                adjustment_id=row[0],
                actor_profile_id=user.profile_id,
            )
        return fee_detail(conn, institution, fee_id)


def reverse_adjustment(
    user: CurrentUser, adjustment_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, REASON_FIELDS, errors)
    reason = _reason(body, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        settings = load_settings(conn, institution)
        with conn.transaction():
            found = conn.execute(
                "select student_fee_id::text from public.fee_adjustments"
                " where id = %s and institution_id = %s",
                (adjustment_id, institution),
            ).fetchone()
            if found is None:
                raise NotFoundError("Adjustment not found.")
            fee_id = found[0]
            fee = load_fee(conn, institution, fee_id, lock=True)
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    "select kind, amount, status from public.fee_adjustments where id = %s",
                    (adjustment_id,),
                )
                adjustment = cur.fetchone()
            assert adjustment is not None
            if adjustment["status"] == "reversed":
                raise ConflictError("This adjustment is already reversed.", code="already_reversed")
            try:
                with conn.transaction():
                    conn.execute(
                        """
                        update public.fee_adjustments
                        set status = 'reversed', reversed_at = now(), reversed_by = %s,
                            reversal_reason = %s
                        where id = %s
                        """,
                        (user.profile_id, reason, adjustment_id),
                    )
            except psycopg.errors.CheckViolation:
                raise ConflictError(
                    "Reversing this late fee would leave more paid than is owed. EduConnect "
                    "does not record refunds; reverse the extra payment first.",
                    code="would_overpay",
                ) from None
            audit_service.record(
                conn,
                "fee.adjustment_reversed",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="fee_adjustment",
                entity_id=adjustment_id,
                metadata={
                    "student_fee_id": fee_id,
                    "student_id": fee["student_id"],
                    "kind": adjustment["kind"],
                    "amount": str(adjustment["amount"]),
                    "reason": reason,
                },
            )
            label = calc.ADJUSTMENT_LABELS.get(adjustment["kind"], "adjustment").lower()
            fee_notify.notify(
                conn,
                settings,
                institution_id=institution,
                student_fee_id=fee_id,
                kind="balance_update",
                dedupe_key=f"fee_balance:adjustment_reversed:{adjustment_id}",
                condition={
                    "reason": f"a {label} of {calc.rupees(adjustment['amount'])} was withdrawn",
                    "adjustment_kind": adjustment["kind"],
                    "amount": adjustment["amount"],
                },
                adjustment_id=adjustment_id,
                actor_profile_id=user.profile_id,
            )
        return fee_detail(conn, institution, fee_id)


# ------------------------------------------------------------------ portal


def student_visibility(conn: psycopg.Connection, user: CurrentUser, institution: str) -> str:
    """What this caller may see of a student's fees: full, status or hidden."""
    if user.role is not Role.STUDENT:
        return "full"
    return str(load_settings(conn, institution)["fee_student_visibility"])


def ensure_reader(conn: psycopg.Connection, user: CurrentUser, student_id: str) -> str:
    """Scope check for reading a student's fees; returns the student's institution."""
    scope.ensure_student_access(conn, user, student_id)
    row = conn.execute(
        "select institution_id::text from public.students where id = %s", (student_id,)
    ).fetchone()
    if row is None:  # pragma: no cover - access check found it
        raise NotFoundError("Student not found.")
    return row[0]


def student_overview(user: CurrentUser, student_id: str) -> dict[str, Any]:
    """Total assigned, paid and remaining; each fee with its due date; payment history
    with receipts. Read-only for everyone."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = ensure_reader(conn, user, student_id)
        visibility = student_visibility(conn, user, institution)
        if visibility == "hidden":
            raise ForbiddenError(
                "Your college shares fee details with parents only.", code="fees_hidden"
            )
        today = calc.institution_today(conn, institution)
        cur.execute(
            "select s.id::text as id, s.full_name, s.enrollment_no, c.code as course_code,"
            " c.name as course_name from public.students s"
            " join public.courses c on c.id = s.course_id where s.id = %s",
            (student_id,),
        )
        student = cur.fetchone()
        where, params = _filters(institution=institution, today=today, student_id=student_id)
        cur.execute(
            sql.SQL("select {columns} {source} where {where} order by {order}").format(
                columns=sql.SQL(_COLUMNS),
                source=sql.SQL(_FROM),
                where=sql.SQL(where),
                order=sql.SQL("sf.due_date nulls last, sf.name"),
            ),
            params,
        )
        fees = [calc.enrich(r, today) for r in cur.fetchall()]
        summary = calc.totals(fees, today)
        if visibility == "status":
            return serialise(
                {
                    "student": student,
                    "visibility": visibility,
                    "today": today,
                    "summary": {
                        "overdue_count": summary["overdue_count"],
                        "next_due_date": summary["next_due_date"],
                        "all_paid": summary["balance"] <= 0,
                    },
                    "fees": [
                        {
                            "id": f["id"],
                            "name": f["name"],
                            "category": f["category"],
                            "academic_year": f["academic_year"],
                            "due_date": f["due_date"],
                            "display_status": f["display_status"],
                        }
                        for f in fees
                    ],
                    "payments": [],
                }
            )
        fee_ids = [f["id"] for f in fees]
        payments = _payments(conn, fee_ids) if fee_ids else []
        adjustments = _adjustments(conn, fee_ids) if fee_ids else []
        for f in fees:
            for key in ("remarks", "late_fee_grace_days"):
                f.pop(key, None)
        for p in payments:
            # Staff names and internal notes stay in the office.
            for key in ("recorded_by_name", "verified_by_name", "reversed_by_name", "remarks"):
                p.pop(key, None)
            p["payment_status"] = calc.payment_status(p)
            # A receipt only for a confirmed payment (spec S-38).
            p["has_receipt"] = p["payment_status"] == "paid"
        return serialise(
            {
                "student": student,
                "visibility": visibility,
                "today": today,
                "summary": summary,
                "by_category": calc.by_category(fees),
                "fees": fees,
                "payments": payments,
                "adjustments": [
                    {
                        k: a[k]
                        for k in (
                            "id",
                            "student_fee_id",
                            "kind",
                            "amount",
                            "reason",
                            "status",
                            "approved_at",
                            "fee_name",
                        )
                    }
                    for a in adjustments
                ],
            }
        )


def portal_children(user: CurrentUser) -> list[dict[str, Any]]:
    """A summary per student the caller may see (parents: linked children; students:
    themselves), for the portal home and the fees menu."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        predicate, params = scope.student_filter(user)
        cur.execute(
            sql.SQL(
                "select s.id::text as id, s.full_name, s.enrollment_no,"
                " s.institution_id::text as institution_id"
                " from public.students s where "
            ).format()
            + predicate
            + sql.SQL(" order by s.full_name"),
            params,
        )
        students = cur.fetchall()
        out = []
        for st in students:
            visibility = student_visibility(conn, user, st["institution_id"])
            if visibility == "hidden":
                continue
            today = calc.institution_today(conn, st["institution_id"])
            where, fparams = _filters(
                institution=st["institution_id"], today=today, student_id=st["id"]
            )
            cur.execute(
                sql.SQL("select {columns} {source} where {where}").format(
                    columns=sql.SQL(_COLUMNS), source=sql.SQL(_FROM), where=sql.SQL(where)
                ),
                fparams,
            )
            fees = [calc.enrich(r, today) for r in cur.fetchall()]
            summary = calc.totals(fees, today)
            entry: dict[str, Any] = {
                "student_id": st["id"],
                "full_name": st["full_name"],
                "enrollment_no": st["enrollment_no"],
                "visibility": visibility,
                "overdue_count": summary["overdue_count"],
                "next_due_date": summary["next_due_date"],
                "fee_count": len(fees),
            }
            if visibility == "full":
                entry.update(
                    total_assigned=summary["total_assigned"],
                    paid=summary["paid"],
                    balance=summary["balance"],
                )
            out.append(entry)
    return serialise(out)
