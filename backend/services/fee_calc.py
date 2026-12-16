"""The one place fee amounts and statuses are worked out (Phase 5, ADR-022).

    balance (pending amount) = assigned fee + late fees
                               - concessions and scholarships - waivers
                               - verified payments

That is the phase's "total assigned fee - total verified payments - approved
adjustments", with a late fee counted as an approved adjustment that adds to the fee.
The database keeps the same formula in the generated column student_fees.balance and
the trigger private.set_student_fee_status(); tests check that they always agree.

* A payment counts only when it is verified. Cash, UPI, card and bank transfers
  recorded by the office are verified at once; a cheque or demand draft waits as
  "pending clearance" until it is cleared, and a bounced one never counts.
* A payment recorded by the office is never an online payment confirmation: its
  `source` is "manual" and it cannot carry gateway identifiers (a database check).
* "Overdue" is never stored. It is derived from the due date and the balance, so a
  fee becomes overdue on the right day without a job having to run.
* Money is handled as Decimal with two places; nothing is rounded except the final
  presentation.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import psycopg

from utils.validation import Errors

ZERO = Decimal("0.00")
CENT = Decimal("0.01")
# numeric(12, 2): ten digits before the point. A single fee of a crore is plenty.
MAX_AMOUNT = Decimal("10000000.00")

CATEGORIES = (
    "tuition",
    "exam",
    "laboratory",
    "development",
    "library",
    "hostel",
    "transport",
    "other",
)
CATEGORY_LABELS = {
    "tuition": "Tuition",
    "exam": "Examination",
    "laboratory": "Laboratory",
    "development": "Development",
    "library": "Library",
    "hostel": "Hostel",
    "transport": "Transport",
    "other": "Other",
}
STATUSES = ("unpaid", "partial", "paid", "waived")
# Filter values offered to staff: the stored statuses plus the derived ones.
STATUS_FILTERS = (*STATUSES, "overdue", "pending")
STATUS_LABELS = {
    "unpaid": "Unpaid",
    "partial": "Partially paid",
    "paid": "Paid",
    "waived": "Waived",
    "overdue": "Overdue",
}

METHODS = ("cash", "upi", "card", "netbanking", "cheque", "dd", "other")
METHOD_LABELS = {
    "cash": "Cash",
    "upi": "UPI",
    "card": "Card",
    "netbanking": "Bank transfer",
    "cheque": "Cheque",
    "dd": "Demand draft",
    "other": "Other",
}
# Instruments that are only money once the bank clears them (ADR-023).
CLEARANCE_METHODS = frozenset({"cheque", "dd"})
# A transaction reference identifies exactly one payment for these (unique index).
UNIQUE_REFERENCE_METHODS = frozenset({"upi", "card", "netbanking"})
# The office must note a reference for these so the payment can be traced.
REFERENCE_REQUIRED_METHODS = frozenset({"upi", "card", "netbanking", "cheque", "dd"})

ADJUSTMENT_KINDS = ("concession", "scholarship", "waiver")
ADJUSTMENT_LABELS = {
    "concession": "Concession",
    "scholarship": "Scholarship",
    "waiver": "Waiver",
    "late_fee": "Late fee",
}

# SQL predicate over a student_fees row aliased "sf"; needs %(today)s.
OVERDUE_SQL = "(sf.balance > 0 and sf.due_date is not null and sf.due_date < %(today)s)"
OPEN_SQL = "(sf.status in ('unpaid', 'partial'))"


def money(value: Any) -> Decimal:
    """A Decimal with exactly two places (None counts as zero)."""
    if value is None:
        return ZERO
    if not isinstance(value, Decimal):
        value = Decimal(str(value))
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class FeeAmounts:
    amount_due: Decimal
    late_fee_total: Decimal = ZERO
    concession: Decimal = ZERO
    waived_amount: Decimal = ZERO
    amount_paid: Decimal = ZERO
    pending_clearance: Decimal = ZERO

    @classmethod
    def of(cls, row: dict[str, Any]) -> FeeAmounts:
        return cls(
            amount_due=money(row.get("amount_due")),
            late_fee_total=money(row.get("late_fee_total")),
            concession=money(row.get("concession")),
            waived_amount=money(row.get("waived_amount")),
            amount_paid=money(row.get("amount_paid")),
            pending_clearance=money(row.get("pending_clearance")),
        )

    @property
    def total_assigned(self) -> Decimal:
        """What the student was asked to pay, late fees included."""
        return self.amount_due + self.late_fee_total

    @property
    def adjustments(self) -> Decimal:
        """Approved reductions: concessions, scholarships and waivers."""
        return self.concession + self.waived_amount

    @property
    def balance(self) -> Decimal:
        """Pending amount: never negative (the database refuses overpayment)."""
        return self.total_assigned - self.adjustments - self.amount_paid

    @property
    def payable_now(self) -> Decimal:
        """The most a new payment may be: the balance less cheques awaiting clearance."""
        return max(ZERO, self.balance - self.pending_clearance)

    @property
    def status(self) -> str:
        """Same rule as private.set_student_fee_status()."""
        if self.balance > 0:
            return "partial" if self.amount_paid > 0 else "unpaid"
        if self.waived_amount > 0:
            return "waived"
        if self.amount_paid == 0 and self.concession > 0:
            return "waived"
        return "paid"


def is_overdue(balance: Any, due_date: date | None, today: date) -> bool:
    return due_date is not None and money(balance) > 0 and due_date < today


def display_status(status: str, balance: Any, due_date: date | None, today: date) -> str:
    """The status a person sees: "overdue" replaces unpaid/partial after the due date."""
    if status in ("unpaid", "partial") and is_overdue(balance, due_date, today):
        return "overdue"
    return status


def days_overdue(due_date: date | None, today: date) -> int:
    return max(0, (today - due_date).days) if due_date else 0


def late_fee_due(row: dict[str, Any], today: date) -> bool:
    """A flat late fee is added once, when the fee is more than the grace period
    overdue, still has a balance, and the rule is switched on for it (ADR-022)."""
    amount = row.get("late_fee_amount")
    due = row.get("due_date")
    if amount is None or money(amount) <= 0 or due is None:
        return False
    if row.get("status") not in ("unpaid", "partial"):
        return False
    grace = int(row.get("late_fee_grace_days") or 0)
    return today > due + timedelta(days=grace) and FeeAmounts.of(row).balance > 0


def enrich(row: dict[str, Any], today: date) -> dict[str, Any]:
    """Add the derived figures every fee response carries."""
    amounts = FeeAmounts.of(row)
    due = row.get("due_date")
    row["total_assigned"] = amounts.total_assigned
    row["adjustments_total"] = amounts.adjustments
    row["balance"] = amounts.balance
    row["payable_now"] = amounts.payable_now
    row["is_overdue"] = is_overdue(amounts.balance, due, today)
    row["days_overdue"] = days_overdue(due, today) if row["is_overdue"] else 0
    row["display_status"] = display_status(row["status"], amounts.balance, due, today)
    return row


def totals(rows: list[dict[str, Any]], today: date) -> dict[str, Any]:
    """Summary over a student's fees (parent and student portal, fee detail)."""
    out = {
        "total_assigned": ZERO,
        "adjustments": ZERO,
        "paid": ZERO,
        "pending_clearance": ZERO,
        "balance": ZERO,
        "overdue_amount": ZERO,
        "overdue_count": 0,
        "next_due_date": None,
    }
    upcoming: list[date] = []
    for row in rows:
        amounts = FeeAmounts.of(row)
        out["total_assigned"] += amounts.total_assigned
        out["adjustments"] += amounts.adjustments
        out["paid"] += amounts.amount_paid
        out["pending_clearance"] += amounts.pending_clearance
        out["balance"] += amounts.balance
        due = row.get("due_date")
        if is_overdue(amounts.balance, due, today):
            out["overdue_amount"] += amounts.balance
            out["overdue_count"] += 1
        elif due is not None and amounts.balance > 0:
            upcoming.append(due)
    out["next_due_date"] = min(upcoming) if upcoming else None
    return out


# ------------------------------------------------------------------ input


def money_field(
    body: dict[str, Any],
    name: str,
    errors: Errors,
    *,
    required: bool = True,
    allow_zero: bool = False,
) -> Decimal | None:
    """A rupee amount: positive, at most two decimal places, below a crore. Parsed
    as Decimal (never float) so 0.1 + 0.2 problems cannot creep into balances."""
    value = body.get(name)
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            errors.add(name, "This field is required.")
        return None
    if isinstance(value, bool):
        errors.add(name, "Enter an amount in rupees.")
        return None
    try:
        amount = Decimal(str(value).strip().replace(",", ""))
    except InvalidOperation:
        errors.add(name, "Enter an amount in rupees.")
        return None
    if not amount.is_finite():
        errors.add(name, "Enter an amount in rupees.")
        return None
    if amount != amount.quantize(CENT):
        errors.add(name, "Use at most two decimal places (paise).")
        return None
    if amount < 0 or (amount == 0 and not allow_zero):
        errors.add(name, "Must be more than zero.")
        return None
    if amount >= MAX_AMOUNT:
        errors.add(name, "Must be less than Rs. 1,00,00,000.")
        return None
    return money(amount)


# ------------------------------------------------------------------ dates


def institution_zone(conn: psycopg.Connection, institution_id: str) -> ZoneInfo:
    row = conn.execute(
        "select timezone from public.institutions where id = %s", (institution_id,)
    ).fetchone()
    try:
        return ZoneInfo((row[0] if row else None) or "Asia/Kolkata")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("Asia/Kolkata")


def institution_today(conn: psycopg.Connection, institution_id: str) -> date:
    """Today's date where the college is (computed in Python: the database server
    may not have time-zone files)."""
    return datetime.now(institution_zone(conn, institution_id)).date()


def fiscal_year(day: date) -> str:
    """Indian financial year (April to March), e.g. 2026-27."""
    start = day.year if day.month >= 4 else day.year - 1
    return f"{start}-{(start + 1) % 100:02d}"


def receipt_number(institution_code: str, year: str, number: int) -> str:
    """{COLLEGE}/{FY}/{000001}: at most 20 + 1 + 7 + 1 + 6 = 35 characters, inside the
    40 the database allows."""
    return f"{institution_code}/{year}/{number:06d}"


# ------------------------------------------------------------------ presentation


def rupees(value: Any) -> str:
    """Rs. 1,23,456.00 (Indian digit grouping). PDFs use "Rs." because the rupee
    sign is not in the standard PDF fonts."""
    amount = money(value)
    sign = "-" if amount < 0 else ""
    whole, _, paise = f"{abs(amount):.2f}".partition(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ",".join(groups) + "," + tail
    return f"{sign}Rs. {whole}.{paise}"


_ONES = [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
    "nineteen",
]  # fmt: skip
_TENS = ["_", "_", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]


def _below_thousand(n: int) -> str:
    words = []
    if n >= 100:
        words.append(f"{_ONES[n // 100]} hundred")
        n %= 100
    if n >= 20:
        words.append(_TENS[n // 10] + (f"-{_ONES[n % 10]}" if n % 10 else ""))
    elif n:
        words.append(_ONES[n])
    return " ".join(words)


def amount_in_words(value: Any) -> str:
    """Indian numbering, as printed on receipts: "Rupees fifteen thousand only"."""
    amount = money(value)
    rupee = int(amount)
    paise = int((amount - rupee) * 100)
    parts = []
    for unit, size in (("crore", 10_000_000), ("lakh", 100_000), ("thousand", 1000)):
        if rupee >= size:
            parts.append(f"{_below_thousand(rupee // size)} {unit}")
            rupee %= size
    if rupee:
        parts.append(_below_thousand(rupee))
    text = " ".join(parts) or "zero"
    if paise:
        text += f" and {_below_thousand(paise)} paise"
    return f"Rupees {text} only".capitalize()


# Spec S-35 categories, in the order the portal lists them; anything else follows.
CATEGORY_ORDER = CATEGORIES


def by_category(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Assigned, paid and outstanding per fee category (S-35), from enriched fees."""
    groups: dict[str, dict[str, Any]] = {}
    for row in rows:
        amounts = FeeAmounts.of(row)
        g = groups.setdefault(
            row["category"],
            {"category": row["category"], "count": 0, "total": ZERO, "paid": ZERO, "balance": ZERO},
        )
        g["count"] += 1
        g["total"] += amounts.total_assigned
        g["paid"] += amounts.amount_paid
        g["balance"] += amounts.balance

    def rank(c: str) -> int:
        return CATEGORY_ORDER.index(c) if c in CATEGORY_ORDER else len(CATEGORY_ORDER)

    return [groups[c] for c in sorted(groups, key=lambda c: (rank(c), c))]


def payment_status(payment: dict[str, Any]) -> str:
    """The spec's payment words (S-37, A-201): paid, pending (cheque or DD not yet
    cleared), failed (returned unpaid) or refunded (reversed by the college)."""
    if payment.get("status") == "reversed":
        return "refunded"
    state = payment.get("verification_status")
    if state == "bounced":
        return "failed"
    if state == "pending_clearance":
        return "pending"
    return "paid"
