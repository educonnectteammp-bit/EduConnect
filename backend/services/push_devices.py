"""Mobile push devices (Phase 12, ADR-053).

The Expo app registers its push token after sign-in, when the person allows
notifications, and removes it on sign-out or when push is switched off in settings.
Each token is tied to the login session that registered it, so revoking the session
(sign out, sign out everywhere, password change, an administrator) also stops pushes.

Tokens are only ever read by the notification worker; they are not returned to
anyone, administrators included. The person's own device list shows names and dates.
"""

from __future__ import annotations

import re
from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, serialise
from utils.errors import ForbiddenError, ValidationError

TOKEN_RE = re.compile(r"^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,200}\]$")
PLATFORMS = ("android", "ios")

ACTIVE_TOKENS_SQL = """
    select d.token
    from public.push_devices d
    left join public.user_sessions s on s.id = d.session_id
    where d.profile_id = %s and d.revoked_at is null
      and (d.session_id is null or s.revoked_at is null)
    order by d.last_registered_at desc
    limit 20
"""


def valid_token(token: str) -> bool:
    return bool(TOKEN_RE.fullmatch(token))


def active_tokens(conn: psycopg.Connection, profile_id: str | None) -> list[str]:
    """Push tokens of this person's signed-in devices (newest first)."""
    if not profile_id:
        return []
    return [row[0] for row in conn.execute(ACTIVE_TOKENS_SQL, (profile_id,)).fetchall()]


def revoke_tokens(
    conn: psycopg.Connection, tokens: tuple[str, ...] | list[str], reason: str
) -> int:
    if not tokens:
        return 0
    cur = conn.execute(
        "update public.push_devices set revoked_at = now(), revoked_reason = %s "
        "where token = any(%s) and revoked_at is null",
        (reason, list(tokens)),
    )
    return cur.rowcount or 0


def _mobile_session(conn: psycopg.Connection, user: CurrentUser) -> None:
    row = conn.execute(
        "select app from public.user_sessions where id = %s and profile_id = %s",
        (user.session_id, user.profile_id),
    ).fetchone()
    if row is None or row[0] != "mobile":
        raise ForbiddenError(
            "Push notifications can only be set up from the EduConnect mobile app.",
            code="not_mobile_session",
        )


def register(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    token = str(body.get("token") or "").strip()
    platform = str(body.get("platform") or "").strip().lower()
    errors: dict[str, list[str]] = {}
    if not valid_token(token):
        errors["token"] = ["This is not an Expo push token."]
    if platform not in PLATFORMS:
        errors["platform"] = ["Platform must be android or ios."]
    device_name = str(body.get("device_name") or "").strip() or None
    app_version = str(body.get("app_version") or "").strip() or None
    if device_name and len(device_name) > 120:
        errors["device_name"] = ["Use at most 120 characters."]
    if app_version and len(app_version) > 40:
        errors["app_version"] = ["Use at most 40 characters."]
    if errors:
        raise ValidationError("Check the device details.", details=errors)
    with db().connection() as conn:
        _mobile_session(conn, user)
        with conn.cursor(row_factory=dict_row) as cur:
            # A token belongs to one installation. If someone else signed in on this
            # phone before, the token moves to the new person (their old row is updated).
            cur.execute(
                """
                insert into public.push_devices
                    (institution_id, profile_id, session_id, token, platform, device_name,
                     app_version)
                values (%s, %s, %s, %s, %s, %s, %s)
                on conflict (token) do update
                   set institution_id = excluded.institution_id,
                       profile_id = excluded.profile_id,
                       session_id = excluded.session_id,
                       platform = excluded.platform,
                       device_name = excluded.device_name,
                       app_version = excluded.app_version,
                       last_registered_at = now(),
                       revoked_at = null,
                       revoked_reason = null
                returning id::text as id, platform, device_name, app_version, created_at,
                          last_registered_at, (xmax = 0) as created
                """,
                (
                    user.institution_id,
                    user.profile_id,
                    user.session_id,
                    token,
                    platform,
                    device_name,
                    app_version,
                ),
            )
            row = cur.fetchone()
        assert row is not None
        created = row.pop("created")
        if created:
            audit_service.record(
                conn,
                "push_device.registered",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=user.institution_id,
                entity_type="push_device",
                entity_id=row["id"],
                metadata={"platform": platform, "device_name": device_name},
            )
    return {"device": serialise(row), "push_enabled": _push_enabled()}


def unregister(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    """Remove a token (sign-out, or push switched off). Idempotent: an unknown or
    already removed token is not an error, and nobody learns whose a token was."""
    token = str(body.get("token") or "").strip()
    reason = "signed_out" if body.get("reason") == "signed_out" else "removed_by_user"
    if not valid_token(token):
        raise ValidationError(
            "Check the device details.", details={"token": ["This is not an Expo push token."]}
        )
    with db().connection() as conn:
        cur = conn.execute(
            "update public.push_devices set revoked_at = now(), revoked_reason = %s "
            "where token = %s and profile_id = %s and revoked_at is null",
            (reason, token, user.profile_id),
        )
        removed = (cur.rowcount or 0) > 0
        if removed:
            audit_service.record(
                conn,
                "push_device.removed",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=user.institution_id,
                entity_type="push_device",
                metadata={"reason": reason},
            )
    return {"removed": removed}


def list_devices(user: CurrentUser) -> dict[str, Any]:
    """The person's own signed-in devices with push on (no tokens)."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select d.id::text as id, d.platform, d.device_name, d.app_version, d.created_at,
                   d.last_registered_at, (d.session_id = %s) as this_device
            from public.push_devices d
            left join public.user_sessions s on s.id = d.session_id
            where d.profile_id = %s and d.revoked_at is null
              and (d.session_id is null or s.revoked_at is null)
            order by d.last_registered_at desc
            """,
            (user.session_id, user.profile_id),
        )
        rows = cur.fetchall()
    return {"devices": [serialise(r) for r in rows], "push_enabled": _push_enabled()}


def _push_enabled() -> bool:
    from flask import current_app

    return current_app.extensions["settings"].notify_push_provider != "disabled"
