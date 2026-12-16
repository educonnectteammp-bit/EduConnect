"""Recording fee payments, cheque clearance, reversals and receipts (Phase 5, ADR-023).

Recording (college administrators, fees.manage) - full or partial payments:
* The amount may not exceed what is payable now (the balance less cheques awaiting
  clearance); the database refuses an overpayment even if two clerks record at once,
  because the fee row is locked and a check constraint holds the totals.
* Duplicates are stopped three ways:
    - an idempotency key (sent by the screen with each submission): retrying the same
      submission returns the payment already recorded instead of a second one;
    - a UPI / card / bank transaction reference can be recorded once (unique index);
      the same cheque or DD number on the same fee needs the same confirmation as below;
    - a payment with the same fee, amount, method and date as an existing one answers
      409 `possible_duplicate` until the clerk confirms it is a separate payment.
* Cash, UPI, card and bank transfers count at once. A cheque or demand draft is
  "pending clearance": it is receipted ("subject to realisation") but not counted in
  the amount paid until it is marked cleared. A bounced cheque is never counted.
* Every payment is `source = manual`. An office entry is never treated as an online
  payment confirmation; gateway payments (Razorpay, a later phase) will arrive with
  source = gateway and the gateway's ids, which a manual entry cannot carry.
* Receipt numbers are {COLLEGE}/{FY}/{000001}, gap-free per college and financial year.
* Payments are never edited or deleted: a mistake is reversed with a reason.
* Every step is audited and sends the guardians a confirmation or updated balance.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service, fee_notify, student_fee_service
from services import fee_calc as calc
from services.admin_common import db, institution_scope, like, page_meta, serialise
from services.institution_service import load_settings
from services.permissions import PORTAL_ROLES
from utils.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from utils.validation import Errors, bool_field, choice_field, date_field, string_field

PAYMENT_FIELDS = frozenset(
    {
        "amount",
        "method",
        "paid_on",
        "reference_no",
        "payer_name",
        "remarks",
        "idempotency_key",
        "confirm_duplicate",
    }
)
REASON_FIELDS = frozenset({"reason"})
CLEAR_FIELDS = frozenset({"cleared_on"})

_PAYMENT_COLUMNS = """
    p.id::text as id, p.student_fee_id::text as student_fee_id, p.amount, p.paid_at,
    p.method, p.reference_no, p.receipt_no, p.status, p.verification_status, p.verified_at,
    p.bounce_reason, p.reversed_at, p.reversal_reason, p.source, p.payer_name, p.remarks,
    p.created_at, sf.name as fee_name, sf.student_id::text as student_id, s.full_name,
    s.enrollment_no, rb.full_name as recorded_by_name
"""
_PAYMENT_FROM = """
    from public.fee_payments p
    join public.student_fees sf on sf.id = p.student_fee_id
    join public.students s on s.id = sf.student_id
    left join public.profiles rb on rb.id = p.recorded_by
"""


def _reject_unknown(body: dict[str, Any], allowed: frozenset[str], errors: Errors) -> None:
    for key in body:
        if key not in allowed:
            errors.add(key, "Unknown field.")


_zone = calc.institution_zone


def _day_start(day: date, zone: ZoneInfo) -> datetime:
    return datetime.combine(day, time(0, 0), tzinfo=zone)


def _next_receipt(conn: psycopg.Connection, institution: str, day: date) -> str:
    """Gap-free: the counter row is locked by the upsert until the payment commits, and
    a rolled-back payment rolls the counter back with it."""
    year = calc.fiscal_year(day)
    row = conn.execute(
        """
        insert into public.fee_receipt_counters (institution_id, fiscal_year, last_number)
        values (%s, %s, 1)
        on conflict (institution_id, fiscal_year)
        do update set last_number = public.fee_receipt_counters.last_number + 1
        returning last_number,
                  (select code from public.institutions where id = %s)
        """,
        (institution, year, institution),
    ).fetchone()
    assert row is not None
    return calc.receipt_number(row[1], year, row[0])


def _load_payment(
    conn: psycopg.Connection, institution: str, payment_id: str, *, lock: bool = False
) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            sql.SQL("select {cols} {src} where p.id = %s and p.institution_id = %s").format(
                cols=sql.SQL(_PAYMENT_COLUMNS), src=sql.SQL(_PAYMENT_FROM)
            ),
            (payment_id, institution),
        )
        row = cur.fetchone()
        if row is None:
            raise NotFoundError("Payment not found.")
        if lock:
            # Fee first, then payment: the same order as recording, so no deadlock.
            cur.execute(
                "select 1 from public.student_fees where id = %s for update",
                (row["student_fee_id"],),
            )
            cur.execute("select 1 from public.fee_payments where id = %s for update", (payment_id,))
            cur.execute(
                sql.SQL("select {cols} {src} where p.id = %s").format(
                    cols=sql.SQL(_PAYMENT_COLUMNS), src=sql.SQL(_PAYMENT_FROM)
                ),
                (payment_id,),
            )
            row = cur.fetchone()
    assert row is not None
    return row


def _parse_payment(body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, PAYMENT_FIELDS, errors)
    amount = calc.money_field(body, "amount", errors)
    method = choice_field(body, "method", calc.METHODS, errors)
    paid_on = date_field(body, "paid_on", errors, required=False)
    reference = string_field(body, "reference_no", errors, required=False, max_length=100)
    if method in calc.REFERENCE_REQUIRED_METHODS and not reference:
        label = "cheque or DD number" if method in calc.CLEARANCE_METHODS else "transaction ID"
        errors.add("reference_no", f"Enter the {label}.")
    payer = string_field(body, "payer_name", errors, required=False, max_length=200)
    remarks = string_field(body, "remarks", errors, required=False, max_length=500)
    key = body.get("idempotency_key")
    idempotency_key = None
    if key is not None:
        try:
            idempotency_key = str(uuid.UUID(str(key)))
        except ValueError:
            errors.add("idempotency_key", "Must be a UUID.")
    confirm = bool_field(body, "confirm_duplicate", errors, default=False)
    errors.raise_if_any()
    return {
        "amount": amount,
        "method": method,
        "paid_on": date.fromisoformat(paid_on) if paid_on else None,
        "reference_no": reference,
        "payer_name": payer,
        "remarks": remarks,
        "idempotency_key": idempotency_key,
        "confirm_duplicate": confirm,
    }


def record_payment(
    user: CurrentUser, fee_id: str, body: dict[str, Any]
) -> tuple[dict[str, Any], bool]:
    """Returns (result, created). created is False when the idempotency key matched a
    payment already recorded (the same submission retried)."""
    data = _parse_payment(body)
    amount = data["amount"]
    method = data["method"]
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        settings = load_settings(conn, institution)
        today = calc.institution_today(conn, institution)
        paid_on = data["paid_on"] or today
        if paid_on > today:
            raise ValidationError(
                details={"paid_on": ["The payment date cannot be in the future."]}
            )
        with conn.transaction():
            fee = student_fee_service.load_fee(conn, institution, fee_id, lock=True)
            if data["idempotency_key"]:
                existing = conn.execute(
                    "select id::text, student_fee_id::text, amount from public.fee_payments"
                    " where institution_id = %s and idempotency_key = %s",
                    (institution, data["idempotency_key"]),
                ).fetchone()
                if existing:
                    if existing[1] != fee_id or calc.money(existing[2]) != amount:
                        raise ConflictError(
                            "This submission key was already used for a different payment.",
                            code="idempotency_conflict",
                        )
                    return _result(conn, institution, existing[0], replayed=True), False
            amounts = calc.FeeAmounts.of(fee)
            if amounts.payable_now <= 0:
                raise ConflictError(
                    "Nothing is outstanding on this fee"
                    + (
                        " apart from cheques awaiting clearance."
                        if amounts.pending_clearance > 0
                        else "."
                    ),
                    code="nothing_outstanding",
                )
            if amount > amounts.payable_now:
                raise ValidationError(
                    "The payment is more than the amount payable "
                    f"({calc.rupees(amounts.payable_now)}).",
                    code="exceeds_balance",
                    details={"amount": [f"At most {calc.rupees(amounts.payable_now)}."]},
                )
            reference = data["reference_no"]
            if reference and method in calc.UNIQUE_REFERENCE_METHODS:
                clash = conn.execute(
                    """
                    select p.receipt_no from public.fee_payments p
                    where p.institution_id = %s and p.method = %s
                      and lower(p.reference_no) = lower(%s) and p.status = 'completed'
                    """,
                    (institution, method, reference),
                ).fetchone()
                if clash:
                    raise ConflictError(
                        f"This transaction ID is already recorded on receipt {clash[0]}.",
                        code="duplicate_reference",
                        details={"reference_no": [f"Already recorded on receipt {clash[0]}."]},
                    )
            if not data["confirm_duplicate"]:
                zone = _zone(conn, institution)
                with conn.cursor(row_factory=dict_row) as cur:
                    cur.execute(
                        """
                        select p.receipt_no, p.amount, p.method, p.paid_at, p.reference_no
                        from public.fee_payments p
                        where p.student_fee_id = %(fee)s and p.status = 'completed'
                          and p.verification_status <> 'bounced'
                          and (
                            (p.amount = %(amount)s and p.method = %(method)s
                             and p.paid_at >= %(start)s and p.paid_at < %(end)s)
                            or (%(ref)s::text is not null and p.method in ('cheque', 'dd')
                                and lower(p.reference_no) = lower(%(ref)s))
                          )
                        order by p.paid_at desc limit 1
                        """,
                        {
                            "fee": fee_id,
                            "amount": amount,
                            "method": method,
                            "start": _day_start(paid_on, zone),
                            "end": _day_start(paid_on + timedelta(days=1), zone),
                            "ref": reference if method in calc.CLEARANCE_METHODS else None,
                        },
                    )
                    similar = cur.fetchone()
                if similar:
                    raise ConflictError(
                        f"A similar payment is already recorded on receipt {similar['receipt_no']}"
                        f" ({calc.rupees(similar['amount'])}, "
                        f"{calc.METHOD_LABELS[similar['method']]}). Record this one only if it "
                        "is a separate payment.",
                        code="possible_duplicate",
                        details={"existing": serialise(similar)},
                    )
            receipt_no = _next_receipt(conn, institution, paid_on)
            pending = method in calc.CLEARANCE_METHODS
            zone = _zone(conn, institution)
            paid_at = (
                datetime.now(zone)
                if paid_on == today
                else datetime.combine(paid_on, time(12, 0), tzinfo=zone)
            )
            try:
                with conn.transaction():
                    row = conn.execute(
                        """
                        insert into public.fee_payments
                            (institution_id, student_fee_id, amount, paid_at, method,
                             reference_no, receipt_no, recorded_by, verification_status,
                             verified_by, verified_at, source, idempotency_key, payer_name,
                             remarks)
                        values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'manual', %s, %s,
                                %s)
                        returning id::text
                        """,
                        (
                            institution,
                            fee_id,
                            amount,
                            paid_at,
                            method,
                            reference,
                            receipt_no,
                            user.profile_id,
                            "pending_clearance" if pending else "verified",
                            None if pending else user.profile_id,
                            None if pending else datetime.now(zone),
                            data["idempotency_key"],
                            data["payer_name"],
                            data["remarks"],
                        ),
                    ).fetchone()
            except psycopg.errors.UniqueViolation as exc:
                constraint = getattr(exc.diag, "constraint_name", "") or ""
                if constraint == "fee_payments_reference_key":
                    raise ConflictError(
                        "This transaction ID is already recorded.",
                        code="duplicate_reference",
                        details={"reference_no": ["Already recorded."]},
                    ) from None
                raise ConflictError(  # pragma: no cover - idempotency race
                    "This payment was just recorded by another request.", code="duplicate"
                ) from None
            except psycopg.errors.CheckViolation:  # pragma: no cover - guarded above
                raise ValidationError(
                    "The payment is more than the amount payable.", code="exceeds_balance"
                ) from None
            assert row is not None
            payment_id = row[0]
            updated = student_fee_service.load_fee(conn, institution, fee_id)
            balance = calc.FeeAmounts.of(updated).balance
            audit_service.record(
                conn,
                "fee.payment_recorded",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="fee_payment",
                entity_id=payment_id,
                metadata={
                    "student_fee_id": fee_id,
                    "student_id": fee["student_id"],
                    "receipt_no": receipt_no,
                    "amount": str(amount),
                    "method": method,
                    "reference_no": reference,
                    "paid_on": paid_on.isoformat(),
                    "pending_clearance": pending,
                    "balance_after": str(balance),
                    "duplicate_confirmed": data["confirm_duplicate"],
                },
            )
            fee_notify.notify(
                conn,
                settings,
                institution_id=institution,
                student_fee_id=fee_id,
                kind="payment_confirmation",
                dedupe_key=f"fee_payment:{payment_id}",
                condition={
                    "amount": amount,
                    "method": method,
                    "receipt_no": receipt_no,
                    "pending_clearance": pending,
                    "paid_on": paid_on,
                },
                payment_id=payment_id,
                actor_profile_id=user.profile_id,
            )
        return _result(conn, institution, payment_id), True


def _result(
    conn: psycopg.Connection, institution: str, payment_id: str, *, replayed: bool = False
) -> dict[str, Any]:
    payment = _load_payment(conn, institution, payment_id)
    return {
        "payment": serialise(payment),
        "fee": student_fee_service.fee_detail(conn, institution, payment["student_fee_id"]),
        "replayed": replayed,
    }


def _reason(body: dict[str, Any], errors: Errors) -> str | None:
    reason = string_field(body, "reason", errors, max_length=500)
    if reason is not None and len(reason) < 2:
        errors.add("reason", "Enter a reason.")
    return reason


def clear_payment(user: CurrentUser, payment_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, CLEAR_FIELDS, errors)
    cleared_on = date_field(body, "cleared_on", errors, required=False)
    errors.raise_if_any()
    return _decide(user, payment_id, "verified", None, cleared_on)


def bounce_payment(user: CurrentUser, payment_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, REASON_FIELDS, errors)
    reason = _reason(body, errors)
    errors.raise_if_any()
    return _decide(user, payment_id, "bounced", reason, None)


def _decide(
    user: CurrentUser,
    payment_id: str,
    outcome: str,
    reason: str | None,
    cleared_on: str | None,
) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        settings = load_settings(conn, institution)
        zone = _zone(conn, institution)
        with conn.transaction():
            payment = _load_payment(conn, institution, payment_id, lock=True)
            if (
                payment["verification_status"] != "pending_clearance"
                or payment["status"] != "completed"
            ):
                raise ConflictError(
                    "Only a cheque or demand draft awaiting clearance can be cleared or bounced.",
                    code="not_pending_clearance",
                )
            today = calc.institution_today(conn, institution)
            day = date.fromisoformat(cleared_on) if cleared_on else today
            if day > today:
                raise ValidationError(details={"cleared_on": ["The date cannot be in the future."]})
            paid_day = payment["paid_at"].astimezone(zone).date()
            if day < paid_day:
                raise ValidationError(
                    details={"cleared_on": ["The bank cannot clear it before it was received."]}
                )
            decided_at = (
                datetime.now(zone) if day == today else datetime.combine(day, time(12, 0), zone)
            )
            conn.execute(
                """
                update public.fee_payments
                set verification_status = %s, verified_by = %s, verified_at = %s,
                    bounce_reason = %s
                where id = %s
                """,
                (outcome, user.profile_id, decided_at, reason, payment_id),
            )
            fee = student_fee_service.load_fee(conn, institution, payment["student_fee_id"])
            balance = calc.FeeAmounts.of(fee).balance
            action = "fee.payment_cleared" if outcome == "verified" else "fee.payment_bounced"
            audit_service.record(
                conn,
                action,
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="fee_payment",
                entity_id=payment_id,
                metadata={
                    "student_fee_id": payment["student_fee_id"],
                    "student_id": payment["student_id"],
                    "receipt_no": payment["receipt_no"],
                    "amount": str(payment["amount"]),
                    "reason": reason,
                    "date": day.isoformat(),
                    "balance_after": str(balance),
                },
            )
            method = calc.METHOD_LABELS[payment["method"]].lower()
            text = (
                f"the {method} of {calc.rupees(payment['amount'])} (receipt "
                f"{payment['receipt_no']}) has been cleared by the bank"
                if outcome == "verified"
                else f"the {method} of {calc.rupees(payment['amount'])} (receipt "
                f"{payment['receipt_no']}) was returned unpaid by the bank"
            )
            fee_notify.notify(
                conn,
                settings,
                institution_id=institution,
                student_fee_id=payment["student_fee_id"],
                kind="balance_update",
                dedupe_key=f"fee_balance:{'cleared' if outcome == 'verified' else 'bounced'}:"
                f"{payment_id}",
                condition={"reason": text, "amount": payment["amount"]},
                payment_id=payment_id,
                actor_profile_id=user.profile_id,
            )
        return _result(conn, institution, payment_id)


def reverse_payment(user: CurrentUser, payment_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, REASON_FIELDS, errors)
    reason = _reason(body, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        settings = load_settings(conn, institution)
        with conn.transaction():
            payment = _load_payment(conn, institution, payment_id, lock=True)
            if payment["status"] == "reversed":
                raise ConflictError("This payment is already reversed.", code="already_reversed")
            if payment["verification_status"] == "bounced":
                raise ConflictError(
                    "A bounced cheque is not counted, so there is nothing to reverse.",
                    code="payment_bounced",
                )
            conn.execute(
                """
                update public.fee_payments
                set status = 'reversed', reversed_at = now(), reversed_by = %s,
                    reversal_reason = %s
                where id = %s
                """,
                (user.profile_id, reason, payment_id),
            )
            fee = student_fee_service.load_fee(conn, institution, payment["student_fee_id"])
            balance = calc.FeeAmounts.of(fee).balance
            audit_service.record(
                conn,
                "fee.payment_reversed",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="fee_payment",
                entity_id=payment_id,
                metadata={
                    "student_fee_id": payment["student_fee_id"],
                    "student_id": payment["student_id"],
                    "receipt_no": payment["receipt_no"],
                    "amount": str(payment["amount"]),
                    "reason": reason,
                    "balance_after": str(balance),
                },
            )
            fee_notify.notify(
                conn,
                settings,
                institution_id=institution,
                student_fee_id=payment["student_fee_id"],
                kind="balance_update",
                dedupe_key=f"fee_balance:reversed:{payment_id}",
                condition={
                    "reason": f"the payment of {calc.rupees(payment['amount'])} on receipt "
                    f"{payment['receipt_no']} was cancelled by the college office",
                    "amount": payment["amount"],
                },
                payment_id=payment_id,
                actor_profile_id=user.profile_id,
            )
        return _result(conn, institution, payment_id)


# ------------------------------------------------------------------ history


PAYMENT_STATES = ("verified", "pending_clearance", "bounced", "reversed")


def list_payments(
    user: CurrentUser,
    *,
    date_from: str | None,
    date_to: str | None,
    method: str | None,
    state: str | None,
    q: str | None,
    student_id: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        zone = _zone(conn, institution)
        where = ["p.institution_id = %(i)s"]
        params: dict[str, Any] = {"i": institution}
        # Day boundaries are worked out here: the database may lack time-zone files.
        if date_from:
            where.append("p.paid_at >= %(from)s")
            params["from"] = _day_start(date.fromisoformat(date_from), zone)
        if date_to:
            where.append("p.paid_at < %(to)s")
            params["to"] = _day_start(date.fromisoformat(date_to) + timedelta(days=1), zone)
        if method:
            where.append("p.method = %(method)s")
            params["method"] = method
        if state == "reversed":
            where.append("p.status = 'reversed'")
        elif state:
            where.append("p.status = 'completed' and p.verification_status = %(state)s")
            params["state"] = state
        if student_id:
            where.append("sf.student_id = %(student)s")
            params["student"] = student_id
        if q:
            where.append(
                "(s.full_name ilike %(q)s or s.enrollment_no ilike %(q)s"
                " or p.receipt_no ilike %(q)s or p.reference_no ilike %(q)s)"
            )
            params["q"] = like(q)
        clause = sql.SQL(" and ".join(where))
        cur.execute(
            sql.SQL(
                "select {cols}, count(*) over () as _total {src} where {w}"
                " order by p.paid_at desc, p.created_at desc limit %(limit)s offset %(offset)s"
            ).format(cols=sql.SQL(_PAYMENT_COLUMNS), src=sql.SQL(_PAYMENT_FROM), w=clause),
            {**params, "limit": page_size, "offset": (page - 1) * page_size},
        )
        rows = cur.fetchall()
        cur.execute(
            sql.SQL(
                "select count(*) as count,"
                " coalesce(sum(p.amount) filter (where p.status = 'completed'"
                "   and p.verification_status = 'verified'), 0) as collected,"
                " coalesce(sum(p.amount) filter (where p.status = 'completed'"
                "   and p.verification_status = 'pending_clearance'), 0) as pending_clearance,"
                " count(*) filter (where p.status = 'reversed') as reversed_count,"
                " count(*) filter (where p.verification_status = 'bounced') as bounced_count"
                " {src} where {w}"
            ).format(src=sql.SQL(_PAYMENT_FROM), w=clause),
            params,
        )
        summary = cur.fetchone() or {}
    meta: dict[str, Any] = page_meta(page, page_size, rows)
    meta["summary"] = serialise(summary)
    return serialise(rows), meta


# ------------------------------------------------------------------ receipts


def receipt(user: CurrentUser, payment_id: str) -> dict[str, Any]:
    """Receipt data for staff, the student's guardians, and the student (when the
    college shows students full fee details)."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select p.institution_id::text, sf.student_id::text from public.fee_payments p"
            " join public.student_fees sf on sf.id = p.student_fee_id"
            " where p.id = %s and sf.deleted_at is null",
            (payment_id,),
        )
        found = cur.fetchone()
        if found is None:
            raise NotFoundError("Receipt not found.")
        institution, student_id = found["institution_id"], found["student_id"]
        try:
            student_fee_service.ensure_reader(conn, user, student_id)
        except NotFoundError:
            raise NotFoundError("Receipt not found.") from None
        if student_fee_service.student_visibility(conn, user, institution) != "full":
            raise ForbiddenError(
                "Your college shares fee receipts with parents only.", code="fees_hidden"
            )
        zone = _zone(conn, institution)
        cur.execute(
            """
            select p.id::text as id, p.receipt_no, p.amount, p.paid_at, p.method,
                   p.reference_no, p.status, p.verification_status, p.verified_at,
                   p.bounce_reason, p.reversed_at, p.reversal_reason, p.source, p.payer_name,
                   rb.full_name as received_by,
                   sf.id::text as student_fee_id, sf.name as fee_name, sf.category,
                   sf.semester_number, sf.due_date, ay.label as academic_year,
                   s.id::text as student_id, s.full_name as student_name, s.enrollment_no,
                   c.code as course_code, c.name as course_name,
                   i.name as college_name, i.code as college_code, i.address as college_address,
                   i.city as college_city, i.state as college_state, i.phone as college_phone,
                   i.email as college_email
            from public.fee_payments p
            join public.student_fees sf on sf.id = p.student_fee_id
            join public.academic_years ay on ay.id = sf.academic_year_id
            join public.students s on s.id = sf.student_id
            join public.courses c on c.id = s.course_id
            join public.institutions i on i.id = p.institution_id
            left join public.profiles rb on rb.id = p.recorded_by
            where p.id = %s
            """,
            (payment_id,),
        )
        row = cur.fetchone()
        assert row is not None
        fee = student_fee_service.load_fee(conn, institution, row["student_fee_id"])
        amounts = calc.FeeAmounts.of(fee)
        today = calc.institution_today(conn, institution)
    if row["status"] == "reversed":
        state, note = "cancelled", f"Cancelled: {row['reversal_reason']}"
    elif row["verification_status"] == "bounced":
        state, note = "bounced", f"Cheque/DD returned unpaid: {row['bounce_reason']}"
    elif row["verification_status"] == "pending_clearance":
        state, note = "pending_clearance", "Subject to realisation of the cheque/DD."
    else:
        state, note = "valid", None
    row["paid_on"] = row["paid_at"].astimezone(zone).date()
    row["amount_in_words"] = calc.amount_in_words(row["amount"])
    row["method_label"] = calc.METHOD_LABELS.get(row["method"], row["method"])
    row["state"] = state
    row["note"] = note
    row["fee_total_assigned"] = amounts.total_assigned
    row["fee_paid"] = amounts.amount_paid
    row["fee_balance"] = amounts.balance
    row["as_of"] = today
    row["recorded_at_office"] = row["source"] == "manual"
    if user.role in PORTAL_ROLES:
        # Families get receipts for confirmed payments only (spec S-38); the office
        # can still print a provisional one for an uncleared cheque.
        if state != "valid":
            raise NotFoundError("A receipt is available once the payment is confirmed.")
        row.pop("received_by", None)
    return serialise(row)


def receipt_pdf(data: dict[str, Any]) -> bytes:
    from utils.pdf import receipt_pdf as render

    address = ", ".join(
        str(x)
        for x in (data.get("college_address"), data.get("college_city"), data.get("college_state"))
        if x
    )
    contact = " | ".join(
        str(x) for x in (data.get("college_phone"), data.get("college_email")) if x
    )
    paid_on = date.fromisoformat(data["paid_on"]).strftime("%d %b %Y")
    reference = data.get("reference_no")
    lines: list[tuple[str, str]] = [
        ("Receipt no.", data["receipt_no"]),
        ("Date", paid_on),
        ("Student", data["student_name"]),
        ("Enrollment no.", data["enrollment_no"]),
        ("Course", f"{data['course_code']} - {data['course_name']}"),
        (
            "Academic year",
            data["academic_year"]
            + (f", semester {data['semester_number']}" if data.get("semester_number") else ""),
        ),
        ("Towards", data["fee_name"]),
        ("Payment method", data["method_label"] + (f" ({reference})" if reference else "")),
    ]
    if data.get("payer_name"):
        lines.append(("Paid by", data["payer_name"]))
    if data.get("received_by"):
        lines.append(("Received by", data["received_by"]))
    as_of = date.fromisoformat(data["as_of"]).strftime("%d %b %Y")
    summary = [
        ("Total fee", calc.rupees(data["fee_total_assigned"])),
        ("Paid so far", calc.rupees(data["fee_paid"])),
        (f"Outstanding as on {as_of}", calc.rupees(data["fee_balance"])),
    ]
    stamp = {
        "cancelled": "CANCELLED",
        "bounced": "CHEQUE RETURNED",
        "pending_clearance": "SUBJECT TO REALISATION",
    }.get(data["state"])
    return render(
        college=data["college_name"],
        address=address,
        contact=contact,
        title="Fee receipt",
        lines=lines,
        amount=calc.rupees(data["amount"]),
        amount_words=data["amount_in_words"],
        summary=summary,
        note=data.get("note"),
        stamp=stamp,
        footer="Computer-generated receipt recorded at the college office. "
        "It is not an online payment confirmation.",
    )
