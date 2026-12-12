"""Sign-in, sessions and passwords.

Credentials are checked by the identity provider (Supabase Auth). Everything that
decides *whether this person may use EduConnect* is decided here, from the
database: the profile must exist, be active, belong to an active institution and
match the app being signed in to. Every login opens a server-side session row; the
middleware, the refresh endpoint and the RLS policies all refuse revoked sessions.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

import psycopg
from flask import current_app, request
from psycopg.rows import dict_row

from config import Settings
from database import Database
from models.auth import CurrentUser
from services import audit_service
from services.auth.provider import (
    AuthProvider,
    AuthProviderError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordRejectedError,
    ProviderSession,
    SignOutScope,
)
from services.auth.tokens import TokenClaims, TokenError, TokenVerifier
from services.permissions import STAFF_ROLES, Role, can_sign_in_to, permissions_for
from utils.errors import (
    ApiError,
    ForbiddenError,
    NotFoundError,
    ServiceUnavailableError,
    UnauthorizedError,
)

logger = logging.getLogger(__name__)

DENIAL_MESSAGES = {
    "account_not_provisioned": "This account is not set up for EduConnect yet. "
    "Contact the college office.",
    "account_disabled": "This account has been deactivated. Contact the college office.",
    "institution_inactive": "Your institution's EduConnect access is currently inactive.",
    "wrong_app_staff": "Students and parents sign in through the EduConnect portal.",
    "wrong_app_portal": "Staff accounts sign in through the EduConnect staff app.",
    "wrong_app_mobile": "The mobile app is for parents, students and teachers. "
    "Administrators use the staff dashboard on the web.",
}


@dataclass(frozen=True)
class AuthContext:
    settings: Settings
    database: Database
    provider: AuthProvider
    verifier: TokenVerifier


def context() -> AuthContext:
    provider = current_app.extensions.get("auth_provider")
    verifier = current_app.extensions.get("token_verifier")
    if provider is None or verifier is None:
        raise ServiceUnavailableError(
            "Sign-in is not configured on this server.", code="auth_not_configured"
        )
    return AuthContext(
        settings=current_app.extensions["settings"],
        database=current_app.extensions["database"],
        provider=provider,
        verifier=verifier,
    )


def _verify_provider_token(ctx: AuthContext, session: ProviderSession) -> TokenClaims:
    try:
        return ctx.verifier.verify(session.access_token)
    except TokenError as exc:
        # The provider just issued it: a failure means misconfiguration (issuer/keys).
        logger.error("provider_token_rejected", extra={"reason": str(exc)})
        raise ServiceUnavailableError() from exc


def _safe_sign_out(ctx: AuthContext, access_token: str, scope: SignOutScope = "local") -> None:
    try:
        ctx.provider.sign_out(access_token, scope)
    except AuthProviderError:
        # Our session row is already revoked, which is what every API path checks.
        logger.warning("provider_sign_out_failed", extra={"scope": scope})


def tokens_payload(session: ProviderSession) -> dict[str, Any]:
    return {
        "access_token": session.access_token,
        "refresh_token": session.refresh_token,
        "token_type": "bearer",
        "expires_in": session.expires_in,
        "expires_at": session.expires_at,
    }


# --------------------------------------------------------------------- profile


def _load_profile(conn: psycopg.Connection, profile_id: str) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select p.id::text as id, p.role, p.status, p.email, p.deleted_at,
                   p.institution_id::text as institution_id,
                   i.status as institution_status, i.deleted_at as institution_deleted_at
            from public.profiles p
            left join public.institutions i on i.id = p.institution_id
            where p.id = %s
            """,
            (profile_id,),
        )
        return cur.fetchone()


def _denial_reason(profile: dict[str, Any] | None, app: str | None) -> str | None:
    if profile is None or profile["deleted_at"] is not None:
        return "account_not_provisioned"
    if profile["status"] == "disabled":
        return "account_disabled"
    if profile["role"] != Role.SUPER_ADMIN and (
        profile["institution_status"] != "active" or profile["institution_deleted_at"] is not None
    ):
        return "institution_inactive"
    if app is not None and not can_sign_in_to(profile["role"], app):
        return f"wrong_app_{app}"
    return None


def me_payload(conn: psycopg.Connection, profile_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select p.id::text as id, p.email, p.full_name, p.phone, p.role, p.status,
                   p.last_login_at,
                   case when i.id is null then null else
                       jsonb_build_object('id', i.id, 'name', i.name, 'code', i.code) end
                       as institution,
                   (select t.id::text from public.teachers t
                     where t.profile_id = p.id and t.deleted_at is null) as teacher_id,
                   (select s.id::text from public.students s
                     where s.profile_id = p.id and s.deleted_at is null) as student_id,
                   (select pa.id::text from public.parents pa
                     where pa.profile_id = p.id and pa.deleted_at is null) as parent_id,
                   array(select pp.permission from public.profile_permissions pp
                          where pp.profile_id = p.id) as grants
            from public.profiles p
            left join public.institutions i on i.id = p.institution_id
            where p.id = %s
            """,
            (profile_id,),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError()
    grants = row.pop("grants") or ()
    row["permissions"] = sorted(p.value for p in permissions_for(row["role"], grants))
    row["last_login_at"] = row["last_login_at"].isoformat() if row["last_login_at"] else None
    return row


# ----------------------------------------------------------------------- login


def login(email: str, password: str, app: str) -> dict[str, Any]:
    ctx = context()
    try:
        session = ctx.provider.sign_in(email, password)
    except InvalidCredentialsError:
        with ctx.database.connection() as conn:
            audit_service.record(
                conn,
                "auth.login",
                outcome="denied",
                metadata={"email": email, "app": app, "reason": "invalid_credentials"},
            )
        raise UnauthorizedError(
            "The email or password is incorrect.", code="invalid_credentials"
        ) from None
    except AuthProviderError as exc:
        raise ServiceUnavailableError() from exc

    claims = _verify_provider_token(ctx, session)
    agent = request.user_agent.string or None

    with ctx.database.connection() as conn:
        profile = _load_profile(conn, claims.user_id)
        reason = _denial_reason(profile, app)
        if reason is None and profile is not None:
            conn.execute(
                """
                insert into public.user_sessions (id, profile_id, app, ip_address, user_agent)
                values (%s, %s, %s, %s::inet, %s)
                """,
                (
                    claims.session_id,
                    profile["id"],
                    app,
                    request.remote_addr,
                    agent[:512] if agent else None,
                ),
            )
            conn.execute(
                """
                update public.profiles
                set last_login_at = now(),
                    status = case when status = 'invited' then 'active' else status end
                where id = %s
                """,
                (profile["id"],),
            )
            audit_service.record(
                conn,
                "auth.login",
                actor_profile_id=profile["id"],
                actor_role=profile["role"],
                institution_id=profile["institution_id"],
                entity_type="user_session",
                entity_id=claims.session_id,
                metadata={"app": app},
            )
            user = me_payload(conn, profile["id"])
        else:
            audit_service.record(
                conn,
                "auth.login",
                actor_profile_id=profile["id"] if profile else None,
                actor_role=profile["role"] if profile else None,
                institution_id=profile["institution_id"] if profile else None,
                outcome="denied",
                metadata={"email": email, "app": app, "reason": reason},
            )

    if reason is not None:
        _safe_sign_out(ctx, session.access_token)
        code = "wrong_app" if reason.startswith("wrong_app") else reason
        raise ForbiddenError(DENIAL_MESSAGES[reason], code=code)
    return {**tokens_payload(session), "user": user}


def refresh(refresh_token: str) -> dict[str, Any]:
    ctx = context()
    try:
        session = ctx.provider.refresh(refresh_token)
    except InvalidTokenError:
        raise UnauthorizedError(
            "Your session has expired. Please sign in again.", code="invalid_refresh_token"
        ) from None
    except AuthProviderError as exc:
        raise ServiceUnavailableError() from exc

    claims = _verify_provider_token(ctx, session)
    with ctx.database.connection() as conn:
        row = conn.execute(
            """
            select s.revoked_at is null as live
            from public.user_sessions s
            where s.id = %s and s.profile_id = %s
            """,
            (claims.session_id, claims.user_id),
        ).fetchone()
        profile = _load_profile(conn, claims.user_id)
        reason = _denial_reason(profile, None)
        live = bool(row and row[0])
        if live and reason is None:
            conn.execute(
                "update public.user_sessions set last_seen_at = now() where id = %s",
                (claims.session_id,),
            )

    if not live:
        _safe_sign_out(ctx, session.access_token)
        raise UnauthorizedError(
            "Your session has expired. Please sign in again.", code="session_revoked"
        )
    if reason is not None:
        _safe_sign_out(ctx, session.access_token)
        raise UnauthorizedError(DENIAL_MESSAGES[reason], code=reason)
    return tokens_payload(session)


def logout(user: CurrentUser, scope: SignOutScope) -> None:
    ctx = context()
    with ctx.database.connection() as conn:
        if scope == "global":
            conn.execute(
                """
                update public.user_sessions
                set revoked_at = now(), revoked_reason = 'logout_all'
                where profile_id = %s and revoked_at is null
                """,
                (user.profile_id,),
            )
        else:
            conn.execute(
                """
                update public.user_sessions
                set revoked_at = now(), revoked_reason = 'logout'
                where id = %s and revoked_at is null
                """,
                (user.session_id,),
            )
        audit_service.record(
            conn,
            "auth.logout",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=user.institution_id,
            entity_type="user_session",
            entity_id=user.session_id,
            metadata={"scope": scope},
        )
    _safe_sign_out(ctx, user.access_token, scope)


# -------------------------------------------------------------------- passwords


def request_password_reset(email: str) -> None:
    """Always succeeds from the caller's point of view (no account enumeration)."""
    ctx = context()
    with ctx.database.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, role, status, institution_id::text as institution_id
            from public.profiles
            where lower(email) = %s and deleted_at is null
            """,
            (email,),
        )
        profile = cur.fetchone()
        eligible = profile is not None and profile["status"] != "disabled"
        audit_service.record(
            conn,
            "auth.password_reset_requested",
            actor_profile_id=profile["id"] if profile else None,
            actor_role=profile["role"] if profile else None,
            institution_id=profile["institution_id"] if profile else None,
            outcome="success" if eligible else "denied",
            metadata={} if profile else {"email": email, "reason": "unknown_email"},
        )
    if not eligible or profile is None:
        return
    base = (
        ctx.settings.staff_app_url
        if profile["role"] in STAFF_ROLES
        else ctx.settings.portal_app_url
    )
    try:
        ctx.provider.send_password_reset(email, f"{base}/reset-password")
    except AuthProviderError:
        logger.error("password_reset_email_failed")


def _password_rejected(exc: PasswordRejectedError) -> ApiError:
    message = (
        "Choose a password different from your current one."
        if "same" in str(exc)
        else "This password is too weak. Choose a longer, less common password."
    )
    return ApiError(
        message, code="password_rejected", status_code=422, details={"new_password": [message]}
    )


def _revoke_all_sessions(
    conn: psycopg.Connection, profile_id: str, reason: str, keep_session: str | None = None
) -> None:
    conn.execute(
        """
        update public.user_sessions
        set revoked_at = now(), revoked_reason = %s
        where profile_id = %s and revoked_at is null and (%s::uuid is null or id <> %s::uuid)
        """,
        (reason, profile_id, keep_session, keep_session),
    )


def reset_password(token_hash: str, new_password: str) -> None:
    ctx = context()
    try:
        session = ctx.provider.verify_recovery(token_hash)
    except InvalidTokenError:
        raise ApiError(
            "This reset link is invalid or has expired. Request a new one.",
            code="invalid_reset_token",
            status_code=400,
        ) from None
    except AuthProviderError as exc:
        raise ServiceUnavailableError() from exc

    claims = _verify_provider_token(ctx, session)
    with ctx.database.connection() as conn:
        profile = _load_profile(conn, claims.user_id)
    reason = _denial_reason(profile, None)
    if reason is not None or profile is None:
        _safe_sign_out(ctx, session.access_token)
        raise ForbiddenError(DENIAL_MESSAGES[reason or "account_not_provisioned"], code=reason)

    try:
        ctx.provider.update_password(session.access_token, new_password)
    except PasswordRejectedError as exc:
        _safe_sign_out(ctx, session.access_token)
        raise _password_rejected(exc) from None
    except AuthProviderError as exc:
        raise ServiceUnavailableError() from exc

    with ctx.database.connection() as conn:
        _revoke_all_sessions(conn, profile["id"], "password_reset")
        audit_service.record(
            conn,
            "auth.password_reset",
            actor_profile_id=profile["id"],
            actor_role=profile["role"],
            institution_id=profile["institution_id"],
        )
    # Ends the recovery session and every other session of the account.
    _safe_sign_out(ctx, session.access_token, "global")


def change_password(user: CurrentUser, current_password: str, new_password: str) -> None:
    ctx = context()
    try:
        check_session = ctx.provider.sign_in(user.email, current_password)
    except InvalidCredentialsError:
        with ctx.database.connection() as conn:
            audit_service.record(
                conn,
                "auth.password_change",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=user.institution_id,
                outcome="denied",
                metadata={"reason": "wrong_current_password"},
            )
        raise ApiError(
            "Your current password is incorrect.",
            code="invalid_current_password",
            status_code=400,
            details={"current_password": ["Your current password is incorrect."]},
        ) from None
    except AuthProviderError as exc:
        raise ServiceUnavailableError() from exc

    try:
        ctx.provider.update_password(check_session.access_token, new_password)
    except PasswordRejectedError as exc:
        _safe_sign_out(ctx, check_session.access_token)
        raise _password_rejected(exc) from None
    except AuthProviderError as exc:
        _safe_sign_out(ctx, check_session.access_token)
        raise ServiceUnavailableError() from exc

    with ctx.database.connection() as conn:
        _revoke_all_sessions(
            conn, user.profile_id, "password_changed", keep_session=user.session_id
        )
        audit_service.record(
            conn,
            "auth.password_change",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=user.institution_id,
        )
    # Signs out every other session, including the one used to check the password.
    _safe_sign_out(ctx, user.access_token, "others")


# --------------------------------------------------------------------- sessions


def list_sessions(user: CurrentUser) -> list[dict[str, Any]]:
    ctx = context()
    with ctx.database.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, app, host(ip_address) as ip_address, user_agent,
                   created_at, last_seen_at
            from public.user_sessions
            where profile_id = %s and revoked_at is null
            order by last_seen_at desc
            """,
            (user.profile_id,),
        )
        rows = cur.fetchall()
    for row in rows:
        row["current"] = row["id"] == user.session_id
        row["created_at"] = row["created_at"].isoformat()
        row["last_seen_at"] = row["last_seen_at"].isoformat()
    return rows


def revoke_session(user: CurrentUser, session_id: str) -> None:
    if session_id == user.session_id:
        logout(user, "local")
        return
    ctx = context()
    with ctx.database.connection() as conn:
        updated = conn.execute(
            """
            update public.user_sessions
            set revoked_at = now(), revoked_reason = 'revoked_by_user'
            where id = %s and profile_id = %s and revoked_at is null
            """,
            (session_id, user.profile_id),
        ).rowcount
        if updated:
            audit_service.record(
                conn,
                "auth.session_revoked",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=user.institution_id,
                entity_type="user_session",
                entity_id=session_id,
            )
    if not updated:
        raise NotFoundError()
