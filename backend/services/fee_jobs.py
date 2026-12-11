"""The daily fee run: late fees and reminders (Phase 5, ADR-022 and ADR-025).

For each open fee (unpaid or partly paid, with something payable now):

1. Late fee - when the fee's late-fee rule is on and the fee is more than the grace
   period overdue, one flat late fee is added as an approved adjustment with the
   dedupe key late_fee:{fee}. It is never added twice, and once reversed by an
   administrator it is not added again.
2. Reminders (when the college has fee reminders on):
     upcoming   once, when the due date is within fee_reminder_days
     due_today  on the due date
     overdue    on the first day overdue, then every fee_overdue_reminder_days
   Each reminder has a unique key (fee_notify), so running the job several times a
   day, or on two servers at once, sends nothing twice. A fee whose remaining
   balance is covered by a cheque awaiting clearance is not chased.

Run it from the scheduler with `python -m tasks.fee_daily` (all colleges), or from the
fees screen (POST /admin/fees/run-daily, the administrator's college only). The
scheduler itself is decision A-24.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import psycopg
from psycopg.rows import dict_row

from services import audit_service, fee_notify
from services import fee_calc as calc
from services.institution_service import load_settings


def run_daily(
    conn: psycopg.Connection,
    institution_id: str,
    *,
    today: date | None = None,
    actor_profile_id: str | None = None,
    actor_role: str | None = None,
) -> dict[str, Any]:
    """Apply late fees and queue reminders for one college. Safe to repeat."""
    settings = load_settings(conn, institution_id)
    today = today or calc.institution_today(conn, institution_id)
    result: dict[str, Any] = {
        "date": today.isoformat(),
        "late_fees_applied": 0,
        "reminders": {"upcoming": 0, "due_today": 0, "overdue": 0},
        "notifications": 0,
        "reminders_enabled": bool(settings["fee_reminders_enabled"]),
    }
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select sf.id::text as id, sf.student_id::text as student_id, sf.name,
                   sf.amount_due, sf.late_fee_total, sf.concession, sf.waived_amount,
                   sf.amount_paid, sf.pending_clearance, sf.due_date, sf.status,
                   sf.late_fee_amount, sf.late_fee_grace_days
            from public.student_fees sf
            join public.students s on s.id = sf.student_id
            where sf.institution_id = %s and sf.deleted_at is null
              and s.deleted_at is null and s.status = 'active'
              and sf.status in ('unpaid', 'partial') and sf.due_date is not null
            order by sf.due_date, sf.id
            """,
            (institution_id,),
        )
        fees = cur.fetchall()

    for fee in fees:
        with conn.transaction():
            if calc.late_fee_due(fee, today) and _apply_late_fee(
                conn, settings, institution_id, fee, today, actor_profile_id, actor_role
            ):
                result["late_fees_applied"] += 1
                # Re-read the totals the trigger just changed.
                fee = _reload(conn, fee["id"])
            if not settings["fee_reminders_enabled"]:
                continue
            amounts = calc.FeeAmounts.of(fee)
            if amounts.payable_now <= 0:
                continue
            due: date = fee["due_date"]
            kind, key = _reminder(fee["id"], due, today, settings)
            if kind is None:
                continue
            event = fee_notify.notify(
                conn,
                settings,
                institution_id=institution_id,
                student_fee_id=fee["id"],
                kind=kind,
                dedupe_key=key,
                condition={
                    "days_to_due": (due - today).days,
                    "days_overdue": calc.days_overdue(due, today),
                    "run_date": today,
                },
                actor_profile_id=actor_profile_id,
            )
            if event:
                result["reminders"][kind] += 1
                result["notifications"] += event["notifications"]
    with conn.transaction():
        audit_service.record(
            conn,
            "fee.daily_run",
            actor_profile_id=actor_profile_id,
            actor_role=actor_role,
            institution_id=institution_id,
            entity_type="institution",
            entity_id=institution_id,
            metadata=result,
        )
    return result


def _reminder(
    fee_id: str, due: date, today: date, settings: dict[str, Any]
) -> tuple[str | None, str]:
    days_to_due = (due - today).days
    if days_to_due == 0:
        return "due_today", f"fee_due_today:{fee_id}:{due.isoformat()}"
    if 0 < days_to_due <= int(settings["fee_reminder_days"]):
        return "upcoming", f"fee_upcoming:{fee_id}:{due.isoformat()}"
    if days_to_due < 0:
        period = (-days_to_due - 1) // int(settings["fee_overdue_reminder_days"])
        return "overdue", f"fee_overdue:{fee_id}:{due.isoformat()}:{period}"
    return None, ""


def _reload(conn: psycopg.Connection, fee_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, student_id::text as student_id, name, amount_due,
                   late_fee_total, concession, waived_amount, amount_paid, pending_clearance,
                   due_date, status, late_fee_amount, late_fee_grace_days
            from public.student_fees where id = %s
            """,
            (fee_id,),
        )
        row = cur.fetchone()
    assert row is not None
    return row


def _apply_late_fee(
    conn: psycopg.Connection,
    settings: dict[str, Any],
    institution_id: str,
    fee: dict[str, Any],
    today: date,
    actor_profile_id: str | None,
    actor_role: str | None,
) -> bool:
    # Lock the fee so a payment recorded at the same moment is not lost.
    conn.execute("select 1 from public.student_fees where id = %s for update", (fee["id"],))
    fee = _reload(conn, fee["id"])
    if not calc.late_fee_due(fee, today):
        return False
    grace_end = fee["due_date"] + timedelta(days=int(fee["late_fee_grace_days"] or 0))
    amount = calc.money(fee["late_fee_amount"])
    row = conn.execute(
        """
        insert into public.fee_adjustments
            (institution_id, student_fee_id, kind, amount, reason, source, dedupe_key)
        values (%s, %s, 'late_fee', %s, %s, 'late_fee_rule', %s)
        on conflict (dedupe_key) do nothing
        returning id::text
        """,
        (
            institution_id,
            fee["id"],
            amount,
            f"Late fee: not paid by {grace_end.strftime('%d %b %Y')}",
            f"late_fee:{fee['id']}",
        ),
    ).fetchone()
    if row is None:
        return False
    audit_service.record(
        conn,
        "fee.late_fee_applied",
        actor_profile_id=actor_profile_id,
        actor_role=actor_role,
        institution_id=institution_id,
        entity_type="fee_adjustment",
        entity_id=row[0],
        metadata={
            "student_fee_id": fee["id"],
            "student_id": fee["student_id"],
            "amount": str(amount),
            "due_date": fee["due_date"].isoformat(),
            "grace_days": fee["late_fee_grace_days"],
            "run_date": today.isoformat(),
        },
    )
    fee_notify.notify(
        conn,
        settings,
        institution_id=institution_id,
        student_fee_id=fee["id"],
        kind="balance_update",
        dedupe_key=f"fee_balance:late_fee:{row[0]}",
        condition={
            "reason": f"a late fee of {calc.rupees(amount)} was added because the fee was "
            f"not paid by {grace_end.strftime('%d %b %Y')}",
            "amount": amount,
        },
        adjustment_id=row[0],
        actor_profile_id=actor_profile_id,
    )
    return True


def run_all(conn: psycopg.Connection, today: date | None = None) -> list[dict[str, Any]]:
    """Every active college (scheduler entry point). Each college commits on its own,
    so one college's failure does not undo another's run."""
    rows = conn.execute(
        "select id::text, code from public.institutions where status = 'active'"
        " and deleted_at is null order by code"
    ).fetchall()
    conn.commit()
    results = []
    for institution_id, code in rows:
        results.append({"institution": code, **run_daily(conn, institution_id, today=today)})
        conn.commit()
    return results
