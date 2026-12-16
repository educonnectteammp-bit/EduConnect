"""Account Management: email, identity and approval status of every account, and
email verification reminders (design v3). College admins see their own college only.

GET  /admin/accounts                        ?role=&email=verified|unverified
                                             &approval=pending|approved|rejected|needs_info
                                             &status=&q=&since=&until=&institution_id=&page=
GET  /admin/accounts/unverified             the same with email=unverified
GET  /admin/accounts/verification-summary   ?since=&until=&institution_id= counts by role
POST /admin/accounts/<id>/send-verification-reminder   (also the Retry after a failure)
GET  /admin/accounts/<id>/reminder-history
"""

from __future__ import annotations

from datetime import date
from typing import Any

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from middleware.rate_limit import get_rate_limiter
from services import email_verification_service
from services.permissions import ADMIN_ROLES, Permission
from utils.errors import ValidationError
from utils.responses import success_response
from utils.validation import pagination, uuid_param

bp = Blueprint("admin_accounts", __name__, url_prefix="/admin/accounts")

ROLES = ("STUDENT", "PARENT", "TEACHER", "COLLEGE_ADMIN")
EMAIL = ("verified", "unverified")
APPROVAL = ("pending", "approved", "rejected", "needs_info")
STATUSES = ("invited", "active", "disabled", "pending", "rejected")


def _choice(name: str, allowed: tuple[str, ...], errors: dict[str, list[str]]) -> str | None:
    value = (request.args.get(name) or "").strip()
    if not value:
        return None
    if name == "role":
        value = value.upper()
    if value not in allowed:
        errors[name] = [f"Use one of: {', '.join(allowed)}."]
        return None
    return value


def _date(name: str, errors: dict[str, list[str]]) -> str | None:
    value = (request.args.get(name) or "").strip()
    if not value:
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        errors[name] = ["Use a date like 2026-12-14."]
        return None


def _filters(**fixed: str) -> dict[str, Any]:
    errors: dict[str, list[str]] = {}
    institution = request.args.get("institution_id") or None
    filters = {
        "role": _choice("role", ROLES, errors),
        "email": _choice("email", EMAIL, errors),
        "approval": _choice("approval", APPROVAL, errors),
        "status": _choice("status", STATUSES, errors),
        "since": _date("since", errors),
        "until": _date("until", errors),
        "q": (request.args.get("q") or "").strip()[:100] or None,
        "institution": uuid_param(institution) if institution else None,
        **fixed,
    }
    if errors:
        raise ValidationError(details=errors)
    return filters


def _list(**fixed: str):  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, total = email_verification_service.list_accounts(
        current_user(), _filters(**fixed), page, page_size
    )
    return success_response(rows, meta={"page": page, "page_size": page_size, "total": total})


@bp.get("")
@require_auth(Permission.USERS_READ, roles=ADMIN_ROLES)
def list_accounts():  # type: ignore[no-untyped-def]
    return _list()


@bp.get("/unverified")
@require_auth(Permission.USERS_READ, roles=ADMIN_ROLES)
def list_unverified():  # type: ignore[no-untyped-def]
    return _list(email="unverified")


@bp.get("/verification-summary")
@require_auth(Permission.USERS_READ, roles=ADMIN_ROLES)
def verification_summary():  # type: ignore[no-untyped-def]
    return success_response(email_verification_service.summary(current_user(), _filters()))


@bp.post("/<profile_id>/send-verification-reminder")
@require_auth(Permission.USERS_MANAGE, roles=ADMIN_ROLES)
def send_reminder(profile_id: str):  # type: ignore[no-untyped-def]
    user = current_user()
    # Backstop against a runaway loop; the per-account cap and cooldown are the real limits.
    get_rate_limiter().check("60 per hour", "verification-reminder", user.profile_id)
    return success_response(email_verification_service.send_reminder(user, uuid_param(profile_id)))


@bp.get("/<profile_id>/reminder-history")
@require_auth(Permission.USERS_READ, roles=ADMIN_ROLES)
def reminder_history(profile_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        email_verification_service.reminder_history(current_user(), uuid_param(profile_id))
    )
