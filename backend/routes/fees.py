"""Fee management (Phase 5).

College administrators (fees.manage; adjustments need fees.adjust):
GET    /admin/fees/structures                       ?academic_year_id=&course_id=
                                                     &semester_number=&active=&q=&page=
POST   /admin/fees/structures                       create a fee structure
GET    /admin/fees/structures/<id>
PATCH  /admin/fees/structures/<id>                  edit; apply_to_assigned updates open fees
DELETE /admin/fees/structures/<id>                  only while nobody is assigned
POST   /admin/fees/structures/<id>/assignment-preview
                                                     {division_ids?, student_ids?}
POST   /admin/fees/structures/<id>/assign           {division_ids?, student_ids?}  idempotent
GET    /admin/fees/student-fees                     ?status=(unpaid|partial|paid|waived|
                                                     overdue|pending)
                                                     &academic_year_id=&course_id=&semester_number=
                                                     &division_id=&structure_id=&category=&student_id=
                                                     &q=&due_from=&due_to=&page=
POST   /admin/fees/student-fees                     individual obligation for one student
GET    /admin/fees/student-fees/<id>                amounts, payments, adjustments, timeline
PATCH  /admin/fees/student-fees/<id>                due date, remarks, late fee, amount if untouched
POST   /admin/fees/student-fees/<id>/cancel         {reason}  only without payments/adjustments
POST   /admin/fees/student-fees/<id>/payments       record a full or partial payment
POST   /admin/fees/student-fees/<id>/adjustments    {kind, amount?, reason}  (fees.adjust)
POST   /admin/fees/adjustments/<id>/reverse         {reason}                 (fees.adjust)
GET    /admin/fees/payments                         ?from=&to=&method=&state=&q=&student_id=&page=
POST   /admin/fees/payments/<id>/clear              {cleared_on?}  cheque / DD cleared
POST   /admin/fees/payments/<id>/bounce             {reason}
POST   /admin/fees/payments/<id>/reverse            {reason}
GET    /admin/fees/reports/outstanding              filters as the fee list, &format=json|csv|pdf
GET    /admin/fees/reports/defaulters               ?academic_year_id=&course_id=&division_id=
                                                     &min_days=&format=
GET    /admin/fees/reports/collections              ?from=&to=&method=&format=
GET    /admin/fees/reports/structures               ?academic_year_id=&format=
POST   /admin/fees/run-daily                        late fees + reminders now (deduplicated)

Anyone allowed to see the student (fees.read; scope enforced per record):
GET    /fees/overview                               the caller's children (or own record)
GET    /fees/students/<id>                          totals, fees, payment history
GET    /fees/payments/<id>/receipt                  ?format=json|pdf

There is no online payment endpoint: payment gateway integration is a later phase.
"""

from __future__ import annotations

from typing import Any

from flask import Blueprint, Response, request

from middleware.auth import current_user, require_auth
from services import fee_calc as calc
from services import (
    fee_jobs,
    fee_payment_service,
    fee_reports,
    fee_structure_service,
    student_fee_service,
)
from services.admin_common import db, institution_scope
from services.permissions import ADMIN_ROLES, Permission
from utils.errors import ValidationError
from utils.exports import download, file_name
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

admin_bp = Blueprint("admin_fees", __name__, url_prefix="/admin/fees")
bp = Blueprint("fees", __name__, url_prefix="/fees")

MANAGE = Permission.FEES_MANAGE


def _uuid_arg(name: str) -> str | None:
    value = request.args.get(name)
    return uuid_param(value) if value else None


def _int_arg(name: str, minimum: int, maximum: int) -> int | None:
    value = request.args.get(name)
    if not value:
        return None
    try:
        number = int(value)
    except ValueError:
        raise ValidationError(details={name: ["Must be a whole number."]}) from None
    if not minimum <= number <= maximum:
        raise ValidationError(details={name: [f"Must be between {minimum} and {maximum}."]})
    return number


def _date_arg(name: str) -> str | None:
    from datetime import date

    value = request.args.get(name)
    if not value:
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise ValidationError(details={name: ["Enter a date as YYYY-MM-DD."]}) from None


def _choice_arg(name: str, choices: tuple[str, ...]) -> str | None:
    value = request.args.get(name) or None
    if value is not None and value not in choices:
        raise ValidationError(details={name: [f"Use one of: {', '.join(choices)}."]})
    return value


def _format() -> str:
    fmt = (request.args.get("format") or "json").lower()
    if fmt not in ("json", "csv", "pdf"):
        raise ValidationError(details={"format": ["Use json, csv or pdf."]})
    return fmt


def _report(report: dict[str, Any], stem: str):  # type: ignore[no-untyped-def]
    fmt = _format()
    if fmt == "json":
        return success_response(report)
    footer = f"EduConnect - generated by {current_user().full_name}"
    return download(report["table"], fmt, stem, footer)


def _fee_filters() -> dict[str, Any]:
    return {
        "academic_year_id": _uuid_arg("academic_year_id"),
        "course_id": _uuid_arg("course_id"),
        "semester_number": _int_arg("semester_number", 1, 12),
        "division_id": _uuid_arg("division_id"),
        "structure_id": _uuid_arg("structure_id"),
        "category": _choice_arg("category", calc.CATEGORIES),
        "student_id": _uuid_arg("student_id"),
        "q": (request.args.get("q") or "").strip()[:100] or None,
        "due_from": _date_arg("due_from"),
        "due_to": _date_arg("due_to"),
    }


# ------------------------------------------------------------------ structures


@admin_bp.get("/structures")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def list_structures():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    active = request.args.get("active")
    rows, meta = fee_structure_service.list_structures(
        current_user(),
        academic_year_id=_uuid_arg("academic_year_id"),
        course_id=_uuid_arg("course_id"),
        semester_number=_int_arg("semester_number", 1, 12),
        active=None if active in (None, "") else active == "true",
        q=(request.args.get("q") or "").strip()[:100] or None,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@admin_bp.post("/structures")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def create_structure():  # type: ignore[no-untyped-def]
    return success_response(
        fee_structure_service.create_structure(current_user(), json_body()), status=201
    )


@admin_bp.get("/structures/<structure_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def get_structure(structure_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        fee_structure_service.get_structure(current_user(), uuid_param(structure_id))
    )


@admin_bp.patch("/structures/<structure_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def update_structure(structure_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        fee_structure_service.update_structure(
            current_user(), uuid_param(structure_id), json_body()
        )
    )


@admin_bp.delete("/structures/<structure_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def delete_structure(structure_id: str):  # type: ignore[no-untyped-def]
    fee_structure_service.delete_structure(current_user(), uuid_param(structure_id))
    return success_response(None, status=200)


@admin_bp.post("/structures/<structure_id>/assignment-preview")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def assignment_preview(structure_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        fee_structure_service.assignment_preview(
            current_user(), uuid_param(structure_id), json_body()
        )
    )


@admin_bp.post("/structures/<structure_id>/assign")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def assign_structure(structure_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        fee_structure_service.assign(current_user(), uuid_param(structure_id), json_body())
    )


# ------------------------------------------------------------------ student fees


@admin_bp.get("/student-fees")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def list_student_fees():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = student_fee_service.list_fees(
        current_user(),
        page=page,
        page_size=page_size,
        status=_choice_arg("status", calc.STATUS_FILTERS),
        **_fee_filters(),
    )
    return success_response(rows, meta=meta)


@admin_bp.post("/student-fees")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def create_obligation():  # type: ignore[no-untyped-def]
    return success_response(
        student_fee_service.create_obligation(current_user(), json_body()), status=201
    )


@admin_bp.get("/student-fees/<fee_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def get_student_fee(fee_id: str):  # type: ignore[no-untyped-def]
    return success_response(student_fee_service.get_fee(current_user(), uuid_param(fee_id)))


@admin_bp.patch("/student-fees/<fee_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def update_student_fee(fee_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_fee_service.update_fee(current_user(), uuid_param(fee_id), json_body())
    )


@admin_bp.post("/student-fees/<fee_id>/cancel")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def cancel_student_fee(fee_id: str):  # type: ignore[no-untyped-def]
    student_fee_service.cancel_fee(current_user(), uuid_param(fee_id), json_body())
    return success_response(None)


@admin_bp.post("/student-fees/<fee_id>/payments")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def record_payment(fee_id: str):  # type: ignore[no-untyped-def]
    result, created = fee_payment_service.record_payment(
        current_user(), uuid_param(fee_id), json_body()
    )
    return success_response(result, status=201 if created else 200)


@admin_bp.post("/student-fees/<fee_id>/adjustments")
@require_auth(MANAGE, Permission.FEES_ADJUST, roles=ADMIN_ROLES)
def add_adjustment(fee_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_fee_service.add_adjustment(current_user(), uuid_param(fee_id), json_body()),
        status=201,
    )


@admin_bp.post("/adjustments/<adjustment_id>/reverse")
@require_auth(MANAGE, Permission.FEES_ADJUST, roles=ADMIN_ROLES)
def reverse_adjustment(adjustment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_fee_service.reverse_adjustment(
            current_user(), uuid_param(adjustment_id), json_body()
        )
    )


# ------------------------------------------------------------------ payments


@admin_bp.get("/payments")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def list_payments():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = fee_payment_service.list_payments(
        current_user(),
        date_from=_date_arg("from"),
        date_to=_date_arg("to"),
        method=_choice_arg("method", calc.METHODS),
        state=_choice_arg("state", fee_payment_service.PAYMENT_STATES),
        q=(request.args.get("q") or "").strip()[:100] or None,
        student_id=_uuid_arg("student_id"),
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@admin_bp.post("/payments/<payment_id>/clear")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def clear_payment(payment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        fee_payment_service.clear_payment(current_user(), uuid_param(payment_id), json_body())
    )


@admin_bp.post("/payments/<payment_id>/bounce")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def bounce_payment(payment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        fee_payment_service.bounce_payment(current_user(), uuid_param(payment_id), json_body())
    )


@admin_bp.post("/payments/<payment_id>/reverse")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def reverse_payment(payment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        fee_payment_service.reverse_payment(current_user(), uuid_param(payment_id), json_body())
    )


# ------------------------------------------------------------------ reports and jobs


@admin_bp.get("/reports/outstanding")
@require_auth(MANAGE, Permission.REPORTS_READ, roles=ADMIN_ROLES)
def outstanding_report():  # type: ignore[no-untyped-def]
    report = fee_reports.outstanding(
        current_user(),
        status=_choice_arg("status", ("pending", "overdue", "unpaid", "partial")),
        **_fee_filters(),
    )
    return _report(report, f"fees-{report['status']}-{report['today']}")


@admin_bp.get("/reports/defaulters")
@require_auth(MANAGE, Permission.REPORTS_READ, roles=ADMIN_ROLES)
def defaulters_report():  # type: ignore[no-untyped-def]
    report = fee_reports.defaulters(
        current_user(),
        academic_year_id=_uuid_arg("academic_year_id"),
        course_id=_uuid_arg("course_id"),
        division_id=_uuid_arg("division_id"),
        min_days=_int_arg("min_days", 1, 365) or 1,
    )
    return _report(report, f"fee-defaulters-{report['today']}")


@admin_bp.get("/reports/collections")
@require_auth(MANAGE, Permission.REPORTS_READ, roles=ADMIN_ROLES)
def collections_report():  # type: ignore[no-untyped-def]
    report = fee_reports.collections(
        current_user(),
        date_from=_date_arg("from"),
        date_to=_date_arg("to"),
        method=_choice_arg("method", calc.METHODS),
    )
    return _report(report, f"fee-collections-{report['from']}-to-{report['to']}")


@admin_bp.get("/reports/structures")
@require_auth(MANAGE, Permission.REPORTS_READ, roles=ADMIN_ROLES)
def structures_report():  # type: ignore[no-untyped-def]
    report = fee_reports.structures(current_user(), academic_year_id=_uuid_arg("academic_year_id"))
    return _report(report, f"fee-structures-{report['today']}")


@admin_bp.post("/run-daily")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def run_daily():  # type: ignore[no-untyped-def]
    user = current_user()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        result = fee_jobs.run_daily(
            conn,
            institution,
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
        )
    return success_response(result)


# ------------------------------------------------------------------ portal and shared


@bp.get("/overview")
@require_auth(Permission.FEES_READ)
def overview():  # type: ignore[no-untyped-def]
    return success_response(student_fee_service.portal_children(current_user()))


@bp.get("/students/<student_id>")
@require_auth(Permission.FEES_READ)
def student_fees(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_fee_service.student_overview(current_user(), uuid_param(student_id))
    )


@bp.get("/payments/<payment_id>/receipt")
@require_auth(Permission.FEES_READ)
def receipt(payment_id: str):  # type: ignore[no-untyped-def]
    fmt = (request.args.get("format") or "json").lower()
    if fmt not in ("json", "pdf"):
        raise ValidationError(details={"format": ["Use json or pdf."]})
    data = fee_payment_service.receipt(current_user(), uuid_param(payment_id))
    if fmt == "json":
        return success_response(data)
    body = fee_payment_service.receipt_pdf(data)
    response = Response(body, mimetype="application/pdf")
    stem = "receipt-" + data["receipt_no"].replace("/", "-")
    response.headers["Content-Disposition"] = f'attachment; filename="{file_name(stem, "pdf")}"'
    response.headers["Cache-Control"] = "no-store"
    return response
