"""Sign-in, sessions and passwords.

Credentials are checked by the identity provider (Supabase Auth). Everything that
decides *whether this person may use EduConnect* is decided here, from the
database: the profile must exist, be active, belong to an active institution and
match the app being signed in to. Every login opens a server-side session row; the
middleware, the refresh endpoint and the RLS policies all refuse revoked sessions.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Any

import psycopg
from flask import current_app, request
from psycopg.rows import dict_row

from config import Settings
from database import Database
from models.auth import CurrentUser
from services import audit_service, email_codes, signup_service
from services.auth.provider import (
    AuthProvider,
    AuthProviderError,
    EmailNotConfirmedError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordRejectedError,
    ProviderSession,
    SignOutScope,
)
from services.auth.tokens import TokenClaims, TokenError, TokenVerifier
from services.device_labels import clean_device_name, describe
from services.permissions import STAFF_ROLES, Role, can_sign_in_to, permissions_for
from utils.errors import (
    ApiError,
    ForbiddenError,
    NotFoundError,
    ServiceUnavailableError,
    UnauthorizedError,
)

logger = logging.getLogger(__name__)

WRONG_LOGIN = "The email, mobile number or password is incorrect."
AMBIGUOUS_PHONE = "More than one account uses this mobile number. Log in with your email."
WRONG_CODE = "That code is not right. Check the email and try again."
CODE_MESSAGES = {
    "none": WRONG_CODE,
    "wrong": WRONG_CODE,
    "expired": "This code has expired. Send a new code.",
    "used_up": "Too many wrong tries. Send a new code.",
}
EMAIL_NOT_CONFIRMED = (
    "Verify your email first: open the link we emailed you, then log in. "
    "No email? Use Forgot password."
)
RESET_STATUSES = ("active", "invited", "pending")

DENIAL_MESSAGES = {
    "account_not_provisioned": "This account is not set up for EduConnect yet. "
    "Contact the college office.",
    "account_disabled": "This account has been deactivated. Contact the college office.",
    "account_pending": "Your application is waiting for the college to approve it. "
    "You will get an email when it is decided.",
    "account_rejected": "Your application was not approved. Contact the college office.",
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
    # A pending account (waiting for approval) signs in to a limited session (design v3).
    if profile["status"] == "rejected":
        return "account_rejected"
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
                   p.last_login_at, p.email_verified_at, p.pending_email,
                   (select jsonb_build_object(
                               'status', r.status, 'note', r.review_note,
                               'created_at', r.created_at,
                               'enrollment_no', nullif(r.details ->> 'enrollment_no', ''),
                               'reply', r.applicant_reply, 'replied_at', r.replied_at,
                               'college_contact', jsonb_strip_nulls(jsonb_build_object(
                                   'phone', ri.phone, 'email', ri.email,
                                   'address', ri.address, 'website', ri.website)))
                      from public.signup_requests r
                      join public.institutions ri on ri.id = r.institution_id
                     where r.profile_id = p.id
                     order by r.created_at desc limit 1) as signup,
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
    verified = row.pop("email_verified_at")
    # Email, approval and account status stay separate (design v3 §2).
    row["email_verified"] = verified is not None
    row["email_verified_at"] = verified.isoformat() if verified else None
    # A pending account can use only its own profile, settings and link requests.
    row["limited"] = row["status"] == "pending"
    return row


def current_profile(user: CurrentUser) -> dict[str, Any]:
    with context().database.connection() as conn:
        payload = me_payload(conn, user.profile_id)
    payload["session_id"] = user.session_id
    return payload


# ----------------------------------------------------------------------- login


def resolve_login(identifier: str) -> str | None:
    """Email as typed, or the email of the one account that uses this mobile number
    (A-164). None when no account uses the number; 409 when more than one does."""
    if "@" in identifier:
        return identifier.strip().lower()
    digits = re.sub(r"\D", "", identifier)[-10:]
    ctx = context()
    with ctx.database.connection() as conn:
        rows = conn.execute(
            r"""
            select distinct lower(p.email)
            from public.profiles p
            left join public.students s on s.profile_id = p.id and s.deleted_at is null
            left join public.parents pa on pa.profile_id = p.id and pa.deleted_at is null
            where p.deleted_at is null and %(d)s in (
                right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10),
                right(regexp_replace(coalesce(s.phone, ''), '\D', '', 'g'), 10),
                right(regexp_replace(coalesce(pa.phone, ''), '\D', '', 'g'), 10))
            limit 2
            """,
            {"d": digits},
        ).fetchall()
    if len(rows) > 1:
        raise ApiError(
            AMBIGUOUS_PHONE,
            code="phone_ambiguous",
            status_code=409,
            details={"login": [AMBIGUOUS_PHONE]},
        )
    return str(rows[0][0]) if rows else None


def _wrong_login(identifier: str, app: str) -> UnauthorizedError:
    ctx = context()
    with ctx.database.connection() as conn:
        audit_service.record(
            conn,
            "auth.login",
            outcome="denied",
            metadata={"login": identifier, "app": app, "reason": "invalid_credentials"},
        )
    return UnauthorizedError(WRONG_LOGIN, code="invalid_credentials")


def login(identifier: str, password: str, app: str) -> dict[str, Any]:
    ctx = context()
    email = resolve_login(identifier)
    if email is None:
        raise _wrong_login(identifier, app)
    try:
        session = ctx.provider.sign_in(email, password)
    except EmailNotConfirmedError:
        # The Supabase project refuses unverified emails (register A-176): log it loudly,
        # it means the project setting is not the one design v3 needs.
        logger.error("provider_refuses_unverified_sign_in")
        with ctx.database.connection() as conn:
            audit_service.record(
                conn,
                "auth.login",
                outcome="denied",
                metadata={"email": email, "app": app, "reason": "email_not_confirmed"},
            )
        raise ForbiddenError(EMAIL_NOT_CONFIRMED, code="email_not_confirmed") from None
    except InvalidCredentialsError:
        with ctx.database.connection() as conn:
            audit_service.record(
                conn,
                "auth.login",
                outcome="denied",
                metadata={"email": email, "app": app, "reason": "invalid_credentials"},
            )
        raise UnauthorizedError(WRONG_LOGIN, code="invalid_credentials") from None
    except AuthProviderError as exc:
        raise ServiceUnavailableError() from exc

    claims = _verify_provider_token(ctx, session)
    agent = request.user_agent.string or None
    decided: tuple[str, str | None] | None = None

    with ctx.database.connection() as conn:
        profile = _load_profile(conn, claims.user_id)
        reason = _denial_reason(profile, app)
        if reason is None and profile is not None:
            conn.execute(
                """
                insert into public.user_sessions
                    (id, profile_id, app, ip_address, user_agent, device_name)
                values (%s, %s, %s, %s::inet, %s, %s)
                """,
                (
                    claims.session_id,
                    profile["id"],
                    app,
                    request.remote_addr,
                    agent[:512] if agent else None,
                    # Only the phone app reports a model name (S-72).
                    clean_device_name(request.headers.get("X-Device-Name"))
                    if app == "mobile"
                    else None,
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
            decided = (
                signup_service.rejection_note(conn, profile["id"])
                if reason == "account_rejected" and profile is not None
                else None
            )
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
        message = DENIAL_MESSAGES[reason]
        if decided and decided[0] == "needs_info":
            code = "account_needs_info"
            message = (
                f"The college needs more information: {decided[1]} Create your account "
                "again with the corrected details, using the same email."
            )
        elif decided and decided[1]:
            message = f"Your application was not approved: {decided[1]} Contact the college office."
        raise ForbiddenError(message, code=code)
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


def _security_notice(conn: psycopg.Connection, user: CurrentUser, what: str, body: str) -> None:
    """Tell the account owner about a sign-out they did elsewhere (S-73).

    In the inbox always; by email under the person's account message choices.
    """
    if not user.institution_id:
        return
    from services import notify  # local: notify imports from the auth layer

    stamp = conn.execute("select now()::text").fetchone()[0]  # type: ignore[index]
    notify.send(
        conn,
        institution=user.institution_id,
        category="account",
        template_code="security_signed_out",
        recipients=notify.staff(conn, [user.profile_id]),
        key=lambda r: f"security:{what}:{user.profile_id}:{stamp}:{r.key}",
        message=lambda r: (
            "Devices signed out of your account",
            body + " If this was not you, change your password under Account and security.",
        ),
        data=lambda r: {"kind": "security", "link": "/account"},
        source_type="profile",
        source_id=user.profile_id,
        created_by=user.profile_id,
        priority="important",
    )


def logout(user: CurrentUser, scope: SignOutScope) -> int:
    """Sign out this device, every device, or every other device; returns how many."""
    ctx = context()
    with ctx.database.connection() as conn:
        if scope == "others":
            count = conn.execute(
                """
                update public.user_sessions
                set revoked_at = now(), revoked_reason = 'logout_all'
                where profile_id = %s and revoked_at is null and id <> %s
                """,
                (user.profile_id, user.session_id),
            ).rowcount
            if count:
                _security_notice(
                    conn,
                    user,
                    "others",
                    f"You signed out {count} other device{'s' if count != 1 else ''}.",
                )
        elif scope == "global":
            count = conn.execute(
                """
                update public.user_sessions
                set revoked_at = now(), revoked_reason = 'logout_all'
                where profile_id = %s and revoked_at is null
                """,
                (user.profile_id,),
            ).rowcount
        else:
            count = conn.execute(
                """
                update public.user_sessions
                set revoked_at = now(), revoked_reason = 'logout'
                where id = %s and revoked_at is null
                """,
                (user.session_id,),
            ).rowcount
        audit_service.record(
            conn,
            "auth.logout",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=user.institution_id,
            entity_type="user_session",
            entity_id=user.session_id,
            metadata={"scope": scope, "sessions": count},
        )
    _safe_sign_out(ctx, user.access_token, scope)
    return count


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
        eligible = profile is not None and profile["status"] not in ("disabled", "rejected")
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


def reset_password(token_hash: str, new_password: str) -> dict[str, Any]:
    """Set a new password from an emailed link; no session is opened."""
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
    return {"message": "Your password has been reset. Sign in again.", "pending_approval": False}


# ------------------------------------------------- password reset with a code


def _reset_profile(conn: psycopg.Connection, email: str) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select p.id::text as id, p.role, p.status, p.full_name,
                   p.institution_id::text as institution_id, i.name as college
            from public.profiles p
            left join public.institutions i on i.id = p.institution_id
            where lower(p.email) = %s and p.deleted_at is null
            """,
            (email,),
        )
        return cur.fetchone()


def request_reset_code(identifier: str) -> None:
    """Email a 6-digit code (same answer whether or not the account exists)."""
    email = resolve_login(identifier)
    if email is None:
        return
    ctx = context()
    with ctx.database.connection() as conn:
        profile = _reset_profile(conn, email)
        eligible = profile is not None and profile["status"] in RESET_STATUSES
        audit_service.record(
            conn,
            "auth.password_reset_requested",
            actor_profile_id=profile["id"] if profile else None,
            actor_role=profile["role"] if profile else None,
            institution_id=profile["institution_id"] if profile else None,
            outcome="success" if eligible else "denied",
            metadata={"method": "code"} if profile else {"email": email, "method": "code"},
        )
        if eligible and profile is not None:
            email_codes.issue(
                conn,
                profile["id"],
                email,
                profile["full_name"],
                profile["college"] or "EduConnect",
                purpose="reset",
            )


def _checked_reset_profile(
    conn: psycopg.Connection, identifier: str, code: str, *, consume: bool
) -> dict[str, Any]:
    email = resolve_login(identifier)
    profile = _reset_profile(conn, email) if email else None
    if profile is None or profile["status"] not in RESET_STATUSES:
        result = "none"
    else:
        result = email_codes.check(conn, profile["id"], code, consume=consume)
    if result != "ok" or profile is None:
        conn.commit()  # keep the try count when answering 422
        message = CODE_MESSAGES[result]
        raise ApiError(
            message,
            code="code_expired" if result in ("expired", "used_up") else "invalid_code",
            status_code=422,
            details={"code": [message]},
        )
    return profile


def check_reset_code(identifier: str, code: str) -> dict[str, Any]:
    ctx = context()
    with ctx.database.connection() as conn:
        _checked_reset_profile(conn, identifier, code, consume=False)
    return {"valid": True}


def reset_with_code(identifier: str, code: str, new_password: str) -> dict[str, Any]:
    ctx = context()
    with ctx.database.connection() as conn:
        profile = _checked_reset_profile(conn, identifier, code, consume=True)
        try:
            # Inside the transaction: a refused password leaves the code usable.
            ctx.provider.admin_set_password(profile["id"], new_password)
        except PasswordRejectedError as exc:
            raise _password_rejected(exc) from None
        except AuthProviderError as exc:
            raise ServiceUnavailableError() from exc
        _revoke_all_sessions(conn, profile["id"], "password_reset")
        audit_service.record(
            conn,
            "auth.password_reset",
            actor_profile_id=profile["id"],
            actor_role=profile["role"],
            institution_id=profile["institution_id"],
            metadata={"method": "code"},
        )
    return {"message": "Your password has been updated successfully."}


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
                   device_name, created_at, last_seen_at
            from public.user_sessions
            where profile_id = %s and revoked_at is null
            order by last_seen_at desc
            """,
            (user.profile_id,),
        )
        rows = cur.fetchall()
    for row in rows:
        row.update(describe(row["app"], row["user_agent"], row.pop("device_name")))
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
            _security_notice(conn, user, f"one:{session_id}", "You signed out one device.")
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
