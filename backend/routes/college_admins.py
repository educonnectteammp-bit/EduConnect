"""College administrators, for the super admin only (A-214).

GET    /admin/administrators                 ?institution_id=&status=&q=&page=&page_size=
                                             status: active, invited, disabled, removed
POST   /admin/administrators                 {institution_id, full_name, email, phone?,
                                              designation?}; emails a set-password link
PATCH  /admin/administrators/<id>            {full_name?, email?, phone?, designation?}
POST   /admin/administrators/<id>/invite     resend the set-password email
POST   /admin/administrators/<id>/remove     {reason?}; ends access, keeps the history
POST   /admin/administrators/<id>/restore    undoes a removal
POST   /admin/administrators/<id>/replace    {full_name, email, phone?, designation?,
                                              reason?}; the new person takes over

Deactivate and activate: POST /admin/users/<id>/deactivate and /activate.
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from services import college_admin_service
from services.admin_common import query_text
from services.permissions import Permission, Role
from utils.errors import ValidationError
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

bp = Blueprint("college_admins", __name__, url_prefix="/admin/administrators")

_super_admin = require_auth(Permission.USERS_MANAGE_ADMINS, roles={Role.SUPER_ADMIN})


@bp.get("")
@_super_admin
def list_admins():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    status = request.args.get("status") or None
    if status is not None and status not in college_admin_service.STATUSES:
        raise ValidationError(
            details={"status": [f"Use one of: {', '.join(college_admin_service.STATUSES)}."]}
        )
    institution = request.args.get("institution_id") or None
    rows, meta = college_admin_service.list_admins(
        institution_id=uuid_param(institution) if institution else None,
        status=status,
        query=query_text(),
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.post("")
@_super_admin
def create_admin():  # type: ignore[no-untyped-def]
    return success_response(
        college_admin_service.create_admin(current_user(), json_body()), status=201
    )


@bp.patch("/<admin_id>")
@_super_admin
def update_admin(admin_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        college_admin_service.update_admin(current_user(), uuid_param(admin_id), json_body())
    )


@bp.post("/<admin_id>/invite")
@_super_admin
def resend_invite(admin_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        college_admin_service.resend_invite(current_user(), uuid_param(admin_id))
    )


@bp.post("/<admin_id>/remove")
@_super_admin
def remove_admin(admin_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        college_admin_service.remove_admin(current_user(), uuid_param(admin_id), json_body())
    )


@bp.post("/<admin_id>/restore")
@_super_admin
def restore_admin(admin_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        college_admin_service.restore_admin(current_user(), uuid_param(admin_id))
    )


@bp.post("/<admin_id>/replace")
@_super_admin
def replace_admin(admin_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        college_admin_service.replace_admin(current_user(), uuid_param(admin_id), json_body()),
        status=201,
    )
