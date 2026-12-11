"""User administration.

GET  /admin/users                     ?role=&status=&q=&institution_id=&page=&page_size=
POST /admin/users/<id>/deactivate     {"reason": "..."}
POST /admin/users/<id>/activate
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from services import user_admin_service
from services.permissions import Permission, Role
from utils.responses import success_response
from utils.validation import Errors, json_body, pagination, string_field, uuid_param

bp = Blueprint("admin_users", __name__, url_prefix="/admin/users")

ROLES = tuple(r.value for r in Role)
STATUSES = ("invited", "active", "disabled")


@bp.get("")
@require_auth(Permission.USERS_READ)
def list_users():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    errors = Errors()
    role = request.args.get("role") or None
    status = request.args.get("status") or None
    institution_id = request.args.get("institution_id") or None
    if role is not None and role not in ROLES:
        errors.add("role", f"Must be one of: {', '.join(ROLES)}.")
    if status is not None and status not in STATUSES:
        errors.add("status", f"Must be one of: {', '.join(STATUSES)}.")
    query = (request.args.get("q") or "").strip()[:100] or None
    errors.raise_if_any()
    users, total = user_admin_service.list_users(
        current_user(),
        role=role,
        status=status,
        query=query,
        institution_id=uuid_param(institution_id) if institution_id else None,
        page=page,
        page_size=page_size,
    )
    return success_response(users, meta={"page": page, "page_size": page_size, "total": total})


@bp.post("/<user_id>/deactivate")
@require_auth(Permission.USERS_MANAGE)
def deactivate(user_id: str):  # type: ignore[no-untyped-def]
    errors = Errors()
    reason = string_field(json_body(), "reason", errors, required=False, max_length=500)
    errors.raise_if_any()
    user = user_admin_service.set_active(
        current_user(), uuid_param(user_id), active=False, reason=reason
    )
    return success_response(user)


@bp.post("/<user_id>/activate")
@require_auth(Permission.USERS_MANAGE)
def activate(user_id: str):  # type: ignore[no-untyped-def]
    user = user_admin_service.set_active(
        current_user(), uuid_param(user_id), active=True, reason=None
    )
    return success_response(user)
