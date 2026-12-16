"""Forms (Phase 7).

Staff (administrators; teachers with forms.manage for their own forms, forms.read for
read-only status of their students):
GET    /forms                                  ?status=&q=&page=
POST   /forms                                  create a draft
GET    /forms/options                          targets the caller may choose
GET    /forms/<id>                             definition, targets, counts, notifications
PATCH  /forms/<id>                             questions/documents locked once submitted
DELETE /forms/<id>                             drafts only
POST   /forms/<id>/publish                     assign and notify
POST   /forms/<id>/close
POST   /forms/<id>/reopen                      closed -> published
POST   /forms/<id>/archive                     closed -> archived
POST   /forms/<id>/sync                        add newly matching students
POST   /forms/<id>/remind                      remind incomplete students now (once a day)
GET    /forms/<id>/assignments                 ?status=(pending|submitted|approved|rejected|
                                                 resubmission_requested|incomplete)&late=
                                                 &division_id=&q=&page=
GET    /forms/<id>/report                      ?status=&format=csv|pdf
GET    /forms/assignments/<id>                 answers, documents, versions, timeline
POST   /forms/assignments/<id>/review          {decision, remarks?, allow_resubmission?,
                                                 documents?: [{id, status, remarks?}]}
POST   /forms/assignments/<id>/reopen          {reason, until}  (administrators)

Students and parents (own record / linked children):
GET    /portal/forms                           ?student_id=
GET    /portal/forms/<assignment>
POST   /portal/forms/<assignment>/submit       multipart: response (JSON), doc_<key> files
PUT    /portal/forms/<assignment>/draft        {response}: save answers without submitting
DELETE /portal/forms/<assignment>/draft        discard the saved draft
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from middleware.rate_limit import rate_limit_user
from services import form_portal_service, form_service
from services.permissions import PORTAL_ROLES, STAFF_ROLES, Permission
from utils.errors import ValidationError
from utils.exports import download
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

bp = Blueprint("forms", __name__, url_prefix="/forms")
portal_bp = Blueprint("portal_forms", __name__, url_prefix="/portal/forms")

MANAGE = Permission.FORMS_MANAGE


def _optional_uuid(name: str) -> str | None:
    value = request.args.get(name)
    return uuid_param(value) if value else None


@bp.get("")
@require_auth(roles=STAFF_ROLES)
def list_forms():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    status = request.args.get("status") or None
    if status is not None and status not in form_service.STATUSES:
        raise ValidationError(
            details={"status": [f"Use one of: {', '.join(form_service.STATUSES)}."]}
        )
    rows, meta = form_service.list_forms(
        current_user(),
        status=status,
        q=(request.args.get("q") or "").strip()[:100] or None,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.post("")
@require_auth(MANAGE, roles=STAFF_ROLES)
def create_form():  # type: ignore[no-untyped-def]
    return success_response(form_service.create_form(current_user(), json_body()), status=201)


@bp.get("/options")
@require_auth(MANAGE, roles=STAFF_ROLES)
def options():  # type: ignore[no-untyped-def]
    return success_response(form_service.options(current_user()))


@bp.get("/<form_id>")
@require_auth(roles=STAFF_ROLES)
def get_form(form_id: str):  # type: ignore[no-untyped-def]
    return success_response(form_service.get_form(current_user(), uuid_param(form_id)))


@bp.patch("/<form_id>")
@require_auth(MANAGE, roles=STAFF_ROLES)
def update_form(form_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        form_service.update_form(current_user(), uuid_param(form_id), json_body())
    )


@bp.delete("/<form_id>")
@require_auth(MANAGE, roles=STAFF_ROLES)
def delete_form(form_id: str):  # type: ignore[no-untyped-def]
    form_service.delete_form(current_user(), uuid_param(form_id))
    return success_response({"deleted": True})


@bp.post("/<form_id>/publish")
@require_auth(MANAGE, roles=STAFF_ROLES)
def publish(form_id: str):  # type: ignore[no-untyped-def]
    return success_response(form_service.publish(current_user(), uuid_param(form_id)))


@bp.post("/<form_id>/close")
@require_auth(MANAGE, roles=STAFF_ROLES)
def close(form_id: str):  # type: ignore[no-untyped-def]
    return success_response(form_service.close(current_user(), uuid_param(form_id)))


@bp.post("/<form_id>/reopen")
@require_auth(MANAGE, roles=STAFF_ROLES)
def reopen(form_id: str):  # type: ignore[no-untyped-def]
    return success_response(form_service.reopen_form(current_user(), uuid_param(form_id)))


@bp.post("/<form_id>/archive")
@require_auth(MANAGE, roles=STAFF_ROLES)
def archive(form_id: str):  # type: ignore[no-untyped-def]
    return success_response(form_service.archive(current_user(), uuid_param(form_id)))


@bp.post("/<form_id>/sync")
@require_auth(MANAGE, roles=STAFF_ROLES)
def sync(form_id: str):  # type: ignore[no-untyped-def]
    return success_response(form_service.sync(current_user(), uuid_param(form_id)))


@bp.post("/<form_id>/remind")
@require_auth(MANAGE, roles=STAFF_ROLES)
def remind(form_id: str):  # type: ignore[no-untyped-def]
    return success_response(form_service.remind(current_user(), uuid_param(form_id)))


def _status_arg() -> str | None:
    status = request.args.get("status") or None
    allowed = (*form_service.ASSIGNMENT_STATUSES, "incomplete")
    if status is not None and status not in allowed:
        raise ValidationError(details={"status": [f"Use one of: {', '.join(allowed)}."]})
    return status


@bp.get("/<form_id>/assignments")
@require_auth(roles=STAFF_ROLES)
def assignments(form_id: str):  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    late_raw = (request.args.get("late") or "").lower()
    rows, meta, _form = form_service.assignments(
        current_user(),
        uuid_param(form_id),
        status=_status_arg(),
        late=True if late_raw == "true" else False if late_raw == "false" else None,
        division_id=_optional_uuid("division_id"),
        q=(request.args.get("q") or "").strip()[:100] or None,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.get("/<form_id>/report")
@require_auth(roles=STAFF_ROLES)
def report(form_id: str):  # type: ignore[no-untyped-def]
    fmt = (request.args.get("format") or "csv").lower()
    if fmt not in ("csv", "pdf"):
        raise ValidationError(details={"format": ["Use csv or pdf."]})
    table = form_service.report_table(current_user(), uuid_param(form_id), _status_arg())
    footer = f"EduConnect - generated by {current_user().full_name}"
    return download(table, fmt, "form-submissions", footer)


@bp.get("/assignments/<assignment_id>")
@require_auth(roles=STAFF_ROLES)
def assignment(assignment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        form_service.assignment_detail(current_user(), uuid_param(assignment_id))
    )


@bp.post("/assignments/<assignment_id>/review")
@require_auth(MANAGE, roles=STAFF_ROLES)
def review(assignment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        form_service.review(current_user(), uuid_param(assignment_id), json_body())
    )


@bp.post("/assignments/<assignment_id>/reopen")
@require_auth(MANAGE, roles=STAFF_ROLES)
def reopen_assignment(assignment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        form_service.reopen_assignment(current_user(), uuid_param(assignment_id), json_body())
    )


# ------------------------------------------------------------------ students and parents


@portal_bp.get("")
@require_auth(Permission.FORMS_READ, roles=PORTAL_ROLES)
def portal_overview():  # type: ignore[no-untyped-def]
    return success_response(
        form_portal_service.overview(current_user(), _optional_uuid("student_id"))
    )


@portal_bp.get("/<assignment_id>")
@require_auth(Permission.FORMS_READ, roles=PORTAL_ROLES)
def portal_detail(assignment_id: str):  # type: ignore[no-untyped-def]
    return success_response(form_portal_service.detail(current_user(), uuid_param(assignment_id)))


@portal_bp.post("/<assignment_id>/submit")
@require_auth(Permission.FORMS_SUBMIT, roles=PORTAL_ROLES)
@rate_limit_user("20 per minute;300 per day", "form-submit")
def portal_submit(assignment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        form_portal_service.submit(current_user(), uuid_param(assignment_id)), status=201
    )


@portal_bp.put("/<assignment_id>/draft")
@require_auth(Permission.FORMS_SUBMIT, roles=PORTAL_ROLES)
@rate_limit_user("60 per minute;1000 per day", "form-draft")
def portal_save_draft(assignment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        form_portal_service.save_draft(current_user(), uuid_param(assignment_id), json_body())
    )


@portal_bp.delete("/<assignment_id>/draft")
@require_auth(Permission.FORMS_SUBMIT, roles=PORTAL_ROLES)
def portal_discard_draft(assignment_id: str):  # type: ignore[no-untyped-def]
    form_portal_service.discard_draft(current_user(), uuid_param(assignment_id))
    return success_response({"discarded": True})
