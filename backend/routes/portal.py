"""Parent and student portal (Phase 9, ADR-039 to ADR-041).

    GET    /portal/dashboard?student_id=        home screen for one student
    GET    /portal/students                     the students this user may see
    GET    /portal/profile                      own contact details
    PATCH  /portal/profile                      change permitted details at once
    POST   /portal/profile/email-request        ask the office to change the email
    DELETE /portal/profile/email-request        withdraw that request
    POST   /portal/profile/corrections          students: {field, value, note}
    DELETE /portal/profile/corrections/<id>     withdraw a waiting correction
    GET    /portal/queries                      own queries
    POST   /portal/queries
    GET    /portal/queries/<id>
    POST   /portal/queries/<id>/close
    POST   /portal/queries/<id>/messages        follow-up {message}
    POST   /portal/queries/<id>/attachments     multipart: file
    GET    /portal/queries/attachments/<id>/file

    GET    /staff/queries                       admins: queue; teachers: assigned
    GET    /staff/queries/options
    GET    /staff/queries/<id>
    GET    /staff/queries/attachments/<id>/file
    POST   /staff/queries/<id>/assign           admins
    POST   /staff/queries/<id>/respond
    POST   /staff/queries/<id>/notes
    POST   /staff/queries/<id>/status           admins

    GET    /admin/contact-requests
    POST   /admin/contact-requests/<id>/approve
    POST   /admin/contact-requests/<id>/reject

Every student id is checked against the caller's scope on the server; anything
outside it answers 404.
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from middleware.rate_limit import rate_limit_user
from services import contact_service, feedback_service, portal_service
from services.admin_common import query_text
from services.permissions import ADMIN_ROLES, PORTAL_ROLES, STAFF_ROLES, Permission
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

bp = Blueprint("portal", __name__, url_prefix="/portal")
staff_bp = Blueprint("staff_queries", __name__, url_prefix="/staff/queries")
admin_bp = Blueprint("admin_contact", __name__, url_prefix="/admin/contact-requests")


def _optional_uuid(name: str) -> str | None:
    raw = request.args.get(name)
    return uuid_param(raw) if raw else None


# ------------------------------------------------------------------ portal


@bp.get("/dashboard")
@require_auth(roles=PORTAL_ROLES)
def dashboard():  # type: ignore[no-untyped-def]
    return success_response(portal_service.dashboard(current_user(), _optional_uuid("student_id")))


@bp.get("/students")
@require_auth(Permission.STUDENTS_READ, roles=PORTAL_ROLES)
def students():  # type: ignore[no-untyped-def]
    return success_response(portal_service.portal_students(current_user()))


@bp.get("/profile")
@require_auth(roles=PORTAL_ROLES)
def profile():  # type: ignore[no-untyped-def]
    return success_response(contact_service.my_profile(current_user()))


@bp.patch("/profile")
@require_auth(roles=PORTAL_ROLES)
@rate_limit_user("10 per minute", "portal-profile")
def update_profile():  # type: ignore[no-untyped-def]
    return success_response(contact_service.update_profile(current_user(), json_body()))


@bp.post("/profile/email-request")
@require_auth(roles=PORTAL_ROLES)
@rate_limit_user("5 per hour", "portal-email-request")
def request_email_change():  # type: ignore[no-untyped-def]
    return success_response(
        contact_service.request_email_change(current_user(), json_body()), status=201
    )


@bp.delete("/profile/email-request")
@require_auth(roles=PORTAL_ROLES)
def withdraw_email_change():  # type: ignore[no-untyped-def]
    return success_response(contact_service.withdraw_email_change(current_user()))


@bp.post("/profile/corrections")
@require_auth(roles=PORTAL_ROLES)
@rate_limit_user("10 per hour", "portal-correction")
def request_correction():  # type: ignore[no-untyped-def]
    return success_response(
        contact_service.request_correction(current_user(), json_body()), status=201
    )


@bp.delete("/profile/corrections/<request_id>")
@require_auth(roles=PORTAL_ROLES)
def withdraw_correction(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        contact_service.withdraw_correction(current_user(), uuid_param(request_id))
    )


@bp.get("/queries")
@require_auth(Permission.FEEDBACK_READ, roles=PORTAL_ROLES)
def my_queries():  # type: ignore[no-untyped-def]
    return success_response(feedback_service.my_queries(current_user()))


@bp.post("/queries")
@require_auth(Permission.FEEDBACK_CREATE, roles=PORTAL_ROLES)
@rate_limit_user("5 per minute;30 per day", "portal-query")
def submit_query():  # type: ignore[no-untyped-def]
    return success_response(feedback_service.submit(current_user(), json_body()), status=201)


@bp.get("/queries/<query_id>")
@require_auth(Permission.FEEDBACK_READ, roles=PORTAL_ROLES)
def my_query(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(feedback_service.my_query(current_user(), uuid_param(query_id)))


@bp.post("/queries/<query_id>/close")
@require_auth(Permission.FEEDBACK_READ, roles=PORTAL_ROLES)
def close_query(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(feedback_service.close_own(current_user(), uuid_param(query_id)))


@bp.post("/queries/<query_id>/messages")
@require_auth(Permission.FEEDBACK_CREATE, roles=PORTAL_ROLES)
@rate_limit_user("10 per minute;60 per day", "portal-query-message")
def query_follow_up(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        feedback_service.follow_up(current_user(), uuid_param(query_id), json_body()),
        status=201,
    )


@bp.post("/queries/<query_id>/attachments")
@require_auth(Permission.FEEDBACK_CREATE, roles=PORTAL_ROLES)
@rate_limit_user("10 per minute;30 per day", "portal-query-file")
def query_attachment(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        feedback_service.add_attachment(current_user(), uuid_param(query_id)), status=201
    )


@bp.get("/queries/attachments/<attachment_id>/file")
@require_auth(Permission.FEEDBACK_READ, roles=PORTAL_ROLES)
def query_attachment_file(attachment_id: str):  # type: ignore[no-untyped-def]
    return feedback_service.attachment_file(current_user(), uuid_param(attachment_id), staff=False)


# ------------------------------------------------------------------ staff queries


@staff_bp.get("")
@require_auth(Permission.FEEDBACK_READ, Permission.FEEDBACK_RESPOND, roles=STAFF_ROLES)
def staff_list():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = feedback_service.staff_list(
        current_user(),
        status=request.args.get("status") or None,
        category=request.args.get("category") or None,
        assigned=request.args.get("assigned") or None,
        q=query_text(),
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@staff_bp.get("/options")
@require_auth(Permission.FEEDBACK_READ, roles=ADMIN_ROLES)
def staff_options():  # type: ignore[no-untyped-def]
    return success_response(feedback_service.staff_options(current_user()))


@staff_bp.get("/<query_id>")
@require_auth(Permission.FEEDBACK_READ, Permission.FEEDBACK_RESPOND, roles=STAFF_ROLES)
def staff_get(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(feedback_service.staff_get(current_user(), uuid_param(query_id)))


@staff_bp.get("/attachments/<attachment_id>/file")
@require_auth(Permission.FEEDBACK_READ, Permission.FEEDBACK_RESPOND, roles=STAFF_ROLES)
def staff_attachment_file(attachment_id: str):  # type: ignore[no-untyped-def]
    return feedback_service.attachment_file(current_user(), uuid_param(attachment_id), staff=True)


@staff_bp.post("/<query_id>/assign")
@require_auth(Permission.FEEDBACK_RESPOND, roles=ADMIN_ROLES)
def assign(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        feedback_service.assign(current_user(), uuid_param(query_id), json_body())
    )


@staff_bp.post("/<query_id>/respond")
@require_auth(Permission.FEEDBACK_RESPOND, roles=STAFF_ROLES)
def respond(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        feedback_service.respond(current_user(), uuid_param(query_id), json_body())
    )


@staff_bp.post("/<query_id>/notes")
@require_auth(Permission.FEEDBACK_RESPOND, roles=STAFF_ROLES)
def add_note(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        feedback_service.add_note(current_user(), uuid_param(query_id), json_body())
    )


@staff_bp.post("/<query_id>/status")
@require_auth(Permission.FEEDBACK_RESPOND, roles=ADMIN_ROLES)
def set_status(query_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        feedback_service.set_status(current_user(), uuid_param(query_id), json_body())
    )


# ------------------------------------------------------------------ contact requests


@admin_bp.get("")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def contact_requests():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = contact_service.list_requests(
        current_user(),
        status=request.args.get("status") or None,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@admin_bp.post("/<request_id>/approve")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def approve(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        contact_service.approve(current_user(), uuid_param(request_id), json_body())
    )


@admin_bp.post("/<request_id>/reject")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def reject(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        contact_service.reject(current_user(), uuid_param(request_id), json_body())
    )
