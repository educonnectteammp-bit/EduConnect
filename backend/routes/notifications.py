"""Notification engine routes (Phase 8, ADR-034 to ADR-038).

Administrators (notifications.manage, own college only):
GET    /admin/notifications/stats               ?from=&to=  dashboard cards, channel,
                                                 trigger and daily figures, queue health
GET    /admin/notifications/deliveries          ?status=(sent|delivered|failed|pending|
                                                 <state>)&channel=&trigger=&student_id=
                                                 &parent_id=&q=&from=&to=&page=
GET    /admin/notifications/deliveries/<id>     attempts and provider webhooks
POST   /admin/notifications/deliveries/<id>/retry
POST   /admin/notifications/deliveries/retry    {ids: [...]} (at most 100)
GET    /admin/notifications/report              ?from=&to=&format=csv|pdf  date-wise
GET    /admin/notifications/contact-issues      bounced emails, unknown WhatsApp numbers
GET    /admin/notifications/settings            triggers, channels, quiet hours, providers
PUT    /admin/notifications/settings            {triggers: {code: {enabled, channels}},
                                                 college: {channel_*, quiet_hours_*}}
GET    /admin/notifications/templates
PUT    /admin/notifications/templates/<code>/email      {subject, body, language}
DELETE /admin/notifications/templates/<code>/email      ?language=  back to built-in
PUT    /admin/notifications/templates/<code>/whatsapp   {template_name, provider_language,
                                                         language, parameters, body}
DELETE /admin/notifications/templates/<code>/whatsapp   ?language=
POST   /admin/notifications/templates/whatsapp/sync     approval status from Meta
POST   /admin/notifications/templates/preview           {code, channel, subject, body}
GET    /admin/notifications/parents/<id>/preferences
PUT    /admin/notifications/parents/<id>/preferences    {whatsapp_consent, consent_source,
                                                         email: {category: bool}, ...}

Providers (public, verified, rate limited):
GET    /webhooks/whatsapp     Meta verification (hub.challenge)
POST   /webhooks/whatsapp     statuses and STOP/START replies; X-Hub-Signature-256
POST   /webhooks/brevo        email events; Authorization Bearer <BREVO_WEBHOOK_SECRET>
"""

from __future__ import annotations

import json
from typing import Any

from flask import Blueprint, Response, current_app, request

from middleware.auth import current_user, public, require_auth
from middleware.rate_limit import rate_limit
from services.admin_common import db
from services.notifications import admin, preferences, webhooks
from services.permissions import ADMIN_ROLES, Permission
from utils.errors import (
    ForbiddenError,
    ServiceUnavailableError,
    UnauthorizedError,
    ValidationError,
)
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

admin_bp = Blueprint("admin_notifications", __name__, url_prefix="/admin/notifications")
webhook_bp = Blueprint("webhooks", __name__, url_prefix="/webhooks")

MANAGE = Permission.NOTIFICATIONS_MANAGE


def _args() -> dict[str, Any]:
    return dict(request.args.items())


# ------------------------------------------------------------------ dashboard


@admin_bp.get("/stats")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def stats():  # type: ignore[no-untyped-def]
    return success_response(admin.stats(current_user(), _args()))


@admin_bp.get("/deliveries")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def deliveries():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = admin.deliveries(current_user(), _args(), page, page_size)
    return success_response(rows, meta=meta)


@admin_bp.get("/deliveries/<delivery_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def delivery(delivery_id: str):  # type: ignore[no-untyped-def]
    return success_response(admin.delivery(current_user(), uuid_param(delivery_id)))


@admin_bp.post("/deliveries/<delivery_id>/retry")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def retry_one(delivery_id: str):  # type: ignore[no-untyped-def]
    return success_response(admin.retry(current_user(), [uuid_param(delivery_id)]))


@admin_bp.post("/deliveries/retry")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def retry_many():  # type: ignore[no-untyped-def]
    ids = json_body().get("ids")
    if not isinstance(ids, list) or any(not isinstance(i, str) for i in ids):
        raise ValidationError(details={"ids": ["Give a list of message ids."]})
    clean = []
    for value in ids:
        try:
            clean.append(uuid_param(value))
        except Exception as exc:  # NotFoundError for a malformed id
            raise ValidationError(details={"ids": [f"Not a valid id: {value[:40]}"]}) from exc
    return success_response(admin.retry(current_user(), clean))


@admin_bp.get("/report")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def report():  # type: ignore[no-untyped-def]
    fmt = (request.args.get("format") or "csv").lower()
    if fmt not in ("csv", "pdf"):
        raise ValidationError(details={"format": ["Use csv or pdf."]})
    return admin.report(current_user(), _args(), fmt)


@admin_bp.get("/contact-issues")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def contact_issues():  # type: ignore[no-untyped-def]
    return success_response(admin.contact_issues(current_user()))


# ------------------------------------------------------------------ settings and templates


@admin_bp.get("/settings")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def get_settings():  # type: ignore[no-untyped-def]
    return success_response(admin.trigger_view(current_user()))


@admin_bp.put("/settings")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def put_settings():  # type: ignore[no-untyped-def]
    return success_response(admin.save_triggers(current_user(), json_body()))


@admin_bp.get("/templates")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def templates():  # type: ignore[no-untyped-def]
    return success_response(admin.template_list(current_user()))


@admin_bp.put("/templates/<code>/email")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def save_email(code: str):  # type: ignore[no-untyped-def]
    return success_response(admin.save_email_template(current_user(), code, json_body()))


@admin_bp.put("/templates/<code>/whatsapp")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def save_whatsapp(code: str):  # type: ignore[no-untyped-def]
    return success_response(admin.save_whatsapp_template(current_user(), code, json_body()))


@admin_bp.delete("/templates/<code>/<channel>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def reset_template(code: str, channel: str):  # type: ignore[no-untyped-def]
    language = request.args.get("language") or "en"
    return success_response(admin.reset_template(current_user(), code, channel, language))


@admin_bp.post("/templates/whatsapp/sync")
@require_auth(MANAGE, roles=ADMIN_ROLES)
@rate_limit("6 per minute", "whatsapp-template-sync")
def sync_whatsapp():  # type: ignore[no-untyped-def]
    return success_response(admin.sync_whatsapp(current_user()))


@admin_bp.post("/templates/preview")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def preview():  # type: ignore[no-untyped-def]
    return success_response(admin.preview(current_user(), json_body()))


@admin_bp.get("/parents/<parent_id>/preferences")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def parent_preferences(parent_id: str):  # type: ignore[no-untyped-def]
    return success_response(preferences.parent_preferences(current_user(), uuid_param(parent_id)))


@admin_bp.put("/parents/<parent_id>/preferences")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def update_parent_preferences(parent_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        preferences.update_parent_preferences(current_user(), uuid_param(parent_id), json_body())
    )


# ------------------------------------------------------------------ provider webhooks


def _payload() -> Any:
    try:
        return json.loads(request.get_data(cache=True) or b"null")
    except (ValueError, UnicodeDecodeError) as exc:
        raise ValidationError("The body must be JSON.") from exc


@webhook_bp.get("/whatsapp")
@public
@rate_limit("60 per minute", "webhook-whatsapp-verify")
def whatsapp_verify():  # type: ignore[no-untyped-def]
    settings = current_app.extensions["settings"]
    if not settings.whatsapp_verify_token:
        raise ServiceUnavailableError("WhatsApp webhooks are not configured.")
    challenge = webhooks.meta_challenge(dict(request.args), settings.whatsapp_verify_token)
    if challenge is None:
        raise ForbiddenError("Verification failed.")
    return Response(challenge, status=200, mimetype="text/plain")


@webhook_bp.post("/whatsapp")
@public
@rate_limit("1200 per minute", "webhook-whatsapp")
def whatsapp_events():  # type: ignore[no-untyped-def]
    settings = current_app.extensions["settings"]
    if not settings.whatsapp_app_secret:
        raise ServiceUnavailableError("WhatsApp webhooks are not configured.")
    raw = request.get_data(cache=True)
    if not webhooks.meta_signature_valid(
        raw, request.headers.get("X-Hub-Signature-256"), settings.whatsapp_app_secret
    ):
        raise UnauthorizedError("Invalid signature.", code="invalid_signature")
    payload = _payload()
    with db().connection() as conn:
        counts = webhooks.handle_meta(conn, payload)
    return success_response(counts)


@webhook_bp.post("/brevo")
@public
@rate_limit("1200 per minute", "webhook-brevo")
def brevo_events():  # type: ignore[no-untyped-def]
    settings = current_app.extensions["settings"]
    if not settings.brevo_webhook_secret:
        raise ServiceUnavailableError("Brevo webhooks are not configured.")
    if not webhooks.brevo_authorised(
        request.headers.get("Authorization"), settings.brevo_webhook_secret
    ):
        raise UnauthorizedError("Invalid webhook credentials.", code="invalid_signature")
    payload = _payload()
    if not isinstance(payload, dict | list):
        raise ValidationError("Expected an event or a list of events.")
    with db().connection() as conn:
        counts = webhooks.handle_brevo(conn, payload)
    return success_response(counts)
