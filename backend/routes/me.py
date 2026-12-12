"""GET /me: the signed-in user's profile, role, institution and permissions.

The frontends use `permissions` to decide what to show. The API never trusts it
back: every endpoint re-checks permissions and scope.
"""

from __future__ import annotations

from flask import Blueprint, current_app, request

from middleware.auth import current_user, require_auth
from middleware.rate_limit import rate_limit_user
from services import admin_misc_service, auth_service, push_devices
from services.notifications import preferences
from services.permissions import Permission
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

bp = Blueprint("me", __name__, url_prefix="/me")


@bp.get("")
@require_auth()
def me():  # type: ignore[no-untyped-def]
    user = current_user()
    with current_app.extensions["database"].connection() as conn:
        payload = auth_service.me_payload(conn, user.profile_id)
    payload["session_id"] = user.session_id
    return success_response(payload)


# ------------------------------------------------------------ notifications
# GET  /me/notifications            ?unread=true&page=&page_size=   (meta.unread = count)
# POST /me/notifications/<id>/read
# POST /me/notifications/read-all


@bp.get("/notifications")
@require_auth()
def my_notifications():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    unread = (request.args.get("unread") or "").lower() in ("true", "1")
    rows, meta = admin_misc_service.my_notifications(
        current_user(), unread_only=unread, page=page, page_size=page_size
    )
    return success_response(rows, meta=meta)


@bp.post("/notifications/<recipient_id>/read")
@require_auth()
def mark_notification_read(recipient_id: str):  # type: ignore[no-untyped-def]
    admin_misc_service.mark_read(current_user(), uuid_param(recipient_id))
    return success_response({"read": True})


@bp.post("/notifications/read-all")
@require_auth()
def mark_all_notifications_read():  # type: ignore[no-untyped-def]
    return success_response({"updated": admin_misc_service.mark_read(current_user(), None)})


# ------------------------------------------------------------ message preferences
# GET /me/notification-preferences   email categories, WhatsApp number and consent
# PUT /me/notification-preferences   {email: {category: bool}, whatsapp: {category: bool},
#                                     whatsapp_consent: bool}   (guardians only for WhatsApp)


@bp.get("/notification-preferences")
@require_auth(Permission.NOTIFICATIONS_READ)
def my_notification_preferences():  # type: ignore[no-untyped-def]
    return success_response(preferences.my_preferences(current_user()))


@bp.put("/notification-preferences")
@require_auth(Permission.NOTIFICATIONS_READ)
def update_my_notification_preferences():  # type: ignore[no-untyped-def]
    return success_response(preferences.update_my_preferences(current_user(), json_body()))


# ------------------------------------------------------------ mobile push devices
# GET    /me/push-devices   this person's devices with push on (no tokens)
# POST   /me/push-devices   {token, platform, device_name?, app_version?}  mobile sessions only
# DELETE /me/push-devices   {token, reason?: "signed_out"}   idempotent


@bp.get("/push-devices")
@require_auth()
def my_push_devices():  # type: ignore[no-untyped-def]
    return success_response(push_devices.list_devices(current_user()))


@bp.post("/push-devices")
@require_auth()
@rate_limit_user("10 per minute;60 per day", scope="push-register")
def register_push_device():  # type: ignore[no-untyped-def]
    return success_response(push_devices.register(current_user(), json_body()), status=201)


@bp.delete("/push-devices")
@require_auth()
@rate_limit_user("20 per minute", scope="push-remove")
def remove_push_device():  # type: ignore[no-untyped-def]
    return success_response(push_devices.unregister(current_user(), json_body()))
