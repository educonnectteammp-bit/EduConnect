"""Authentication endpoints.

POST   /auth/login              email + password + app (staff | portal) -> tokens + user
POST   /auth/refresh            refresh_token -> new tokens (session must still be live)
POST   /auth/logout             scope local (this device) | global (every device)
POST   /auth/password/forgot    email -> reset email if the account exists (same answer either way)
POST   /auth/password/reset     token_hash (from the email link) + new_password
POST   /auth/password/change    current_password + new_password (signed in)
GET    /auth/sessions           the caller's active sessions
DELETE /auth/sessions/<id>      revoke one of the caller's sessions
"""

from __future__ import annotations

from flask import Blueprint

from config import Settings
from middleware.auth import current_user, public, require_auth
from middleware.rate_limit import client_ip, get_rate_limiter, rate_limit
from services import auth_service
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
    email = email_field(body, "email", errors)
    password = string_field(body, "password", errors, max_length=256, strip=False)
    app = choice_field(body, "app", APPS, errors)
    errors.raise_if_any()
    # Slows password guessing against one account from many addresses.
    get_rate_limiter().check(PER_ACCOUNT_LOGIN_LIMIT, "login-account", present(email))
    return success_response(auth_service.login(present(email), present(password), present(app)))


@bp.post("/refresh")
@public
@rate_limit("30 per minute", "refresh")
def refresh():  # type: ignore[no-untyped-def]
    errors = Errors()
    token = string_field(json_body(), "refresh_token", errors, max_length=2048, strip=False)
    errors.raise_if_any()
    return success_response(auth_service.refresh(present(token)))


@bp.post("/logout")
@require_auth()
def logout():  # type: ignore[no-untyped-def]
    errors = Errors()
    scope = choice_field(json_body(), "scope", ("local", "global"), errors, default="local")
    errors.raise_if_any()
    auth_service.logout(current_user(), "global" if scope == "global" else "local")
    return success_response({"signed_out": True})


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
    auth_service.reset_password(present(token_hash), present(new_password))
    return success_response({"message": "Your password has been reset. Sign in again."})


@bp.post("/password/change")
@require_auth()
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
@require_auth()
def sessions():  # type: ignore[no-untyped-def]
    return success_response(auth_service.list_sessions(current_user()))


@bp.delete("/sessions/<session_id>")
@require_auth()
def revoke_session(session_id: str):  # type: ignore[no-untyped-def]
    auth_service.revoke_session(current_user(), uuid_param(session_id))
    return success_response({"revoked": True})
