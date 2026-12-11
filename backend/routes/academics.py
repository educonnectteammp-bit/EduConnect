"""Academic structure administration.

GET    /admin/academics/options                     dropdown data for admin forms
GET    /admin/academics/<resource>                  ?q=&sort=&page=&page_size=&<filter>=
POST   /admin/academics/<resource>
GET    /admin/academics/<resource>/<id>
PATCH  /admin/academics/<resource>/<id>
DELETE /admin/academics/<resource>/<id>             409 in_use when still referenced

<resource>: departments | courses | academic-years | semesters | divisions | subjects
Reading needs academics.read and an admin role (teachers read structure through their
own endpoints); changing needs academics.manage.
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from services import academics_service
from services.admin_common import query_text
from services.permissions import ADMIN_ROLES, Permission
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

bp = Blueprint("academics", __name__, url_prefix="/admin/academics")


@bp.get("/options")
@require_auth(Permission.ACADEMICS_READ, roles=ADMIN_ROLES)
def options():  # type: ignore[no-untyped-def]
    return success_response(academics_service.options(current_user()))


@bp.get("/<resource>")
@require_auth(Permission.ACADEMICS_READ, roles=ADMIN_ROLES)
def list_rows(resource: str):  # type: ignore[no-untyped-def]
    spec = academics_service.spec_for(resource)
    page, page_size = pagination()
    filters = {
        name: uuid_param(value) for name in spec.filters if (value := request.args.get(name))
    }
    rows, meta = academics_service.list_rows(
        current_user(),
        resource,
        query=query_text(),
        filters=filters,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.post("/<resource>")
@require_auth(Permission.ACADEMICS_MANAGE, roles=ADMIN_ROLES)
def create(resource: str):  # type: ignore[no-untyped-def]
    row = academics_service.create_row(current_user(), resource, json_body())
    return success_response(row, status=201)


@bp.get("/<resource>/<row_id>")
@require_auth(Permission.ACADEMICS_READ, roles=ADMIN_ROLES)
def get(resource: str, row_id: str):  # type: ignore[no-untyped-def]
    return success_response(academics_service.get_row(current_user(), resource, uuid_param(row_id)))


@bp.patch("/<resource>/<row_id>")
@require_auth(Permission.ACADEMICS_MANAGE, roles=ADMIN_ROLES)
def update(resource: str, row_id: str):  # type: ignore[no-untyped-def]
    row = academics_service.update_row(current_user(), resource, uuid_param(row_id), json_body())
    return success_response(row)


@bp.delete("/<resource>/<row_id>")
@require_auth(Permission.ACADEMICS_MANAGE, roles=ADMIN_ROLES)
def delete(resource: str, row_id: str):  # type: ignore[no-untyped-def]
    academics_service.delete_row(current_user(), resource, uuid_param(row_id))
    return success_response({"deleted": True})
