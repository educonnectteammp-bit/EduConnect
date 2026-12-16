"""Self sign-up, parent link codes and the approval queues (ADR-055).

Public
  GET    /auth/signup/colleges               colleges taking applications (name, departments)
  POST   /auth/signup                        create the account and sign in at once
                                              (201 tokens + user; 422 when the email or
                                              mobile is already used)
  POST   /auth/student|teacher|parent/register  the same, with the role in the path
Students and parents (signed in)
  GET    /me/link-code                       the student's 6-digit parent link code
  POST   /me/link-code/regenerate            a new code; the old one stops working
                                              (429 after 5 in a day)
  GET    /me/guardians                       the student's guardians and removal requests
  POST   /me/guardians/<parent_id>/removal-request  {reason} ask the college to remove one
  DELETE /me/guardian-removals/<id>          withdraw a waiting removal request
  GET    /me/link-requests                   the parent's link requests
  POST   /me/link-requests                   {code | admission_no, relationship}
  DELETE /me/link-requests/<id>              withdraw a pending request
  POST   /me/signup/reply                    {message} answer the college's question
Approvers (signups.approve)
  GET    /admin/signup-requests              ?status=pending|approved|rejected|needs_info
                                              &role=&page=
  GET    /admin/signup-requests/summary      pending counts for the badge
  GET    /admin/signup-requests/<id>
  POST   /admin/signup-requests/<id>/approve {student_id} | {parent_id?} | {employee_no?, ...}
  POST   /admin/signup-requests/<id>/reject  {reason?}
  POST   /admin/signup-requests/<id>/request-info  {message}
  GET    /admin/link-requests                ?status=&page=
  POST   /admin/link-requests/<id>/approve   {is_primary?, receives_notifications?}
  POST   /admin/link-requests/<id>/reject    {reason?}
  GET    /admin/guardian-removals            ?status=&page=
  POST   /admin/guardian-removals/<id>/approve  {note?} removes the link
  POST   /admin/guardian-removals/<id>/reject   {note?}
College admins
  GET    /admin/signup-settings
  PUT    /admin/signup-settings              {signup_enabled?, verification_auto_reminders?,
                                              verification_*_hours?, verification_max_reminders?,
                                              link_code_hours?}
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, public, require_auth
from middleware.rate_limit import client_ip, get_rate_limiter, rate_limit, rate_limit_user
from routes.auth import APPS
from services import (
    auth_service,
    email_verification_service,
    guardian_service,
    link_code_service,
    signup_service,
)
from services.permissions import ADMIN_ROLES, Permission, Role, can_sign_in_to
from utils.errors import ForbiddenError, NotFoundError, ValidationError
from utils.responses import success_response
from utils.validation import Errors, choice_field, json_body, pagination, uuid_param

bp = Blueprint("signup", __name__)

REQUEST_STATUSES = ("pending", "approved", "rejected", "needs_info")
LINK_STATUSES = ("pending", "approved", "rejected", "withdrawn")
ROLE_FILTERS = {"student": "STUDENT", "parent": "PARENT", "teacher": "TEACHER"}


def _status(allowed: tuple[str, ...]) -> str:
    value = request.args.get("status") or "pending"
    if value not in allowed:
        raise ValidationError(details={"status": [f"Use one of: {', '.join(allowed)}."]})
    return value


# ------------------------------------------------------------------ public


@bp.get("/auth/signup/colleges")
@public
@rate_limit("60 per minute;600 per hour", "signup-colleges")
def signup_colleges():  # type: ignore[no-untyped-def]
    return success_response(signup_service.open_colleges())


def _create_and_sign_in(body: dict[str, object]):  # type: ignore[no-untyped-def]
    """Create the account and sign the person in at once (design v3). `app` is where they
    will use it: portal (students, parents), staff (teachers on the web) or mobile."""
    errors = Errors()
    app = choice_field(body, "app", APPS, errors, default="portal")
    role = body.get("role")
    if role in ROLE_FILTERS and app and not can_sign_in_to(ROLE_FILTERS[str(role)], app):
        errors.add("app", "Teachers use the staff app or the mobile app.")
    errors.raise_if_any()
    email = str(body.get("email") or "").strip().lower()[:254]
    if email:
        get_rate_limiter().check("6 per day", "signup-email", email)
    created = signup_service.apply(dict(body))
    try:
        session = auth_service.login(created["email"], str(body.get("password") or ""), str(app))
    except ForbiddenError as exc:
        if exc.code != "email_not_confirmed":
            raise
        # The Supabase project will not sign in an unconfirmed email (register A-176):
        # the account exists, so send the link and ask the person to use it first.
        email_verification_service.send_link_for_new_account(created["email"])
        return success_response(
            {
                "message": "Account Created Successfully! Open the link we emailed you to "
                "verify your email, then log in.",
                "email": created["email"],
                "email_verification_required": True,
            },
            status=201,
        )
    return success_response({**session, "message": created["message"]}, status=201)


@bp.post("/auth/signup")
@public
# Generous per IP: a whole class may apply from the college Wi-Fi (one address).
@rate_limit("20 per hour;100 per day", "signup")
def signup():  # type: ignore[no-untyped-def]
    return _create_and_sign_in(json_body())


@bp.post("/auth/<role>/register")
@public
@rate_limit("20 per hour;100 per day", "signup")
def register(role: str):  # type: ignore[no-untyped-def]
    """Role-specific names for the same form (spec v3): /auth/student/register, ..."""
    if role not in ROLE_FILTERS:
        raise NotFoundError()
    return _create_and_sign_in({**json_body(), "role": role})


@bp.post("/me/signup/reply")
@require_auth(pending_ok=True)
@rate_limit_user("10 per hour", "signup_reply")
def reply_to_college():  # type: ignore[no-untyped-def]
    """A pending applicant answers "The college needs more information"."""
    return success_response(signup_service.reply(current_user(), json_body()))


# ------------------------------------------------------- students, parents


@bp.get("/me/link-code")
@require_auth(roles=(Role.STUDENT,))
def link_code():  # type: ignore[no-untyped-def]
    return success_response(link_code_service.my_code(current_user()))


@bp.post("/me/link-code/regenerate")
@require_auth(roles=(Role.STUDENT,))
@rate_limit_user("5 per hour", "link-code-regenerate")
def regenerate_link_code():  # type: ignore[no-untyped-def]
    return success_response(link_code_service.regenerate(current_user()))


@bp.get("/me/guardians")
@require_auth(roles=(Role.STUDENT,))
def my_guardians():  # type: ignore[no-untyped-def]
    return success_response(guardian_service.my_guardians(current_user()))


@bp.post("/me/guardians/<parent_id>/removal-request")
@require_auth(roles=(Role.STUDENT,))
@rate_limit_user("10 per day", "guardian-removal")
def request_guardian_removal(parent_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        guardian_service.request_removal(current_user(), uuid_param(parent_id), json_body()),
        status=201,
    )


@bp.delete("/me/guardian-removals/<request_id>")
@require_auth(roles=(Role.STUDENT,))
def withdraw_guardian_removal(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        guardian_service.withdraw_removal(current_user(), uuid_param(request_id))
    )


@bp.get("/me/link-requests")
@require_auth(roles=(Role.PARENT,), pending_ok=True)
def my_link_requests():  # type: ignore[no-untyped-def]
    return success_response(link_code_service.my_requests(current_user()))


@bp.post("/me/link-requests")
@require_auth(roles=(Role.PARENT,), pending_ok=True)
@rate_limit_user("10 per hour", "link-request")
def submit_link_request():  # type: ignore[no-untyped-def]
    get_rate_limiter().check("20 per hour", "link-request-ip", client_ip())
    return success_response(link_code_service.submit(current_user(), json_body()), status=201)


@bp.delete("/me/link-requests/<request_id>")
@require_auth(roles=(Role.PARENT,), pending_ok=True)
def withdraw_link_request(request_id: str):  # type: ignore[no-untyped-def]
    link_code_service.withdraw(current_user(), uuid_param(request_id))
    return success_response({"withdrawn": True})


# --------------------------------------------------------------- approvers


@bp.get("/admin/signup-requests")
@require_auth(Permission.SIGNUPS_APPROVE)
def list_signup_requests():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    role = request.args.get("role") or None
    if role is not None and role not in ROLE_FILTERS:
        raise ValidationError(details={"role": ["Use student, parent or teacher."]})
    rows, meta = signup_service.list_requests(
        current_user(),
        status=_status(REQUEST_STATUSES),
        role=ROLE_FILTERS[role] if role else None,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.get("/admin/signup-requests/summary")
@require_auth(Permission.SIGNUPS_APPROVE)
def signup_summary():  # type: ignore[no-untyped-def]
    return success_response(signup_service.summary(current_user()))


@bp.get("/admin/signup-requests/<request_id>")
@require_auth(Permission.SIGNUPS_APPROVE)
def get_signup_request(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(signup_service.get_request(current_user(), uuid_param(request_id)))


@bp.post("/admin/signup-requests/<request_id>/approve")
@require_auth(Permission.SIGNUPS_APPROVE)
def approve_signup(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        signup_service.approve(current_user(), uuid_param(request_id), json_body())
    )


@bp.post("/admin/signup-requests/<request_id>/reject")
@require_auth(Permission.SIGNUPS_APPROVE)
def reject_signup(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        signup_service.reject(current_user(), uuid_param(request_id), json_body())
    )


@bp.post("/admin/signup-requests/<request_id>/request-info")
@require_auth(Permission.SIGNUPS_APPROVE)
def request_signup_info(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        signup_service.request_info(current_user(), uuid_param(request_id), json_body())
    )


@bp.get("/admin/link-requests")
@require_auth(Permission.SIGNUPS_APPROVE)
def list_link_requests():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = link_code_service.list_links(
        current_user(), status=_status(LINK_STATUSES), page=page, page_size=page_size
    )
    return success_response(rows, meta=meta)


@bp.post("/admin/link-requests/<request_id>/approve")
@require_auth(Permission.SIGNUPS_APPROVE)
def approve_link_request(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        link_code_service.approve_link(current_user(), uuid_param(request_id), json_body())
    )


@bp.post("/admin/link-requests/<request_id>/reject")
@require_auth(Permission.SIGNUPS_APPROVE)
def reject_link_request(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        link_code_service.reject_link(current_user(), uuid_param(request_id), json_body())
    )


# ----------------------------------------------------------- college admins


@bp.get("/admin/guardian-removals")
@require_auth(Permission.SIGNUPS_APPROVE)
def list_guardian_removals():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = guardian_service.list_removals(
        current_user(), status=_status(guardian_service.STATUSES), page=page, page_size=page_size
    )
    return success_response(rows, meta=meta)


@bp.post("/admin/guardian-removals/<request_id>/approve")
@require_auth(Permission.SIGNUPS_APPROVE)
def approve_guardian_removal(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        guardian_service.decide(current_user(), uuid_param(request_id), True, json_body())
    )


@bp.post("/admin/guardian-removals/<request_id>/reject")
@require_auth(Permission.SIGNUPS_APPROVE)
def reject_guardian_removal(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        guardian_service.decide(current_user(), uuid_param(request_id), False, json_body())
    )


@bp.get("/admin/signup-settings")
@require_auth(Permission.SIGNUPS_APPROVE)
def get_signup_settings():  # type: ignore[no-untyped-def]
    return success_response(signup_service.get_settings(current_user()))


@bp.put("/admin/signup-settings")
@require_auth(Permission.USERS_MANAGE, roles=ADMIN_ROLES)
def update_signup_settings():  # type: ignore[no-untyped-def]
    return success_response(signup_service.update_settings(current_user(), json_body()))
