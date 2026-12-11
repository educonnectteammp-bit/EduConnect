"""Supabase Auth (GoTrue) client over its REST API.

User-level calls use the public anon/publishable key; administrative calls use the
service-role/secret key. Both keys stay on the server.
"""

from __future__ import annotations

import logging
import time
from typing import Any

import httpx

from services.auth.provider import (
    AuthProviderError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordRejectedError,
    ProviderSession,
    SignOutScope,
    UserAlreadyExistsError,
)

logger = logging.getLogger(__name__)

# Long enough to be permanent; cleared with "none" when an account is reactivated.
BAN_DURATION = "876000h"


def _error_code(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return ""
    if not isinstance(body, dict):
        return ""
    return str(body.get("error_code") or body.get("error") or body.get("code") or "")


class SupabaseAuthProvider:
    def __init__(
        self,
        *,
        url: str,
        anon_key: str,
        service_role_key: str,
        timeout: float = 10.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._anon_key = anon_key
        self._service_key = service_role_key
        self._client = httpx.Client(
            base_url=f"{url.rstrip('/')}/auth/v1", timeout=timeout, transport=transport
        )

    # ------------------------------------------------------------------ helpers
    def _user_headers(self, access_token: str | None = None) -> dict[str, str]:
        headers = {"apikey": self._anon_key}
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        return headers

    def _admin_headers(self) -> dict[str, str]:
        headers = {"apikey": self._service_key}
        # Legacy service_role keys are JWTs and also go in Authorization; the newer
        # sb_secret_ keys are accepted in the apikey header only.
        if self._service_key.startswith("eyJ"):
            headers["Authorization"] = f"Bearer {self._service_key}"
        return headers

    def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        try:
            response = self._client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            logger.error("auth_provider_unreachable", extra={"path": path})
            raise AuthProviderError("identity provider unreachable") from exc
        if response.status_code >= 500 or response.status_code == 429:
            logger.error(
                "auth_provider_error",
                extra={"path": path, "status": response.status_code, "code": _error_code(response)},
            )
            raise AuthProviderError(f"identity provider returned {response.status_code}")
        return response

    @staticmethod
    def _session(body: dict[str, Any]) -> ProviderSession:
        try:
            expires_in = int(body["expires_in"])
            return ProviderSession(
                access_token=body["access_token"],
                refresh_token=body["refresh_token"],
                expires_in=expires_in,
                expires_at=int(body.get("expires_at") or time.time() + expires_in),
                user_id=body["user"]["id"],
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise AuthProviderError("unexpected token response") from exc

    # ---------------------------------------------------------------- user calls
    def sign_in(self, email: str, password: str) -> ProviderSession:
        response = self._request(
            "POST",
            "/token",
            params={"grant_type": "password"},
            json={"email": email, "password": password},
            headers=self._user_headers(),
        )
        if response.status_code != 200:
            # invalid_credentials, email_not_confirmed, user_banned, ... are all reported
            # to the caller as one generic failure.
            raise InvalidCredentialsError(_error_code(response) or "invalid_credentials")
        return self._session(response.json())

    def refresh(self, refresh_token: str) -> ProviderSession:
        response = self._request(
            "POST",
            "/token",
            params={"grant_type": "refresh_token"},
            json={"refresh_token": refresh_token},
            headers=self._user_headers(),
        )
        if response.status_code != 200:
            raise InvalidTokenError(_error_code(response) or "invalid_refresh_token")
        return self._session(response.json())

    def sign_out(self, access_token: str, scope: SignOutScope = "local") -> None:
        response = self._request(
            "POST", "/logout", params={"scope": scope}, headers=self._user_headers(access_token)
        )
        # 401/403/404: the session is already gone, which is what we wanted.
        if response.status_code not in (200, 204, 401, 403, 404):
            raise AuthProviderError(f"logout failed with {response.status_code}")

    def send_password_reset(self, email: str, redirect_to: str) -> None:
        response = self._request(
            "POST",
            "/recover",
            params={"redirect_to": redirect_to},
            json={"email": email},
            headers=self._user_headers(),
        )
        if response.status_code not in (200, 204):
            raise AuthProviderError(f"recover failed with {response.status_code}")

    def verify_recovery(self, token_hash: str) -> ProviderSession:
        response = self._request(
            "POST",
            "/verify",
            json={"type": "recovery", "token_hash": token_hash},
            headers=self._user_headers(),
        )
        if response.status_code != 200:
            raise InvalidTokenError(_error_code(response) or "invalid_recovery_token")
        return self._session(response.json())

    def update_password(self, access_token: str, new_password: str) -> None:
        response = self._request(
            "PUT",
            "/user",
            json={"password": new_password},
            headers=self._user_headers(access_token),
        )
        if response.status_code == 422 or response.status_code == 400:
            raise PasswordRejectedError(_error_code(response) or "password_rejected")
        if response.status_code == 401:
            raise InvalidTokenError("session expired")
        if response.status_code != 200:
            raise AuthProviderError(f"password update failed with {response.status_code}")

    # --------------------------------------------------------------- admin calls
    def admin_create_user(self, email: str, password: str | None) -> str:
        payload: dict[str, Any] = {"email": email, "email_confirm": True}
        if password:
            payload["password"] = password
        response = self._request(
            "POST", "/admin/users", json=payload, headers=self._admin_headers()
        )
        if response.status_code == 422 and _error_code(response) in (
            "email_exists",
            "user_already_exists",
        ):
            raise UserAlreadyExistsError(email)
        if response.status_code == 422:
            raise PasswordRejectedError(_error_code(response) or "user_rejected")
        if response.status_code not in (200, 201):
            raise AuthProviderError(f"create user failed with {response.status_code}")
        return str(response.json()["id"])

    def admin_find_user_id(self, email: str) -> str | None:
        target = email.strip().lower()
        page = 1
        while True:
            response = self._request(
                "GET",
                "/admin/users",
                params={"page": page, "per_page": 200},
                headers=self._admin_headers(),
            )
            if response.status_code != 200:
                raise AuthProviderError(f"list users failed with {response.status_code}")
            users = response.json().get("users", [])
            for user in users:
                if str(user.get("email", "")).lower() == target:
                    return str(user["id"])
            if len(users) < 200:
                return None
            page += 1

    def admin_set_banned(self, user_id: str, banned: bool) -> None:
        response = self._request(
            "PUT",
            f"/admin/users/{user_id}",
            json={"ban_duration": BAN_DURATION if banned else "none"},
            headers=self._admin_headers(),
        )
        if response.status_code != 200:
            raise AuthProviderError(f"ban update failed with {response.status_code}")

    def admin_update_email(self, user_id: str, email: str) -> None:
        """Change the sign-in email. The office has already checked the new address
        (contact change request, ADR-041), so it is confirmed at once."""
        response = self._request(
            "PUT",
            f"/admin/users/{user_id}",
            json={"email": email, "email_confirm": True},
            headers=self._admin_headers(),
        )
        if response.status_code == 422 and _error_code(response) in (
            "email_exists",
            "user_already_exists",
        ):
            raise UserAlreadyExistsError(email)
        if response.status_code != 200:
            raise AuthProviderError(f"email update failed with {response.status_code}")

    def admin_delete_user(self, user_id: str) -> None:
        response = self._request("DELETE", f"/admin/users/{user_id}", headers=self._admin_headers())
        if response.status_code not in (200, 204, 404):
            raise AuthProviderError(f"delete user failed with {response.status_code}")
