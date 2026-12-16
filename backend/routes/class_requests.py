"""Students choose their class, admins confirm (A-195); see
services/enrollment_request_service.py for the rules.

  GET    /me/class                             state, current class, request, choices
  POST   /me/class-request                     {semester_id, division_id, roll_no}
  DELETE /me/class-request                     withdraw the pending request
  GET    /admin/class-requests                 ?status=pending|approved|rejected|withdrawn
  POST   /admin/class-requests/<id>/approve    {semester_id?, division_id?, roll_no?}
  POST   /admin/class-requests/<id>/reject     {reason?}
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from middleware.rate_limit import rate_limit_user
from services import enrollment_request_service as service
from services.permissions import ADMIN_ROLES, Permission, Role
from utils.responses import success_response
from utils.validation import json_body, uuid_param

bp = Blueprint("class_requests", __name__)


@bp.get("/me/class")
@require_auth(roles=(Role.STUDENT,))
def my_class():  # type: ignore[no-untyped-def]
    return success_response(service.my_class(current_user()))


@bp.post("/me/class-request")
@require_auth(roles=(Role.STUDENT,))
@rate_limit_user("10 per hour", "class-request")
def submit_class_request():  # type: ignore[no-untyped-def]
    return success_response(service.submit(current_user(), json_body()), status=201)


@bp.delete("/me/class-request")
@require_auth(roles=(Role.STUDENT,))
def withdraw_class_request():  # type: ignore[no-untyped-def]
    return success_response(service.withdraw(current_user()))


@bp.get("/admin/class-requests")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def list_class_requests():  # type: ignore[no-untyped-def]
    status = service.parse_status(request.args.get("status"))
    return success_response(service.list_requests(current_user(), status))


@bp.post("/admin/class-requests/<request_id>/approve")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def approve_class_request(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(service.approve(current_user(), uuid_param(request_id), json_body()))


@bp.post("/admin/class-requests/<request_id>/reject")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def reject_class_request(request_id: str):  # type: ignore[no-untyped-def]
    return success_response(service.reject(current_user(), uuid_param(request_id), json_body()))
