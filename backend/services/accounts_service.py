"""Login accounts for people records (teachers, students, parents, admins).

Creating an account touches two systems, so the order is fixed:

1. check in the database that the email is free (clear 409 before anything happens);
2. create the user at the identity provider with no password (Supabase Auth admin
   API, service-role key, backend only);
3. insert the profile and role record in one database transaction; if that fails,
   delete the identity-provider user again so no orphan login remains;
4. after the commit, email a "set your password" link (Supabase recovery email that
   opens /reset-password in the right app). The profile stays `invited` until the
   first sign-in. A failed email does not undo the account: the admin can resend.

Nobody, admins included, ever sees or chooses another person's password.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

import psycopg
from flask import current_app

from services.auth.provider import AuthProvider, AuthProviderError, UserAlreadyExistsError
from services.permissions import STAFF_ROLES, Role
from utils.errors import ConflictError, ServiceUnavailableError

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ProvisionedLogin:
    user_id: str
    email: str
    created: bool  # False when an existing identity-provider user without a profile was reused


def _provider() -> AuthProvider:
    provider = current_app.extensions.get("auth_provider")
    if provider is None:
        raise ServiceUnavailableError(
            "Sign-in is not configured on this server, so accounts cannot be created.",
            code="auth_not_configured",
        )
    return provider


def ensure_email_free(conn: psycopg.Connection, email: str) -> None:
    row = conn.execute(
        "select 1 from public.profiles where lower(email) = lower(%s)", (email,)
    ).fetchone()
    if row is not None:
        raise ConflictError(
            "An account with this email already exists.",
            code="duplicate",
            details={"email": ["An account with this email already exists."]},
        )


def provision_login(email: str) -> ProvisionedLogin:
    """Create the identity-provider user (step 2). Call ensure_email_free first."""
    provider = _provider()
    try:
        user_id = provider.admin_create_user(email, None)
        return ProvisionedLogin(user_id=user_id, email=email, created=True)
    except UserAlreadyExistsError:
        # The provider knows the email but EduConnect has no profile for it (for
        # example a half-finished earlier attempt). Reuse that identity.
        existing = provider.admin_find_user_id(email)
        if existing is None:  # pragma: no cover - provider inconsistency
            raise ServiceUnavailableError() from None
        return ProvisionedLogin(user_id=existing, email=email, created=False)
    except AuthProviderError as exc:
        logger.error("provision_login_failed")
        raise ServiceUnavailableError(
            "The sign-in service could not create the account. Please try again."
        ) from exc


def undo_login(login: ProvisionedLogin) -> None:
    """Compensate step 2 when the database transaction failed."""
    if not login.created:
        return
    try:
        _provider().admin_delete_user(login.user_id)
    except AuthProviderError:
        logger.error("undo_login_failed", extra={"user_id": login.user_id})


def insert_profile(
    conn: psycopg.Connection,
    login: ProvisionedLogin,
    *,
    role: Role,
    institution_id: str | None,
    full_name: str,
    phone: str | None,
) -> str:
    conn.execute(
        """
        insert into public.profiles (id, institution_id, role, email, full_name, phone, status)
        values (%s, %s, %s, %s, %s, %s, 'invited')
        """,
        (login.user_id, institution_id, role.value, login.email, full_name, phone),
    )
    return login.user_id


def send_invite(email: str, role: Role | str) -> bool:
    """Email a set-password link to the right app. Returns False when sending failed."""
    provider = current_app.extensions.get("auth_provider")
    settings = current_app.extensions["settings"]
    if provider is None:
        return False
    base = settings.staff_app_url if Role(role) in STAFF_ROLES else settings.portal_app_url
    try:
        provider.send_password_reset(email, f"{base}/reset-password")
        return True
    except AuthProviderError:
        logger.error("invite_email_failed")
        return False


def disable_profile(conn: psycopg.Connection, profile_id: str, reason: str | None) -> bool:
    """Disable a login and revoke its sessions. Returns True when it changed."""
    row = conn.execute(
        """
        update public.profiles
        set status = 'disabled', disabled_at = now(), disabled_reason = %s
        where id = %s and status <> 'disabled'
        returning id
        """,
        (reason, profile_id),
    ).fetchone()
    conn.execute(
        """
        update public.user_sessions
        set revoked_at = now(), revoked_reason = 'account_disabled'
        where profile_id = %s and revoked_at is null
        """,
        (profile_id,),
    )
    conn.execute(
        "update public.teachers set status = 'inactive' where profile_id = %s", (profile_id,)
    )
    return row is not None


def enable_profile(conn: psycopg.Connection, profile_id: str) -> bool:
    row = conn.execute(
        """
        update public.profiles
        set status = case when last_login_at is null then 'invited' else 'active' end,
            disabled_at = null, disabled_reason = null
        where id = %s and status = 'disabled'
        returning id
        """,
        (profile_id,),
    ).fetchone()
    conn.execute(
        "update public.teachers set status = 'active' where profile_id = %s", (profile_id,)
    )
    return row is not None


def set_provider_ban(profile_id: str, banned: bool) -> None:
    """After the commit: keep the identity provider in step (database stays authoritative)."""
    provider = current_app.extensions.get("auth_provider")
    if provider is None:
        return
    try:
        provider.admin_set_banned(profile_id, banned=banned)
    except AuthProviderError:
        logger.error("provider_ban_update_failed", extra={"banned": banned})
