"""Fee notifications to guardians (Phase 5, ADR-025).

Every message starts as a row in fee_notification_events with a unique dedupe key,
so the same reminder or confirmation can never be produced twice, however often the
daily job runs or a request is retried:

    upcoming              fee_upcoming:{fee}:{due date}
    due_today             fee_due_today:{fee}:{due date}
    overdue               fee_overdue:{fee}:{due date}:{period}   (one per reminder period)
    payment_confirmation  fee_payment:{payment}
    balance_update        fee_balance:{cause}:{id}                (adjustment, clearance, ...)

Each event creates one personalised, pending notification per guardian who receives
notifications (student_parents.receives_notifications), keyed {event key}:{parent}.
Delivery by email / WhatsApp / push is the notification phase's job (register A-61);
here the message is created and queued. Nothing is created when the college has
switched fee reminders off.

Messages describe office-recorded payments as received at the college; they never
claim an online payment succeeded.
"""

from __future__ import annotations

from datetime import date
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from services import fee_calc as calc
from services.admin_common import serialise

KINDS = ("upcoming", "due_today", "overdue", "payment_confirmation", "balance_update")


def _context(conn: psycopg.Connection, student_fee_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select sf.id::text as fee_id, sf.student_id::text as student_id, sf.name as fee_name,
                   sf.due_date, sf.amount_due, sf.late_fee_total, sf.concession,
                   sf.waived_amount, sf.amount_paid, sf.pending_clearance, sf.status,
                   s.full_name as student_name, i.name as college_name
            from public.student_fees sf
            join public.students s on s.id = sf.student_id
            join public.institutions i on i.id = sf.institution_id
            where sf.id = %s
            """,
            (student_fee_id,),
        )
        context = cur.fetchone() or {}
        cur.execute(
            """
            select pa.id::text as parent_id, pa.full_name, pa.profile_id::text as profile_id
            from public.student_parents sp
            join public.parents pa on pa.id = sp.parent_id and pa.deleted_at is null
            where sp.student_id = %s and sp.receives_notifications
            order by sp.is_primary desc, pa.full_name
            """,
            (context.get("student_id"),),
        )
        context["guardians"] = cur.fetchall()
    return context


def _message(
    kind: str, guardian: str, ctx: dict[str, Any], cond: dict[str, Any]
) -> tuple[str, str]:
    student, fee, college = ctx["student_name"], ctx["fee_name"], ctx["college_name"]
    balance = calc.rupees(cond.get("balance", 0))
    due = ctx.get("due_date")
    due_text = due.strftime("%d %b %Y") if isinstance(due, date) else "the due date"
    sign_off = f" - {college}"
    if kind == "upcoming":
        return (
            f"Fee due on {due_text}: {fee}",
            f"Dear {guardian}, {student}'s {fee} is due on {due_text}. Amount outstanding: "
            f"{balance}. Please pay at the college office before the due date.{sign_off}",
        )
    if kind == "due_today":
        return (
            f"Fee due today: {fee}",
            f"Dear {guardian}, {student}'s {fee} is due today ({due_text}). Amount "
            f"outstanding: {balance}.{sign_off}",
        )
    if kind == "overdue":
        days = cond.get("days_overdue", 0)
        late = cond.get("late_fee_total") or 0
        late_text = f" This includes a late fee of {calc.rupees(late)}." if late else ""
        return (
            f"Fee overdue: {fee}",
            f"Dear {guardian}, {student}'s {fee} was due on {due_text} and is {days} "
            f"day{'s' if days != 1 else ''} overdue. Amount outstanding: {balance}.{late_text} "
            f"Please pay at the college office as soon as possible.{sign_off}",
        )
    if kind == "payment_confirmation":
        amount = calc.rupees(cond.get("amount", 0))
        method = calc.METHOD_LABELS.get(str(cond.get("method")), "payment")
        receipt = cond.get("receipt_no")
        if cond.get("pending_clearance"):
            return (
                f"{method} received: {amount}",
                f"Dear {guardian}, the college office has received a {method.lower()} of "
                f"{amount} towards {student}'s {fee} (receipt {receipt}). It will be credited "
                f"once the bank clears it. Amount outstanding until then: {balance}.{sign_off}",
            )
        return (
            f"Payment received: {amount}",
            f"Dear {guardian}, the college office has recorded a payment of {amount} "
            f"({method}) towards {student}'s {fee} (receipt {receipt}). "
            + (
                "The fee is now fully paid."
                if calc.money(cond.get("balance")) <= 0
                else f"Amount still outstanding: {balance}."
            )
            + sign_off,
        )
    reason = str(cond.get("reason") or "The fee account was updated")
    return (
        f"Fee balance updated: {fee}",
        f"Dear {guardian}, {student}'s {fee}: {reason}. Amount outstanding now: "
        f"{balance}.{sign_off}",
    )


def notify(
    conn: psycopg.Connection,
    settings: dict[str, Any],
    *,
    institution_id: str,
    student_fee_id: str,
    kind: str,
    dedupe_key: str,
    condition: dict[str, Any] | None = None,
    payment_id: str | None = None,
    adjustment_id: str | None = None,
    actor_profile_id: str | None = None,
) -> dict[str, Any] | None:
    """Record the event and queue one notification per guardian. Returns the event,
    or None when it already happened (duplicate) or fee reminders are switched off."""
    if kind not in KINDS:  # pragma: no cover - programming error
        raise ValueError(kind)
    if not settings.get("fee_reminders_enabled", True):
        return None
    ctx = _context(conn, student_fee_id)
    if not ctx.get("fee_id"):  # pragma: no cover - caller passes a real fee
        return None
    amounts = calc.FeeAmounts.of(ctx)
    cond = {
        "balance": amounts.balance,
        "total_assigned": amounts.total_assigned,
        "paid": amounts.amount_paid,
        "pending_clearance": amounts.pending_clearance,
        "late_fee_total": amounts.late_fee_total,
        "due_date": ctx.get("due_date"),
        **(condition or {}),
    }
    cond = serialise(cond)
    with conn.cursor() as cur:
        cur.execute(
            """
            insert into public.fee_notification_events
                (institution_id, student_id, student_fee_id, payment_id, adjustment_id, kind,
                 condition, notification_count, dedupe_key, created_by)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            on conflict (dedupe_key) do nothing
            returning id::text
            """,
            (
                institution_id,
                ctx["student_id"],
                student_fee_id,
                payment_id,
                adjustment_id,
                kind,
                Jsonb(cond),
                # One notification per guardian; their keys derive from this unique key.
                len(ctx["guardians"]),
                dedupe_key,
                actor_profile_id,
            ),
        )
        row = cur.fetchone()
        if row is None:
            return None
        event_id = row[0]
        created = 0
        for guardian in ctx["guardians"]:
            title, body = _message(kind, guardian["full_name"], ctx, cond)
            data = {
                "event_id": event_id,
                "kind": kind,
                "student_id": ctx["student_id"],
                "student_name": ctx["student_name"],
                "guardian_name": guardian["full_name"],
                "student_fee_id": student_fee_id,
                "fee_name": ctx["fee_name"],
                "payment_id": payment_id,
                **{k: cond.get(k) for k in ("balance", "due_date", "amount", "receipt_no")},
            }
            cur.execute(
                """
                insert into public.notifications
                    (institution_id, template_code, category, priority, title, body, data,
                     source_type, source_id, dedupe_key, status, created_by)
                values (%s, %s, 'fee', %s, %s, %s, %s, 'fee_notification_event', %s, %s,
                        'pending', %s)
                on conflict (dedupe_key) do nothing
                returning id
                """,
                (
                    institution_id,
                    f"fee_{kind}",
                    "important" if kind == "overdue" else "normal",
                    title,
                    body,
                    Jsonb(data),
                    event_id,
                    f"{dedupe_key}:{guardian['parent_id']}",
                    actor_profile_id,
                ),
            )
            notification = cur.fetchone()
            if notification is None:  # pragma: no cover - event key is already unique
                continue
            cur.execute(
                """
                insert into public.notification_recipients
                    (institution_id, notification_id, profile_id, parent_id, student_id)
                values (%s, %s, %s, %s, %s)
                """,
                (
                    institution_id,
                    notification[0],
                    guardian["profile_id"],
                    guardian["parent_id"],
                    ctx["student_id"],
                ),
            )
            created += 1
    return {"id": event_id, "kind": kind, "notifications": created}
