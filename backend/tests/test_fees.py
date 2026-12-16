"""Phase 5: fee structures, assignment, payments, adjustments, reminders, reports, access.

Seed: college A (code in inst_a) has semester 3 of the course with divisions CO3-A
(student1, student2) and CO3-B (student3). Guardians: student1 -> parent1 + parent2
(both with logins), student2 -> parent3 (no login), student3 -> parent1.
teacher1 teaches CO3-A; teacher2 CO3-B. admin.b / student.b / parent.b are college B.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
import pytest

from services import fee_calc as calc
from services.fee_jobs import run_daily
from tests.support.api import ApiHarness
from utils.validation import Errors

pytestmark = pytest.mark.database

TODAY = datetime.now(ZoneInfo("Asia/Kolkata")).date()


def data(response: Any) -> Any:
    body = response.get_json()
    assert body["success"], body
    return body["data"]


def error(response: Any) -> dict[str, Any]:
    return response.get_json()["error"]


def sql(api: ApiHarness, query: str, params: Any = None) -> list[tuple[Any, ...]]:
    with psycopg.connect(api.db.url) as conn:
        cursor = conn.execute(query, params)
        return cursor.fetchall() if cursor.description else []


def structure(api: ApiHarness, expect: int = 201, **overrides: Any) -> Any:
    body: dict[str, Any] = {
        "academic_year_id": api.id("a.year"),
        "course_id": api.id("a.course"),
        "semester_number": 3,
        "name": "Semester 3 tuition fee",
        "category": "tuition",
        "amount": "15000",
        "due_date": (TODAY + timedelta(days=5)).isoformat(),
        **overrides,
    }
    response = api.post("/admin/fees/structures", "admin.a", body)
    assert response.status_code == expect, response.get_json()
    return response.get_json()["data"] if expect < 300 else error(response)


def assign(api: ApiHarness, structure_id: str, **body: Any) -> Any:
    return data(api.post(f"/admin/fees/structures/{structure_id}/assign", "admin.a", body))


def fee_id(api: ApiHarness, structure_id: str, student: str) -> str:
    rows = data(
        api.get(
            f"/admin/fees/student-fees?structure_id={structure_id}"
            f"&student_id={api.id(student + '.student')}",
            "admin.a",
        )
    )
    assert len(rows) == 1
    return rows[0]["id"]


def assigned_fee(api: ApiHarness, student: str = "student1", **overrides: Any) -> str:
    created = structure(api, **overrides)
    assign(api, created["id"])
    return fee_id(api, created["id"], student)


def pay(
    api: ApiHarness,
    fid: str,
    amount: Any,
    *,
    method: str = "cash",
    reference: str | None = None,
    key: str | None = None,
    confirm: bool = False,
    paid_on: date | None = None,
    expect: int = 201,
    who: str = "admin.a",
) -> Any:
    body: dict[str, Any] = {"amount": str(amount), "method": method}
    if reference:
        body["reference_no"] = reference
    if key:
        body["idempotency_key"] = key
    if confirm:
        body["confirm_duplicate"] = True
    if paid_on:
        body["paid_on"] = paid_on.isoformat()
    response = api.post(f"/admin/fees/student-fees/{fid}/payments", who, body)
    assert response.status_code == expect, response.get_json()
    return response.get_json()["data"] if expect < 300 else error(response)


def fee(api: ApiHarness, fid: str) -> Any:
    return data(api.get(f"/admin/fees/student-fees/{fid}", "admin.a"))


def settings(api: ApiHarness, **values: Any) -> None:
    response = api.patch("/admin/institution/settings", "admin.a", values)
    assert response.status_code == 200, response.get_json()


def daily(api: ApiHarness, today: date) -> dict[str, Any]:
    with psycopg.connect(api.db.url) as conn:
        result = run_daily(conn, api.id("inst_a"), today=today)
        conn.commit()
    return result


def college_code(api: ApiHarness) -> str:
    return sql(api, "select code from public.institutions where id = %s", (api.id("inst_a"),))[0][0]


# ------------------------------------------------------------- calculation (unit)


def test_balance_and_status_rules() -> None:
    d = Decimal
    amounts = calc.FeeAmounts(
        amount_due=d("15000"), late_fee_total=d("500"), concession=d("2000"),
        waived_amount=d("0"), amount_paid=d("5000"), pending_clearance=d("3000"),
    )  # fmt: skip
    # Pending = total assigned - verified payments - approved adjustments.
    assert amounts.total_assigned == d("15500")
    assert amounts.adjustments == d("2000")
    assert amounts.balance == d("8500")
    assert amounts.payable_now == d("5500")  # the cheque may still clear
    assert amounts.status == "partial"
    assert calc.FeeAmounts(amount_due=d("100")).status == "unpaid"
    assert calc.FeeAmounts(amount_due=d("100"), amount_paid=d("100")).status == "paid"
    assert calc.FeeAmounts(amount_due=d("100"), concession=d("100")).status == "waived"
    assert (
        calc.FeeAmounts(amount_due=d("100"), amount_paid=d("40"), waived_amount=d("60")).status
        == "waived"
    )
    # A cheque awaiting clearance is not money yet.
    assert calc.FeeAmounts(amount_due=d("100"), pending_clearance=d("100")).status == "unpaid"

    due = TODAY - timedelta(days=1)
    assert calc.display_status("partial", d("1"), due, TODAY) == "overdue"
    assert calc.display_status("paid", d("0"), due, TODAY) == "paid"
    assert calc.display_status("unpaid", d("10"), TODAY, TODAY) == "unpaid"  # due today
    assert calc.days_overdue(TODAY - timedelta(days=9), TODAY) == 9


def test_late_fee_grace_boundary() -> None:
    row = {
        "late_fee_amount": Decimal("500"),
        "late_fee_grace_days": 3,
        "due_date": TODAY - timedelta(days=3),
        "status": "unpaid",
        "amount_due": Decimal("1000"),
    }
    assert not calc.late_fee_due(row, TODAY)  # last day of grace
    assert calc.late_fee_due({**row, "due_date": TODAY - timedelta(days=4)}, TODAY)
    assert not calc.late_fee_due(
        {**row, "late_fee_amount": None, "due_date": date(2020, 1, 1)}, TODAY
    )
    assert not calc.late_fee_due(
        {**row, "due_date": date(2020, 1, 1), "status": "paid", "amount_paid": Decimal("1000")},
        TODAY,
    )


def test_money_input_and_presentation() -> None:
    def parse(value: Any) -> tuple[Decimal | None, dict[str, list[str]]]:
        errors = Errors()
        return calc.money_field({"amount": value}, "amount", errors), errors.fields

    assert parse("1,500.50") == (Decimal("1500.50"), {})
    assert parse(0.1)[0] == Decimal("0.10")
    for bad in ("12.345", "-5", "0", "abc", True, "NaN", "10000000"):
        assert parse(bad)[0] is None, bad
    assert calc.fiscal_year(date(2027, 3, 31)) == "2026-27"
    assert calc.fiscal_year(date(2027, 4, 1)) == "2027-28"
    assert calc.receipt_number("EDU-A", "2026-27", 42) == "EDU-A/2026-27/000042"
    assert calc.rupees(Decimal("1234567.5")) == "Rs. 12,34,567.50"
    assert calc.rupees(999) == "Rs. 999.00"
    assert calc.amount_in_words(15000) == "Rupees fifteen thousand only"
    assert (
        calc.amount_in_words(Decimal("1250575.25"))
        == "Rupees twelve lakh fifty thousand five hundred seventy-five and twenty-five paise only"
    )


def test_database_and_calculation_always_agree(api: ApiHarness) -> None:
    """The generated balance and the trigger status match fee_calc for many shapes."""
    fid = assigned_fee(api, amount="1000")
    admin = api.id("admin.a")
    steps = [
        ("payment", Decimal("200"), "upi"),
        ("concession", Decimal("100"), None),
        ("payment", Decimal("300"), "cheque"),  # pending clearance
        ("late_fee", Decimal("50"), None),
        ("scholarship", Decimal("150"), None),
        ("payment", Decimal("100"), "cash"),
        ("waiver", Decimal("100"), None),
    ]
    with psycopg.connect(api.db.url) as conn:
        for index, (kind, amount, method) in enumerate(steps):
            if kind == "payment":
                conn.execute(
                    """insert into public.fee_payments
                           (institution_id, student_fee_id, amount, method, receipt_no,
                            verification_status, reference_no)
                       values (%s, %s, %s, %s, %s, %s, %s)""",
                    (
                        api.id("inst_a"), fid, amount, method, f"T-{index}",
                        "pending_clearance" if method == "cheque" else "verified",
                        f"REF{index}",
                    ),
                )  # fmt: skip
            else:
                conn.execute(
                    """insert into public.fee_adjustments
                           (institution_id, student_fee_id, kind, amount, reason, source,
                            approved_by)
                       values (%s, %s, %s, %s, 'Test', %s, %s)""",
                    (
                        api.id("inst_a"), fid, kind, amount,
                        "late_fee_rule" if kind == "late_fee" else "manual",
                        None if kind == "late_fee" else admin,
                    ),
                )  # fmt: skip
            row = conn.execute(
                """select amount_due, late_fee_total, concession, waived_amount, amount_paid,
                          pending_clearance, balance, status
                   from public.student_fees where id = %s""",
                (fid,),
            ).fetchone()
            assert row is not None
            amounts = calc.FeeAmounts(*row[:6])
            assert row[6] == amounts.balance, (kind, row)
            assert row[7] == amounts.status, (kind, row)
    final = fee(api, fid)
    # 1000 + 50 late - 100 - 150 - 100 waived - (200 + 100) verified = 400; the cheque
    # of 300 is still awaiting clearance.
    assert final["balance"] == 400
    assert final["payable_now"] == 100
    assert final["status"] == "partial"


# ------------------------------------------------------------- structures and assignment


def test_create_and_assign_by_course_semester_and_year(api: ApiHarness) -> None:
    created = structure(api, late_fee_amount="250", late_fee_grace_days=7)
    sid = created["id"]
    assert created["late_fee_amount"] == 250
    assert created["assigned_count"] == 0

    preview = data(api.post(f"/admin/fees/structures/{sid}/assignment-preview", "admin.a", {}))
    assert preview["to_assign"] == 3  # every active student of semester 3
    assert preview["total_amount"] == 45000

    first = assign(api, sid, division_ids=[api.id("a.co3a")])
    assert first["assigned"] == 2
    again = assign(api, sid)  # idempotent: only student3 is new
    assert again == {**again, "assigned": 1, "already_assigned": 2}
    assert assign(api, sid)["assigned"] == 0

    rows = data(api.get(f"/admin/fees/student-fees?structure_id={sid}", "admin.a"))
    assert {r["full_name"] for r in rows} == {
        "Demo Student One",
        "Demo Student Two",
        "Demo Student Three",
    }
    assert all(r["status"] == "unpaid" and r["balance"] == 15000 for r in rows)
    assert all(r["late_fee_amount"] == 250 and r["late_fee_grace_days"] == 7 for r in rows)

    # The amount is fixed once assigned; the due date can be pushed to open fees.
    locked = api.patch(f"/admin/fees/structures/{sid}", "admin.a", {"amount": "16000"})
    assert locked.status_code == 409
    assert error(locked)["code"] == "fee_assigned"
    new_due = (TODAY + timedelta(days=20)).isoformat()
    moved = data(
        api.patch(
            f"/admin/fees/structures/{sid}",
            "admin.a",
            {"due_date": new_due, "apply_to_assigned": True},
        )
    )
    assert moved["applied_to_assigned"] == 3
    assert {r[0].isoformat() for r in sql(
        api, "select due_date from public.student_fees where fee_structure_id = %s", (sid,)
    )} == {new_due}  # fmt: skip
    deleted = api.delete(f"/admin/fees/structures/{sid}", "admin.a")
    assert deleted.status_code == 409

    # Validation: duplicate name, unknown semester, unknown field.
    assert structure(api, expect=409)["code"] == "duplicate"
    assert (
        "semester_number" in structure(api, expect=422, name="Sem 4", semester_number=4)["details"]
    )
    assert "percentage" in structure(api, expect=422, name="X fee", percentage=5)["details"]
    unused = structure(api, name="Library deposit", category="library", amount="500")
    assert api.delete(f"/admin/fees/structures/{unused['id']}", "admin.a").status_code == 200

    actions = [r[0] for r in sql(
        api, "select action from public.audit_logs where action like 'fee.%' order by occurred_at"
    )]  # fmt: skip
    assert actions.count("fee.assigned") == 2  # a run that adds nobody changes nothing
    assert "fee.structure_created" in actions
    assert "fee.structure_updated" in actions


def test_individual_obligation_edit_and_cancel(api: ApiHarness) -> None:
    body = {
        "student_id": api.id("student2.student"),
        "name": "Library fine",
        "category": "library",
        "amount": "250",
        "due_date": (TODAY + timedelta(days=3)).isoformat(),
    }
    created = api.post("/admin/fees/student-fees", "admin.a", body)
    assert created.status_code == 201, created.get_json()
    fine = data(created)
    assert fine["fee_structure_id"] is None
    assert fine["balance"] == 250
    assert fine["can_cancel"] is True
    edited = data(api.patch(f"/admin/fees/student-fees/{fine['id']}", "admin.a", {"amount": "300"}))
    assert edited["balance"] == 300
    cancelled = api.post(
        f"/admin/fees/student-fees/{fine['id']}/cancel", "admin.a", {"reason": "Book returned"}
    )
    assert cancelled.status_code == 200
    assert api.get(f"/admin/fees/student-fees/{fine['id']}", "admin.a").status_code == 404

    second = data(api.post("/admin/fees/student-fees", "admin.a", body))
    pay(api, second["id"], 100)
    in_use = api.post(
        f"/admin/fees/student-fees/{second['id']}/cancel", "admin.a", {"reason": "Mistake"}
    )
    assert in_use.status_code == 409
    assert error(in_use)["code"] == "fee_in_use"
    amount = api.patch(f"/admin/fees/student-fees/{second['id']}", "admin.a", {"amount": "50"})
    assert amount.status_code == 409
    later = (TODAY + timedelta(days=30)).isoformat()
    assert (
        data(api.patch(f"/admin/fees/student-fees/{second['id']}", "admin.a", {"due_date": later}))[
            "due_date"
        ]
        == later
    )
    # A student of another college cannot be charged.
    other = api.post(
        "/admin/fees/student-fees", "admin.a", {**body, "student_id": api.id("student.b.student")}
    )
    assert other.status_code == 422


# ------------------------------------------------------------- payments


def test_partial_and_full_payments_with_receipts(api: ApiHarness) -> None:
    fid = assigned_fee(api)
    first = pay(api, fid, 5000)
    assert first["fee"]["status"] == "partial"
    assert first["fee"]["balance"] == 10000
    payment = first["payment"]
    assert payment["source"] == "manual"
    assert payment["verification_status"] == "verified"
    fy = calc.fiscal_year(TODAY)
    assert payment["receipt_no"] == f"{college_code(api)}/{fy}/000001"

    too_much = pay(api, fid, 10000.01, method="upi", reference="UTR111", expect=422)
    assert too_much["code"] == "exceeds_balance"
    second = pay(api, fid, 10000, method="upi", reference="UTR111")
    assert second["payment"]["receipt_no"].endswith("/000002")
    assert second["fee"]["status"] == "paid"
    assert second["fee"]["balance"] == 0
    assert pay(api, fid, 1, expect=409)["code"] == "nothing_outstanding"

    # Payment details are validated; reference numbers are required for traceable methods.
    missing = pay(api, fid, 1, method="upi", expect=422)
    assert "reference_no" in missing["details"]
    future = api.post(
        f"/admin/fees/student-fees/{fid}/payments",
        "admin.a",
        {"amount": "1", "method": "cash", "paid_on": (TODAY + timedelta(days=1)).isoformat()},
    )
    assert future.status_code == 422

    receipt = data(api.get(f"/fees/payments/{payment['id']}/receipt", "admin.a"))
    assert receipt["state"] == "valid"
    assert receipt["amount_in_words"] == "Rupees five thousand only"
    assert receipt["recorded_at_office"] is True
    assert receipt["fee_balance"] == 0
    pdf = api.get(f"/fees/payments/{payment['id']}/receipt?format=pdf", "admin.a")
    assert pdf.status_code == 200
    assert pdf.mimetype == "application/pdf"
    assert pdf.data.startswith(b"%PDF-1.4")
    assert b"FEE RECEIPT" in pdf.data
    assert "receipt-" in pdf.headers["Content-Disposition"]

    history = data(
        api.get(f"/admin/fees/payments?student_id={api.id('student1.student')}", "admin.a")
    )
    assert [p["amount"] for p in history] == [10000, 5000]


def test_duplicate_payment_records_are_stopped(api: ApiHarness) -> None:
    fid = assigned_fee(api)
    key = str(uuid.uuid4())
    first = pay(api, fid, 2000, key=key)
    # The same submission retried (double click, network retry): no second payment.
    retry = pay(api, fid, 2000, key=key, expect=200)
    assert retry["replayed"] is True
    assert retry["payment"]["id"] == first["payment"]["id"]
    assert pay(api, fid, 3000, key=key, expect=409)["code"] == "idempotency_conflict"

    # Same amount, method and day without confirmation: probably the same money.
    dup = pay(api, fid, 2000, expect=409)
    assert dup["code"] == "possible_duplicate"
    assert dup["details"]["existing"]["receipt_no"] == first["payment"]["receipt_no"]
    pay(api, fid, 2000, confirm=True)  # a genuinely separate payment

    # A UPI transaction ID identifies one payment, in any letter case.
    pay(api, fid, 1000, method="upi", reference="UTR-ABC-1")
    clash = pay(api, fid, 500, method="upi", reference="utr-abc-1", expect=409)
    assert clash["code"] == "duplicate_reference"
    # The same cheque number again on the same fee needs confirmation.
    pay(api, fid, 700, method="cheque", reference="000123")
    assert pay(api, fid, 800, method="cheque", reference="000123", expect=409)["code"] == (
        "possible_duplicate"
    )

    assert fee(api, fid)["amount_paid"] == 5000
    count = sql(api, "select count(*) from public.fee_payments where student_fee_id = %s", (fid,))
    assert count[0][0] == 4
    # One confirmation per payment, never two.
    events = sql(
        api,
        "select count(*) from public.fee_notification_events"
        " where student_fee_id = %s and kind = 'payment_confirmation'",
        (fid,),
    )
    assert events[0][0] == 4
    # Unknown fields (e.g. claiming a gateway payment) are refused.
    forged = api.post(
        f"/admin/fees/student-fees/{fid}/payments",
        "admin.a",
        {"amount": "1", "method": "upi", "reference_no": "X1", "source": "gateway",
         "gateway_payment_id": "pay_1"},
    )  # fmt: skip
    assert forged.status_code == 422
    assert {"source", "gateway_payment_id"} <= set(error(forged)["details"])


def test_cheque_counts_only_after_clearance(api: ApiHarness) -> None:
    fid = assigned_fee(api)
    cheque = pay(api, fid, 6000, method="cheque", reference="456789")
    pid = cheque["payment"]["id"]
    assert cheque["payment"]["verification_status"] == "pending_clearance"
    assert cheque["fee"]["amount_paid"] == 0
    assert cheque["fee"]["pending_clearance"] == 6000
    assert cheque["fee"]["status"] == "unpaid"
    assert cheque["fee"]["payable_now"] == 9000
    assert pay(api, fid, 9000.01, expect=422)["code"] == "exceeds_balance"
    receipt = data(api.get(f"/fees/payments/{pid}/receipt", "admin.a"))
    assert receipt["state"] == "pending_clearance"
    assert "realisation" in receipt["note"]
    # Families: "pending", and no receipt until the cheque clears (S-37, S-38).
    sid = api.id("student1.student")
    portal = data(api.get(f"/fees/students/{sid}", "parent1"))
    mine = next(p for p in portal["payments"] if p["id"] == pid)
    assert (mine["payment_status"], mine["has_receipt"]) == ("pending", False)
    assert api.get(f"/fees/payments/{pid}/receipt", "parent1").status_code == 404

    cleared = data(api.post(f"/admin/fees/payments/{pid}/clear", "admin.a", {}))
    portal = data(api.get(f"/fees/students/{sid}", "parent1"))
    mine = next(p for p in portal["payments"] if p["id"] == pid)
    assert (mine["payment_status"], mine["has_receipt"]) == ("paid", True)
    family_receipt = api.get(f"/fees/payments/{pid}/receipt", "parent1")
    assert family_receipt.status_code == 200
    assert "received_by" not in data(family_receipt)  # staff names stay in the office
    assert cleared["fee"]["amount_paid"] == 6000
    assert cleared["fee"]["status"] == "partial"
    again = api.post(f"/admin/fees/payments/{pid}/clear", "admin.a", {})
    assert again.status_code == 409
    assert error(again)["code"] == "not_pending_clearance"
    assert (
        api.post(f"/admin/fees/payments/{pid}/bounce", "admin.a", {"reason": "x" * 3}).status_code
        == 409
    )

    dd = pay(api, fid, 4000, method="dd", reference="DD-778")
    no_reason = api.post(f"/admin/fees/payments/{dd['payment']['id']}/bounce", "admin.a", {})
    assert no_reason.status_code == 422
    bounced = data(
        api.post(
            f"/admin/fees/payments/{dd['payment']['id']}/bounce",
            "admin.a",
            {"reason": "Insufficient funds"},
        )
    )
    assert bounced["payment"]["verification_status"] == "bounced"
    assert bounced["fee"]["amount_paid"] == 6000
    assert bounced["fee"]["pending_clearance"] == 0
    assert bounced["fee"]["balance"] == 9000
    reverse = api.post(
        f"/admin/fees/payments/{dd['payment']['id']}/reverse", "admin.a", {"reason": "Undo"}
    )
    assert error(reverse)["code"] == "payment_bounced"
    assert data(api.get(f"/fees/payments/{dd['payment']['id']}/receipt", "admin.a"))["state"] == (
        "bounced"
    )
    portal = data(api.get(f"/fees/students/{sid}", "parent1"))
    returned = next(p for p in portal["payments"] if p["id"] == dd["payment"]["id"])
    assert returned["payment_status"] == "failed"
    assert api.get(f"/fees/payments/{dd['payment']['id']}/receipt", "parent1").status_code == 404
    # Totals per category (S-35): one tuition-type fee here.
    [group] = portal["by_category"]
    assert group["count"] == 1
    assert group["paid"] == 6000
    assert group["balance"] == 9000
    collections = data(api.get("/admin/fees/reports/collections", "admin.a"))
    assert collections["totals"]["collected"] == 6000
    # Guardians were told about the clearance and the bounce.
    kinds = [r[0] for r in sql(
        api, "select condition->>'reason' from public.fee_notification_events"
        " where student_fee_id = %s and kind = 'balance_update' order by created_at", (fid,)
    )]  # fmt: skip
    assert any("cleared by the bank" in k for k in kinds)
    assert any("returned unpaid" in k for k in kinds)


def test_reversal_restores_the_balance(api: ApiHarness) -> None:
    fid = assigned_fee(api)
    paid = pay(api, fid, 15000, method="card", reference="CARD-1")
    pid = paid["payment"]["id"]
    assert paid["fee"]["status"] == "paid"
    assert api.post(f"/admin/fees/payments/{pid}/reverse", "admin.a", {}).status_code == 422
    reversed_ = data(
        api.post(f"/admin/fees/payments/{pid}/reverse", "admin.a", {"reason": "Wrong student"})
    )
    assert reversed_["payment"]["status"] == "reversed"
    assert reversed_["fee"]["status"] == "unpaid"
    assert reversed_["fee"]["balance"] == 15000
    twice = api.post(f"/admin/fees/payments/{pid}/reverse", "admin.a", {"reason": "Again"})
    assert error(twice)["code"] == "already_reversed"
    # The reference is free again once the payment is reversed.
    pay(api, fid, 15000, method="card", reference="CARD-1")
    receipt = data(api.get(f"/fees/payments/{pid}/receipt", "admin.a"))
    assert receipt["state"] == "cancelled"
    timeline = [t["kind"] for t in fee(api, fid)["timeline"]]
    assert {"assigned", "payment", "reversed", "notification"} <= set(timeline)
    audit = data(api.get("/admin/audit-logs?action=fee.payment_reversed", "admin.a"))
    assert audit[0]["metadata"]["reason"] == "Wrong student"
    assert audit[0]["metadata"]["balance_after"] == "15000.00"


# ------------------------------------------------------------- adjustments


def test_concessions_scholarships_and_waivers(api: ApiHarness) -> None:
    fid = assigned_fee(api)
    url = f"/admin/fees/student-fees/{fid}/adjustments"
    assert api.post(url, "admin.a", {"kind": "concession", "amount": "2000"}).status_code == 422
    data(api.post(url, "admin.a", {"kind": "concession", "amount": "2000", "reason": "Sibling"}))
    after = data(api.post(url, "admin.a", {"kind": "scholarship", "amount": "3000",
                                           "reason": "State scholarship"}))  # fmt: skip
    pay(api, fid, 4000)
    current = fee(api, fid)
    # Pending = 15000 assigned - 4000 verified payments - 5000 approved adjustments.
    assert current["balance"] == 15000 - 4000 - 5000
    assert after["adjustments_total"] == 5000
    too_big = api.post(url, "admin.a", {"kind": "concession", "amount": "6001", "reason": "x" * 5})
    assert error(too_big)["code"] == "exceeds_balance"

    waived = data(api.post(url, "admin.a", {"kind": "waiver", "reason": "Hardship case"}))
    assert waived["status"] == "waived"
    assert waived["balance"] == 0
    assert pay(api, fid, 1, expect=409)["code"] == "nothing_outstanding"
    waiver_id = next(a["id"] for a in waived["adjustments"] if a["kind"] == "waiver")
    undone = data(
        api.post(f"/admin/fees/adjustments/{waiver_id}/reverse", "admin.a", {"reason": "Revoked"})
    )
    assert undone["status"] == "partial"
    assert undone["balance"] == 6000
    with psycopg.connect(api.db.url) as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute("update public.fee_adjustments set amount = 1")
    actions = {r[0] for r in sql(api, "select action from public.audit_logs")}
    assert {"fee.adjustment_approved", "fee.adjustment_reversed"} <= actions


def test_adjustments_need_the_college_admin(api: ApiHarness) -> None:
    fid = assigned_fee(api)
    url = f"/admin/fees/student-fees/{fid}/adjustments"
    body = {"kind": "waiver", "reason": "Hardship"}
    # fees.adjust is not grantable: a grant row is ignored and teachers stay out.
    api.put(
        f"/admin/users/{api.id('teacher1')}/permissions",
        "admin.a",
        {"permissions": ["fees.read"]},
    )
    with psycopg.connect(api.db.url) as conn:
        conn.execute(
            "insert into public.profile_permissions"
            " (institution_id, profile_id, permission, granted_by)"
            " values (%s, %s, 'fees.adjust', %s)",
            (api.id("inst_a"), api.id("teacher1"), api.id("admin.a")),
        )
    api.tokens.pop("teacher1", None)
    for who in ("teacher1", "parent1", "student1"):
        assert api.post(url, who, body).status_code == 403, who
    assert api.post(url, "admin.b", body).status_code == 404  # another college
    assert api.post(url, "admin.a", body).status_code == 201


# ------------------------------------------------------------- overdue, late fees, reminders


def test_overdue_filters_and_defaulters(api: ApiHarness) -> None:
    past = structure(api, due_date=(TODAY - timedelta(days=10)).isoformat())
    assign(api, past["id"])
    future = structure(api, name="Exam fee", category="exam", amount="1200")
    assign(api, future["id"])
    pay(api, fee_id(api, past["id"], "student3"), 15000)  # student3 is up to date
    pay(api, fee_id(api, past["id"], "student1"), 5000)

    overdue = api.get("/admin/fees/student-fees?status=overdue", "admin.a")
    rows, meta = data(overdue), overdue.get_json()["meta"]
    assert {r["full_name"] for r in rows} == {"Demo Student One", "Demo Student Two"}
    assert all(r["display_status"] == "overdue" and r["days_overdue"] == 10 for r in rows)
    assert meta["summary"]["overdue_amount"] == 10000 + 15000
    pending = data(api.get("/admin/fees/student-fees?status=pending", "admin.a"))
    assert len(pending) == 2 + 3  # two overdue + three exam fees
    partial = data(api.get("/admin/fees/student-fees?status=partial", "admin.a"))
    assert [r["full_name"] for r in partial] == ["Demo Student One"]
    division = data(
        api.get(
            f"/admin/fees/student-fees?status=overdue&division_id={api.id('a.co3b')}", "admin.a"
        )
    )
    assert division == []

    report = data(api.get("/admin/fees/reports/defaulters", "admin.a"))
    by_name = {s["full_name"]: s for s in report["students"]}
    assert set(by_name) == {"Demo Student One", "Demo Student Two"}
    assert by_name["Demo Student Two"]["overdue_amount"] == 15000
    assert by_name["Demo Student Two"]["guardian_name"] == "Demo Parent Three"
    assert by_name["Demo Student One"]["days_overdue"] == 10
    assert data(api.get("/admin/fees/reports/defaulters?min_days=11", "admin.a"))["students"] == []
    csv = api.get("/admin/fees/reports/defaulters?format=csv", "admin.a")
    assert csv.mimetype == "text/csv"
    assert "Demo Student Two" in csv.data.decode("utf-8-sig")
    pdf = api.get("/admin/fees/reports/outstanding?status=overdue&format=pdf", "admin.a")
    assert pdf.data.startswith(b"%PDF")
    outstanding = data(api.get("/admin/fees/reports/outstanding", "admin.a"))
    assert outstanding["totals"]["outstanding"] == 10000 + 15000 + 3600
    summary = data(api.get("/admin/fees/reports/structures", "admin.a"))
    tuition = next(s for s in summary["structures"] if s["id"] == past["id"])
    assert tuition["collected"] == 20000
    assert tuition["overdue"] == 2
    # The admin dashboard agrees.
    dashboard = data(api.get("/admin/dashboard", "admin.a"))
    assert dashboard["fees"]["pending_amount"] == 10000 + 15000 + 3600


def test_late_fee_is_applied_once(api: ApiHarness) -> None:
    created = structure(api, due_date=(TODAY - timedelta(days=5)).isoformat(),
                        late_fee_amount="500", late_fee_grace_days=3)  # fmt: skip
    assign(api, created["id"], division_ids=[api.id("a.co3a")])
    fid = fee_id(api, created["id"], "student1")
    no_rule = structure(api, name="No late fee", due_date=(TODAY - timedelta(days=30)).isoformat())
    assign(api, no_rule["id"])

    first = daily(api, TODAY)
    assert first["late_fees_applied"] == 2  # student1 and student2, not the rule-less fee
    assert fee(api, fid)["balance"] == 15500
    assert fee(api, fid)["late_fee_total"] == 500
    assert daily(api, TODAY)["late_fees_applied"] == 0
    assert daily(api, TODAY + timedelta(days=10))["late_fees_applied"] == 0

    late = next(a for a in fee(api, fid)["adjustments"] if a["kind"] == "late_fee")
    assert late["source"] == "late_fee_rule"
    data(api.post(f"/admin/fees/adjustments/{late['id']}/reverse", "admin.a",
                  {"reason": "Paid at the bank on time"}))  # fmt: skip
    assert fee(api, fid)["balance"] == 15000
    assert daily(api, TODAY)["late_fees_applied"] == 0  # an admin's reversal sticks
    # Inside the grace period nothing is added.
    grace = structure(api, name="Grace fee", due_date=(TODAY - timedelta(days=3)).isoformat(),
                      late_fee_amount="100", late_fee_grace_days=3)  # fmt: skip
    assign(api, grace["id"])
    assert daily(api, TODAY)["late_fees_applied"] == 0
    assert daily(api, TODAY + timedelta(days=1))["late_fees_applied"] == 3
    assert (
        sql(api, "select count(*) from public.audit_logs where action = 'fee.late_fee_applied'")[0][
            0
        ]
        == 5
    )


def test_reversing_a_paid_late_fee_is_refused(api: ApiHarness) -> None:
    # EduConnect records no refunds: undoing a late fee that has already been paid
    # would leave more paid than owed, so the reversal is refused and nothing changes.
    created = structure(api, due_date=(TODAY - timedelta(days=5)).isoformat(),
                        late_fee_amount="500", late_fee_grace_days=0)  # fmt: skip
    assign(api, created["id"], division_ids=[api.id("a.co3a")])
    fid = fee_id(api, created["id"], "student1")
    daily(api, TODAY)
    pay(api, fid, "15500")
    late = next(a for a in fee(api, fid)["adjustments"] if a["kind"] == "late_fee")
    refused = api.post(
        f"/admin/fees/adjustments/{late['id']}/reverse", "admin.a", {"reason": "Goodwill"}
    )
    assert refused.status_code == 409
    assert error(refused)["code"] == "would_overpay"
    after = fee(api, fid)
    assert after["status"] == "paid"
    assert after["late_fee_total"] == 500
    assert after["balance"] == 0


def test_reminders_are_sent_once_per_rule(api: ApiHarness) -> None:
    settings(api, fee_reminder_days=7, fee_overdue_reminder_days=7)
    created = structure(api, due_date=(TODAY + timedelta(days=3)).isoformat())
    assign(api, created["id"], division_ids=[api.id("a.co3a")])
    s1_fee = fee_id(api, created["id"], "student1")

    upcoming = daily(api, TODAY)
    assert upcoming["reminders"] == {"upcoming": 2, "due_today": 0, "overdue": 0}
    # student1 -> parent1 + parent2; student2 -> parent3.
    assert upcoming["notifications"] == 3
    assert daily(api, TODAY)["notifications"] == 0
    assert daily(api, TODAY + timedelta(days=1))["reminders"]["upcoming"] == 0

    due_day = TODAY + timedelta(days=3)
    assert daily(api, due_day)["reminders"]["due_today"] == 2
    assert daily(api, due_day)["reminders"]["due_today"] == 0
    assert daily(api, due_day + timedelta(days=1))["reminders"]["overdue"] == 2
    for offset in range(2, 8):  # days 2-7 overdue: same reminder period
        assert daily(api, due_day + timedelta(days=offset))["reminders"]["overdue"] == 0
    assert daily(api, due_day + timedelta(days=8))["reminders"]["overdue"] == 2

    body = sql(
        api,
        "select n.title, n.body, n.priority from public.notifications n"
        " join public.notification_recipients r on r.notification_id = n.id"
        " where r.parent_id = %s and n.template_code = 'fee_overdue' order by n.created_at",
        (api.id("parent1.parent"),),
    )
    assert body[0][0] == "Fee overdue: Semester 3 tuition fee"
    assert "Dear Demo Parent One, Demo Student One's Semester 3 tuition fee" in body[0][1]
    assert "1 day overdue" in body[0][1]
    assert "Rs. 15,000.00" in body[0][1]
    assert body[0][2] == "important"

    # Paid fees and fees covered by a cheque awaiting clearance are not chased.
    pay(api, s1_fee, 15000, method="cheque", reference="CHQ-9")
    later = daily(api, due_day + timedelta(days=15))
    assert later["reminders"]["overdue"] == 1  # student2 only
    # Switched off: nothing at all; a guardian who opted out gets nothing.
    settings(api, fee_reminders_enabled=False)
    assert daily(api, due_day + timedelta(days=22))["reminders"]["overdue"] == 0
    settings(api, fee_reminders_enabled=True)
    sql(
        api,
        "update public.student_parents set receives_notifications = false where parent_id = %s",
        (api.id("parent3.parent"),),
    )
    quiet = daily(api, due_day + timedelta(days=22))
    assert quiet["reminders"]["overdue"] == 1
    assert quiet["notifications"] == 0


def test_payment_confirmation_and_balance_messages(api: ApiHarness) -> None:
    fid = assigned_fee(api)
    pay(api, fid, 5000, method="upi", reference="UTR-55")
    pay(api, fid, 3000, method="cheque", reference="111222")
    messages = sql(
        api,
        "select n.title, n.body from public.notifications n"
        " join public.notification_recipients r on r.notification_id = n.id"
        " where r.parent_id = %s and n.category = 'fee' order by n.created_at",
        (api.id("parent2.parent"),),
    )
    assert messages[0][0] == "Payment received: Rs. 5,000.00"
    assert "college office has recorded a payment" in messages[0][1]
    assert "Amount still outstanding: Rs. 10,000.00" in messages[0][1]
    assert "online" not in messages[0][1].lower()
    assert messages[1][0] == "Cheque received: Rs. 3,000.00"
    assert "once the bank clears it" in messages[1][1]
    data(api.post(f"/admin/fees/student-fees/{fid}/adjustments", "admin.a",
                  {"kind": "concession", "amount": "1000", "reason": "Merit"}))  # fmt: skip
    latest = sql(
        api,
        "select title, body from public.notifications where template_code = 'fee_balance_update'"
        " order by created_at desc limit 1",
    )
    assert "a concession of Rs. 1,000.00 was approved" in latest[0][1]
    assert "Amount outstanding now: Rs. 9,000.00" in latest[0][1]


# ------------------------------------------------------------- access


def test_fee_access_follows_scope(api: ApiHarness) -> None:
    created = structure(api)
    assign(api, created["id"])
    s1, s2, s3 = (api.id(f"student{n}.student") for n in (1, 2, 3))
    payment = pay(api, fee_id(api, created["id"], "student1"), 1000)["payment"]["id"]
    s1_fee = fee_id(api, created["id"], "student1")

    # Admin endpoints: college administrators only.
    for who in ("teacher1", "parent1", "student1"):
        assert api.get("/admin/fees/student-fees", who).status_code == 403, who
        assert api.post(f"/admin/fees/student-fees/{s1_fee}/payments", who,
                        {"amount": "1", "method": "cash"}).status_code == 403  # fmt: skip
    assert api.get(f"/admin/fees/student-fees/{s1_fee}", "admin.b").status_code == 404
    assert api.post(f"/admin/fees/student-fees/{s1_fee}/payments", "admin.b",
                    {"amount": "1", "method": "cash"}).status_code == 404  # fmt: skip
    assert data(api.get("/admin/fees/student-fees", "admin.b")) == []

    # Parents: linked children only.
    assert api.get(f"/fees/students/{s1}", "parent1").status_code == 200
    assert api.get(f"/fees/students/{s3}", "parent1").status_code == 200
    assert api.get(f"/fees/students/{s2}", "parent1").status_code == 404
    assert api.get(f"/fees/students/{s3}", "parent2").status_code == 404
    assert api.get(f"/fees/payments/{payment}/receipt", "parent2").status_code == 200
    assert api.get(f"/fees/payments/{payment}/receipt", "parent.b").status_code == 404
    overview = data(api.get("/fees/overview", "parent1"))
    assert {c["full_name"] for c in overview} == {"Demo Student One", "Demo Student Three"}
    assert next(c for c in overview if c["full_name"] == "Demo Student One")["balance"] == 14000

    # Students: their own record only.
    assert api.get(f"/fees/students/{s1}", "student1").status_code == 200
    assert api.get(f"/fees/students/{s3}", "student1").status_code == 404
    assert api.get(f"/fees/payments/{payment}/receipt", "student3").status_code == 404

    # Teachers: nothing without the fees.read grant; with it, their classes only.
    assert api.get(f"/fees/students/{s1}", "teacher1").status_code == 403
    api.put(f"/admin/users/{api.id('teacher1')}/permissions", "admin.a",
            {"permissions": ["fees.read"]})  # fmt: skip
    api.tokens.pop("teacher1", None)
    assert api.get(f"/fees/students/{s1}", "teacher1").status_code == 200
    assert api.get(f"/fees/students/{s3}", "teacher1").status_code == 404
    assert api.get("/admin/fees/student-fees", "teacher1").status_code == 403


def test_portal_shows_parents_the_full_picture(api: ApiHarness) -> None:
    created = structure(api, due_date=(TODAY - timedelta(days=2)).isoformat())
    assign(api, created["id"])
    s1_fee = fee_id(api, created["id"], "student1")
    pay(api, s1_fee, 6000)
    view = data(api.get(f"/fees/students/{api.id('student1.student')}", "parent1"))
    summary = view["summary"]
    assert summary["total_assigned"] == 15000
    assert summary["paid"] == 6000
    assert summary["balance"] == 9000
    assert summary["overdue_amount"] == 9000
    item = view["fees"][0]
    assert item["due_date"] == (TODAY - timedelta(days=2)).isoformat()
    assert item["display_status"] == "overdue"
    assert len(view["payments"]) == 1
    assert view["payments"][0]["receipt_no"].endswith("/000001")
    assert "recorded_by_name" not in view["payments"][0]  # office details stay inside
    # Read-only: the portal has no way to change anything.
    assert api.post(f"/admin/fees/student-fees/{s1_fee}/payments", "parent1",
                    {"amount": "1", "method": "cash"}).status_code == 403  # fmt: skip


def test_student_visibility_follows_college_setting(api: ApiHarness) -> None:
    created = structure(api)
    assign(api, created["id"])
    payment = pay(api, fee_id(api, created["id"], "student1"), 1000)["payment"]["id"]
    s1 = api.id("student1.student")

    full = data(api.get(f"/fees/students/{s1}", "student1"))
    assert full["visibility"] == "full"
    assert full["summary"]["balance"] == 14000
    assert api.get(f"/fees/payments/{payment}/receipt", "student1").status_code == 200

    settings(api, fee_student_visibility="status")
    limited = data(api.get(f"/fees/students/{s1}", "student1"))
    assert limited["visibility"] == "status"
    assert limited["payments"] == []
    assert "balance" not in limited["fees"][0]
    assert limited["fees"][0]["display_status"] == "partial"
    assert api.get(f"/fees/payments/{payment}/receipt", "student1").status_code == 403
    # Parents are not affected.
    assert data(api.get(f"/fees/students/{s1}", "parent1"))["summary"]["balance"] == 14000

    settings(api, fee_student_visibility="hidden")
    hidden = api.get(f"/fees/students/{s1}", "student1")
    assert hidden.status_code == 403
    assert error(hidden)["code"] == "fees_hidden"
    assert data(api.get("/fees/overview", "student1")) == []


def test_admin_trigger_for_the_daily_run(api: ApiHarness) -> None:
    created = structure(api, due_date=TODAY.isoformat())
    assign(api, created["id"])
    first = data(api.post("/admin/fees/run-daily", "admin.a"))
    assert first["reminders"]["due_today"] == 3
    assert data(api.post("/admin/fees/run-daily", "admin.a"))["reminders"]["due_today"] == 0
    assert api.post("/admin/fees/run-daily", "teacher1").status_code == 403
    audit = data(api.get("/admin/audit-logs?action=fee.daily_run", "admin.a"))
    assert len(audit) == 2


def test_collections_report_counts_verified_money_only(api: ApiHarness) -> None:
    fid = assigned_fee(api)
    pay(api, fid, 2000, paid_on=TODAY - timedelta(days=40))
    pay(api, fid, 3000, method="upi", reference="UTR-C1")
    pay(api, fid, 1500, method="cheque", reference="CHQ-C1")
    month = data(api.get(f"/admin/fees/reports/collections?from={TODAY - timedelta(days=45)}"
                         f"&to={TODAY}", "admin.a"))  # fmt: skip
    assert month["totals"]["collected"] == 5000
    assert month["totals"]["pending_clearance"] == 1500
    assert {m["method"]: m["amount"] for m in month["by_method"]} == {"cash": 2000, "upi": 3000}
    recent = data(api.get(f"/admin/fees/reports/collections?from={TODAY}&to={TODAY}", "admin.a"))
    assert recent["totals"]["collected"] == 3000
    upi = data(api.get("/admin/fees/payments?method=upi", "admin.a"))
    assert len(upi) == 1
    pending = api.get("/admin/fees/payments?state=pending_clearance", "admin.a")
    assert pending.get_json()["meta"]["summary"]["pending_clearance"] == 1500
    bad = api.get(f"/admin/fees/reports/collections?from={TODAY}&to={TODAY - timedelta(days=1)}",
                  "admin.a")  # fmt: skip
    assert bad.status_code == 422


def test_fee_categories_and_payment_words() -> None:
    """S-35 order and S-37 words (A-201)."""
    from decimal import Decimal

    def fee(category: str, due: str) -> dict[str, Any]:
        return {"category": category, "amount_due": Decimal(due)}

    groups = calc.by_category(
        [fee("other", "100"), fee("library", "50"), fee("tuition", "1000"), fee("tuition", "500")]
    )
    assert [g["category"] for g in groups] == ["tuition", "library", "other"]
    assert groups[0]["count"] == 2
    assert groups[0]["total"] == Decimal("1500")
    words = calc.payment_status
    assert words({"status": "completed", "verification_status": "verified"}) == "paid"
    assert words({"status": "completed", "verification_status": "pending_clearance"}) == "pending"
    assert words({"status": "completed", "verification_status": "bounced"}) == "failed"
    assert words({"status": "reversed", "verification_status": "verified"}) == "refunded"


def test_laboratory_fees_have_their_own_category(api: ApiHarness) -> None:
    """Spec S-35 lists laboratory fees (migration 0026)."""
    fid = assigned_fee(api, category="laboratory", name="Laboratory fee")
    portal = data(api.get(f"/fees/students/{api.id('student1.student')}", "parent1"))
    fee = next(f for f in portal["fees"] if f["id"] == fid)
    assert fee["category"] == "laboratory"
    assert [g["category"] for g in portal["by_category"]] == ["laboratory"]
    bad = api.post("/admin/fees/structures", "admin.a", {"category": "canteen"})
    assert "category" in error(bad)["details"]
