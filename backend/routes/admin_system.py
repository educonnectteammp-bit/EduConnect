"""Dashboard, college information, settings, roles, audit log and search.

GET    /admin/dashboard                       live statistics
GET    /admin/institution                     college information + settings (+ schema)
PATCH  /admin/institution                     college information
PATCH  /admin/institution/settings            institution-wide settings
GET    /admin/institutions                    super admin: every institution
POST   /admin/institutions                    super admin: create an institution
GET    /admin/roles                           role -> permission matrix, grantable extras
GET    /admin/users/<profile_id>/permissions  per-person grants
PUT    /admin/users/<profile_id>/permissions  {"permissions": [...]} replaces the grants
GET    /admin/audit-logs                      ?action=&outcome=&entity_type=&actor_id=&from=&to=&q=
GET    /admin/audit-logs/facets               distinct actions / entity types for filters
GET    /admin/search                          ?q= students, teachers and parents
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from services import admin_misc_service, dashboard_service, institution_service
from services.admin_common import query_text
from services.permissions import ADMIN_ROLES, Permission, Role
from utils.errors import ValidationError
from utils.responses import success_response
from utils.validation import Errors, date_field, json_body, pagination, uuid_param

bp = Blueprint("admin_system", __name__, url_prefix="/admin")


@bp.get("/dashboard")
@require_auth(Permission.REPORTS_READ, roles=ADMIN_ROLES)
def dashboard():  # type: ignore[no-untyped-def]
    return success_response(dashboard_service.dashboard(current_user()))


@bp.get("/institution")
@require_auth(Permission.INSTITUTIONS_READ, roles=ADMIN_ROLES)
def get_institution():  # type: ignore[no-untyped-def]
    return success_response(institution_service.get_institution(current_user()))


@bp.patch("/institution")
@require_auth(Permission.ACADEMICS_MANAGE, roles=ADMIN_ROLES)
def update_institution():  # type: ignore[no-untyped-def]
    return success_response(institution_service.update_institution(current_user(), json_body()))


@bp.patch("/institution/settings")
@require_auth(Permission.ACADEMICS_MANAGE, roles=ADMIN_ROLES)
def update_settings():  # type: ignore[no-untyped-def]
    return success_response(institution_service.update_settings(current_user(), json_body()))


@bp.get("/institutions")
@require_auth(Permission.INSTITUTIONS_MANAGE, roles={Role.SUPER_ADMIN})
def list_institutions():  # type: ignore[no-untyped-def]
    return success_response(institution_service.list_institutions(current_user()))


@bp.post("/institutions")
@require_auth(Permission.INSTITUTIONS_MANAGE, roles={Role.SUPER_ADMIN})
def create_institution():  # type: ignore[no-untyped-def]
    return success_response(
        institution_service.create_institution(current_user(), json_body()), status=201
    )


@bp.get("/roles")
@require_auth(Permission.USERS_READ, roles=ADMIN_ROLES)
def roles():  # type: ignore[no-untyped-def]
    return success_response(admin_misc_service.roles())


@bp.get("/users/<profile_id>/permissions")
@require_auth(Permission.USERS_READ, roles=ADMIN_ROLES)
def get_grants(profile_id: str):  # type: ignore[no-untyped-def]
    return success_response(admin_misc_service.get_grants(current_user(), uuid_param(profile_id)))


@bp.put("/users/<profile_id>/permissions")
@require_auth(Permission.USERS_MANAGE, roles=ADMIN_ROLES)
def set_grants(profile_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        admin_misc_service.set_grants(current_user(), uuid_param(profile_id), json_body())
    )


@bp.get("/audit-logs")
@require_auth(Permission.AUDIT_READ, roles=ADMIN_ROLES)
def audit_logs():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    errors = Errors()
    args = dict(request.args)
    date_from = date_field(args, "from", errors, required=False)
    date_to = date_field(args, "to", errors, required=False)
    outcome = request.args.get("outcome") or None
    if outcome is not None and outcome not in admin_misc_service.OUTCOMES:
        errors.add("outcome", "Use success, denied or failure.")
    if date_from and date_to and date_to < date_from:
        errors.add("to", "Must be on or after the start date.")
    errors.raise_if_any()
    actor = request.args.get("actor_id")
    fmt = (request.args.get("format") or "json").lower()
    if fmt not in ("json", "csv", "pdf"):
        raise ValidationError(details={"format": ["Use json, csv or pdf."]})
    if fmt != "json":
        # Export (Phase 10): the first 5000 entries matching the same filters.
        page, page_size = 1, 5000
    rows, meta = admin_misc_service.list_audit_logs(
        current_user(),
        action=(request.args.get("action") or "").strip()[:100] or None,
        outcome=outcome,
        entity_type=(request.args.get("entity_type") or "").strip()[:60] or None,
        actor_id=uuid_param(actor) if actor else None,
        date_from=date_from,
        date_to=date_to,
        query=query_text(),
        page=page,
        page_size=page_size,
    )
    if fmt != "json":
        return admin_misc_service.export_audit_logs(current_user(), rows, meta, fmt, dict(args))
    return success_response(rows, meta=meta)


@bp.get("/audit-logs/facets")
@require_auth(Permission.AUDIT_READ, roles=ADMIN_ROLES)
def audit_facets():  # type: ignore[no-untyped-def]
    return success_response(admin_misc_service.audit_facets(current_user()))


@bp.get("/search")
@require_auth(Permission.STUDENTS_READ, roles=ADMIN_ROLES)
def search():  # type: ignore[no-untyped-def]
    query = query_text()
    if query is None or len(query) < 2:
        raise ValidationError(details={"q": ["Type at least 2 characters."]})
    return success_response(admin_misc_service.search(current_user(), query))
