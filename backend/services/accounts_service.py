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

from services.auth.provider import (
    AuthProvider,
    AuthProviderError,
    PasswordRejectedError,
    UserAlreadyExistsError,
)
from services.permissions import STAFF_ROLES, Role
from utils.errors import ConflictError, ServiceUnavailableError, ValidationError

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


def provision_login(
    email: str, password: str | None = None, *, email_confirmed: bool = True
) -> ProvisionedLogin:
    """Create the identity-provider user (step 2). Call ensure_email_free first.

    Staff-created accounts pass no password (the person sets it from the emailed link)
    and are confirmed: the office checked the address. Self sign-up passes the password
    the person chose and email_confirmed=False: they verify it later (design v3)."""
    provider = _provider()
    try:
        user_id = provider.admin_create_user(email, password, email_confirmed=email_confirmed)
        return ProvisionedLogin(user_id=user_id, email=email, created=True)
    except UserAlreadyExistsError:
        # The provider knows the email but EduConnect has no profile for it (for
        # example a half-finished earlier attempt). Reuse that identity.
        existing = provider.admin_find_user_id(email)
        if existing is None:  # pragma: no cover - provider inconsistency
            raise ServiceUnavailableError() from None
        if password:
            set_password(existing, password)
        return ProvisionedLogin(user_id=existing, email=email, created=False)
    except PasswordRejectedError as exc:
        raise ValidationError(details={"password": ["Choose a stronger password."]}) from exc
    except AuthProviderError as exc:
        logger.error("provision_login_failed")
        raise ServiceUnavailableError(
            "The sign-in service could not create the account. Please try again."
        ) from exc


def set_password(user_id: str, password: str) -> None:
    try:
        _provider().admin_set_password(user_id, password)
    except PasswordRejectedError as exc:
        raise ValidationError(details={"password": ["Choose a stronger password."]}) from exc
    except AuthProviderError as exc:
        logger.error("set_password_failed")
        raise ServiceUnavailableError(
            "The sign-in service could not save the password. Please try again."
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


def change_login_email(
    conn: psycopg.Connection,
    profile_id: str,
    email: str,
    *,
    actor_profile_id: str,
    actor_role: str,
    institution_id: str,
) -> bool:
    """An admin corrects the email someone logs in with (A-196). The person's records
    follow, the new address counts as not verified until they open a verification link
    sent to it (A-197), and they get an in-app notice. Call it last in the transaction:
    if the identity provider refuses, nothing changes in EduConnect either. Returns
    False when the email is already the login email."""
    from services import audit_service, notify  # local: these import this module

    email = email.strip().lower()
    row = conn.execute(
        "select lower(email), full_name from public.profiles where id = %s for update",
        (profile_id,),
    ).fetchone()
    if row is None or row[0] == email:
        return False
    taken = conn.execute(
        "select 1 from public.profiles where id <> %s and (lower(email) = %s "
        "or lower(pending_email) = %s)",
        (profile_id, email, email),
    ).fetchone()
    if taken:
        raise ConflictError(
            "Another account already uses this email.",
            code="duplicate",
            details={"email": ["Another account already uses this email."]},
        )
    conn.execute(
        """
        update public.profiles
        set email = %s, pending_email = null, email_verified_at = null, email_recheck = true
        where id = %s
        """,
        (email, profile_id),
    )
    for table in ("students", "parents"):
        conn.execute(
            f"update public.{table} set email = %s where profile_id = %s",  # noqa: S608 - fixed
            (email, profile_id),
        )
    audit_service.record(
        conn,
        "user.login_email_changed",
        actor_profile_id=actor_profile_id,
        actor_role=actor_role,
        institution_id=institution_id,
        entity_type="profile",
        entity_id=profile_id,
        metadata={"from": row[0], "to": email},
    )
    notify.send(
        conn,
        institution=institution_id,
        category="account",
        template_code="login_email_changed",
        recipients=notify.staff(conn, [profile_id]),
        key=lambda r: f"login_email_changed:{profile_id}:{email}:{r.key}",
        message=lambda r: (
            "Your login email was changed",
            f"The college changed the email you log in with to {email}. Log in with it "
            "from now on, and verify it in Settings → Email Verification.",
        ),
        data=lambda r: {"kind": "login_email_changed"},
        source_type="profile",
        source_id=profile_id,
        created_by=actor_profile_id,
        priority="important",
    )
    try:
        _provider().admin_update_email(profile_id, email)
    except UserAlreadyExistsError as exc:
        raise ConflictError(
            "Another sign-in already uses this email.",
            code="duplicate",
            details={"email": ["Another sign-in already uses this email."]},
        ) from exc
    except AuthProviderError as exc:
        raise ServiceUnavailableError(
            "The sign-in service did not accept the change. Try again later."
        ) from exc
    return True
