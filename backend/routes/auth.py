"""Authentication endpoints.

POST   /auth/login              login (email or mobile number; `email` also accepted)
                                 + password + app (staff | portal | mobile) -> tokens + user
POST   /auth/refresh            refresh_token -> new tokens (session must still be live)
POST   /auth/logout             scope local (this device) | global (every device) |
                                 others (every other device; a security notice is sent)
POST   /auth/password/forgot    email -> reset email if the account exists (same answer either way)
POST   /auth/password/reset     token_hash (from the email link) + new_password
POST   /auth/password/forgot-code  login -> a 6-digit code by email (same answer either way)
POST   /auth/password/check-code   login + code -> {valid} (the code stays usable)
POST   /auth/password/reset-code   login + code + new_password
POST   /auth/password/change    current_password + new_password (signed in)
GET    /auth/sessions           the caller's active sessions
DELETE /auth/sessions/<id>      revoke one of the caller's sessions
GET    /auth/me                 the caller's profile (same as GET /me)
GET    /auth/email-status       {email, verified, verified_at, pending_email}, read from Supabase
POST   /auth/send-verification  email a Supabase verification link to the caller
POST   /auth/verify-email-callback  {token_hash, type, u?} from the link (public)
POST   /auth/email/change       {new_email, password} -> link to the new address
DELETE /auth/email/change       forget a new address that was not confirmed

Every signed-in route here is open to an account waiting for approval (pending_ok).
"""

from __future__ import annotations

import re

from flask import Blueprint

from config import Settings
from middleware.auth import current_user, public, require_auth
from middleware.rate_limit import client_ip, get_rate_limiter, rate_limit
from services import auth_service, email_verification_service
from services.auth.provider import SignOutScope
from utils.responses import success_response
from utils.validation import (
    Errors,
    check_new_password,
    choice_field,
    email_field,
    json_body,
    present,
    string_field,
    uuid_param,
)

bp = Blueprint("auth", __name__, url_prefix="/auth")

APPS = ("staff", "portal", "mobile")
PER_ACCOUNT_LOGIN_LIMIT = "5 per minute;30 per hour"


def _login_limit(settings: Settings) -> str:
    return settings.login_rate_limit


@bp.post("/login")
@public
@rate_limit(_login_limit, "login")
def login():  # type: ignore[no-untyped-def]
    body = json_body()
    errors = Errors()
    identifier = _login_field(body, errors)
    password = string_field(body, "password", errors, max_length=256, strip=False)
    app = choice_field(body, "app", APPS, errors)
    errors.raise_if_any()
    # Slows password guessing against one account from many addresses.
    get_rate_limiter().check(PER_ACCOUNT_LOGIN_LIMIT, "login-account", present(identifier))
    return success_response(
        auth_service.login(present(identifier), present(password), present(app))
    )


def _login_field(body: dict[str, object], errors: Errors) -> str | None:
    """`login` (or the older `email`): an email address or a 10-digit mobile number."""
    name = "login" if "login" in body else "email"
    value = string_field(body, name, errors, max_length=254)
    if value is None:
        return None
    if "@" in value:
        return email_field({name: value}, name, errors)
    if len(re.sub(r"\D", "", value)) < 10 or re.search(r"[^0-9+\-\s()]", value):
        errors.add(name, "Enter your email or 10-digit mobile number.")
        return None
    return value


def _code_field(body: dict[str, object], errors: Errors) -> str | None:
    code = string_field(body, "code", errors, max_length=10)
    if code is not None and not re.fullmatch(r"[0-9]{6}", code):
        errors.add("code", "The code has 6 digits.")
    return code


@bp.post("/refresh")
@public
@rate_limit("30 per minute", "refresh")
def refresh():  # type: ignore[no-untyped-def]
    errors = Errors()
    token = string_field(json_body(), "refresh_token", errors, max_length=2048, strip=False)
    errors.raise_if_any()
    return success_response(auth_service.refresh(present(token)))


@bp.post("/logout")
@require_auth(pending_ok=True)
def logout():  # type: ignore[no-untyped-def]
    errors = Errors()
    scope = choice_field(
        json_body(), "scope", ("local", "global", "others"), errors, default="local"
    )
    errors.raise_if_any()
    chosen: SignOutScope = (
        "global" if scope == "global" else "others" if scope == "others" else "local"
    )
    count = auth_service.logout(current_user(), chosen)
    return success_response({"signed_out": True, "sessions": count})


@bp.post("/password/forgot")
@public
@rate_limit("5 per minute;20 per hour", "password-forgot")
def forgot_password():  # type: ignore[no-untyped-def]
    errors = Errors()
    email = email_field(json_body(), "email", errors)
    errors.raise_if_any()
    get_rate_limiter().check("3 per hour", "password-forgot-account", present(email))
    auth_service.request_password_reset(present(email))
    return success_response(
        {"message": "If an account exists for this email, a reset link has been sent."},
        status=202,
    )


@bp.post("/password/forgot-code")
@public
@rate_limit("5 per minute;20 per hour", "password-forgot")
def forgot_password_code():  # type: ignore[no-untyped-def]
    errors = Errors()
    identifier = _login_field(json_body(), errors)
    errors.raise_if_any()
    get_rate_limiter().check("5 per hour", "password-forgot-account", present(identifier))
    auth_service.request_reset_code(present(identifier))
    return success_response(
        {
            "message": "If an account uses this email or mobile number, we sent a 6-digit "
            "code to its email."
        },
        status=202,
    )


@bp.post("/password/check-code")
@public
@rate_limit("10 per minute;30 per hour", "password-code")
def check_reset_code():  # type: ignore[no-untyped-def]
    body = json_body()
    errors = Errors()
    identifier = _login_field(body, errors)
    code = _code_field(body, errors)
    errors.raise_if_any()
    return success_response(auth_service.check_reset_code(present(identifier), present(code)))


@bp.post("/password/reset-code")
@public
@rate_limit("10 per minute;30 per hour", "password-code")
def reset_password_code():  # type: ignore[no-untyped-def]
    body = json_body()
    errors = Errors()
    identifier = _login_field(body, errors)
    code = _code_field(body, errors)
    new_password = string_field(body, "new_password", errors, max_length=256, strip=False)
    check_new_password(new_password, "new_password", errors)
    errors.raise_if_any()
    return success_response(
        auth_service.reset_with_code(present(identifier), present(code), present(new_password))
    )


@bp.post("/password/reset")
@public
@rate_limit("10 per minute", "password-reset")
def reset_password():  # type: ignore[no-untyped-def]
    body = json_body()
    errors = Errors()
    token_hash = string_field(body, "token_hash", errors, max_length=512)
    new_password = string_field(body, "new_password", errors, max_length=256, strip=False)
    check_new_password(new_password, "new_password", errors)
    errors.raise_if_any()
    return success_response(auth_service.reset_password(present(token_hash), present(new_password)))


@bp.post("/password/change")
@require_auth(pending_ok=True)
def change_password():  # type: ignore[no-untyped-def]
    user = current_user()
    get_rate_limiter().check("5 per minute", "password-change", user.profile_id, client_ip())
    body = json_body()
    errors = Errors()
    current = string_field(body, "current_password", errors, max_length=256, strip=False)
    new_password = string_field(body, "new_password", errors, max_length=256, strip=False)
    check_new_password(new_password, "new_password", errors)
    if current and new_password and current == new_password:
        errors.add("new_password", "Choose a password different from your current one.")
    errors.raise_if_any()
    auth_service.change_password(user, present(current), present(new_password))
    return success_response({"message": "Password changed. Other devices have been signed out."})


@bp.get("/sessions")
@require_auth(pending_ok=True)
def sessions():  # type: ignore[no-untyped-def]
    return success_response(auth_service.list_sessions(current_user()))


@bp.delete("/sessions/<session_id>")
@require_auth(pending_ok=True)
def revoke_session(session_id: str):  # type: ignore[no-untyped-def]
    auth_service.revoke_session(current_user(), uuid_param(session_id))
    return success_response({"revoked": True})


# ------------------------------------------------- email verification (design v3)


@bp.get("/me")
@require_auth(pending_ok=True)
def auth_me():  # type: ignore[no-untyped-def]
    return success_response(auth_service.current_profile(current_user()))


@bp.get("/email-status")
@require_auth(pending_ok=True)
def email_status():  # type: ignore[no-untyped-def]
    return success_response(email_verification_service.email_status(current_user()))


@bp.post("/send-verification")
@require_auth(pending_ok=True)
def send_verification():  # type: ignore[no-untyped-def]
    user = current_user()
    get_rate_limiter().check("3 per hour;10 per day", "send-verification", user.profile_id)
    return success_response(email_verification_service.send_verification(user), status=202)


@bp.post("/verify-email-callback")
@public
@rate_limit("30 per hour", "verify-email")
def verify_email_callback():  # type: ignore[no-untyped-def]
    body = json_body()
    errors = Errors()
    token_hash = string_field(body, "token_hash", errors, max_length=200)
    token_type = string_field(body, "type", errors, max_length=30)
    hint = body.get("u")
    errors.raise_if_any()
    profile_hint = None
    if isinstance(hint, str) and re.fullmatch(r"[0-9a-fA-F-]{36}", hint):
        profile_hint = hint.lower()
    return success_response(
        email_verification_service.confirm(present(token_hash), present(token_type), profile_hint)
    )


@bp.post("/email/change")
@require_auth(pending_ok=True)
def change_email():  # type: ignore[no-untyped-def]
    user = current_user()
    get_rate_limiter().check("3 per hour;10 per day", "email-change", user.profile_id)
    body = json_body()
    errors = Errors()
    new_email = email_field(body, "new_email", errors)
    password = string_field(body, "password", errors, max_length=256, strip=False)
    errors.raise_if_any()
    return success_response(
        email_verification_service.change_email(user, present(new_email), present(password)),
        status=202,
    )


@bp.delete("/email/change")
@require_auth(pending_ok=True)
def cancel_email_change():  # type: ignore[no-untyped-def]
    return success_response(email_verification_service.cancel_email_change(current_user()))
