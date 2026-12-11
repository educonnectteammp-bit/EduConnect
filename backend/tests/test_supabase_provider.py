"""Supabase Auth REST client, against a mocked HTTP API."""

from __future__ import annotations

import json

import httpx
import pytest
import respx

from services.auth.provider import (
    AuthProviderError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordRejectedError,
    UserAlreadyExistsError,
)
from services.auth.supabase import BAN_DURATION, SupabaseAuthProvider

BASE = "https://project.supabase.co"
AUTH = f"{BASE}/auth/v1"
ANON = "anon-public-key"
SERVICE = "eyJservice-role-secret"

TOKEN_BODY = {
    "access_token": "access.jwt",
    "refresh_token": "refresh-1",
    "token_type": "bearer",
    "expires_in": 3600,
    "expires_at": 1_900_000_000,
    "user": {"id": "11111111-1111-1111-1111-111111111111"},
}


@pytest.fixture
def provider() -> SupabaseAuthProvider:
    return SupabaseAuthProvider(url=BASE, anon_key=ANON, service_role_key=SERVICE)


@respx.mock
def test_sign_in_success_uses_anon_key_only(provider: SupabaseAuthProvider) -> None:
    route = respx.post(f"{AUTH}/token", params={"grant_type": "password"}).mock(
        return_value=httpx.Response(200, json=TOKEN_BODY)
    )
    session = provider.sign_in("a@b.test", "pw")
    assert session.access_token == "access.jwt"
    assert session.user_id == TOKEN_BODY["user"]["id"]
    request = route.calls.last.request
    assert request.headers["apikey"] == ANON
    assert SERVICE not in str(request.headers)
    assert json.loads(request.content) == {"email": "a@b.test", "password": "pw"}


@respx.mock
@pytest.mark.parametrize("code", ["invalid_credentials", "email_not_confirmed", "user_banned"])
def test_sign_in_failures_are_generic(provider: SupabaseAuthProvider, code: str) -> None:
    respx.post(f"{AUTH}/token").mock(
        return_value=httpx.Response(400, json={"code": 400, "error_code": code, "msg": "x"})
    )
    with pytest.raises(InvalidCredentialsError):
        provider.sign_in("a@b.test", "bad")


@respx.mock
def test_provider_outage_is_an_error(provider: SupabaseAuthProvider) -> None:
    respx.post(f"{AUTH}/token").mock(return_value=httpx.Response(503))
    with pytest.raises(AuthProviderError) as exc:
        provider.sign_in("a@b.test", "pw")
    assert not isinstance(exc.value, InvalidCredentialsError)


@respx.mock
def test_network_failure_is_an_error(provider: SupabaseAuthProvider) -> None:
    respx.post(f"{AUTH}/token").mock(side_effect=httpx.ConnectError("refused"))
    with pytest.raises(AuthProviderError):
        provider.sign_in("a@b.test", "pw")


@respx.mock
def test_refresh(provider: SupabaseAuthProvider) -> None:
    respx.post(f"{AUTH}/token", params={"grant_type": "refresh_token"}).mock(
        return_value=httpx.Response(200, json=TOKEN_BODY)
    )
    assert provider.refresh("refresh-0").refresh_token == "refresh-1"


@respx.mock
def test_refresh_rejected(provider: SupabaseAuthProvider) -> None:
    respx.post(f"{AUTH}/token").mock(
        return_value=httpx.Response(400, json={"error_code": "refresh_token_not_found"})
    )
    with pytest.raises(InvalidTokenError):
        provider.refresh("used")


@respx.mock
@pytest.mark.parametrize("status", [204, 401, 404])
def test_sign_out_tolerates_already_ended_sessions(
    provider: SupabaseAuthProvider, status: int
) -> None:
    route = respx.post(f"{AUTH}/logout").mock(return_value=httpx.Response(status))
    provider.sign_out("access.jwt", "global")
    request = route.calls.last.request
    assert request.url.params["scope"] == "global"
    assert request.headers["Authorization"] == "Bearer access.jwt"


@respx.mock
def test_password_reset_email_carries_redirect(provider: SupabaseAuthProvider) -> None:
    route = respx.post(f"{AUTH}/recover").mock(return_value=httpx.Response(200, json={}))
    provider.send_password_reset("a@b.test", "https://portal.test/reset-password")
    request = route.calls.last.request
    assert request.url.params["redirect_to"] == "https://portal.test/reset-password"


@respx.mock
def test_verify_recovery(provider: SupabaseAuthProvider) -> None:
    route = respx.post(f"{AUTH}/verify").mock(return_value=httpx.Response(200, json=TOKEN_BODY))
    provider.verify_recovery("hash")
    assert json.loads(route.calls.last.request.content) == {
        "type": "recovery",
        "token_hash": "hash",
    }


@respx.mock
def test_verify_recovery_expired(provider: SupabaseAuthProvider) -> None:
    respx.post(f"{AUTH}/verify").mock(
        return_value=httpx.Response(403, json={"error_code": "otp_expired"})
    )
    with pytest.raises(InvalidTokenError):
        provider.verify_recovery("hash")


@respx.mock
def test_update_password_weak(provider: SupabaseAuthProvider) -> None:
    respx.put(f"{AUTH}/user").mock(
        return_value=httpx.Response(422, json={"error_code": "weak_password"})
    )
    with pytest.raises(PasswordRejectedError):
        provider.update_password("access.jwt", "short")


@respx.mock
def test_admin_calls_use_service_key(provider: SupabaseAuthProvider) -> None:
    route = respx.post(f"{AUTH}/admin/users").mock(
        return_value=httpx.Response(200, json={"id": "22222222-2222-2222-2222-222222222222"})
    )
    assert provider.admin_create_user("new@b.test", "Passw0rd-long")
    request = route.calls.last.request
    assert request.headers["apikey"] == SERVICE
    assert request.headers["Authorization"] == f"Bearer {SERVICE}"
    assert json.loads(request.content)["email_confirm"] is True


@respx.mock
def test_new_style_secret_key_not_sent_as_bearer() -> None:
    provider = SupabaseAuthProvider(url=BASE, anon_key=ANON, service_role_key="sb_secret_abc")
    route = respx.put(f"{AUTH}/admin/users/uid").mock(return_value=httpx.Response(200, json={}))
    provider.admin_set_banned("uid", True)
    request = route.calls.last.request
    assert request.headers["apikey"] == "sb_secret_abc"
    assert "Authorization" not in request.headers
    assert json.loads(request.content) == {"ban_duration": BAN_DURATION}


@respx.mock
def test_admin_create_existing_user(provider: SupabaseAuthProvider) -> None:
    respx.post(f"{AUTH}/admin/users").mock(
        return_value=httpx.Response(422, json={"error_code": "email_exists"})
    )
    with pytest.raises(UserAlreadyExistsError):
        provider.admin_create_user("dup@b.test", "Passw0rd-long")


@respx.mock
def test_admin_find_user_pages_through_users(provider: SupabaseAuthProvider) -> None:
    first = [{"id": f"id-{i}", "email": f"u{i}@b.test"} for i in range(200)]
    respx.get(f"{AUTH}/admin/users", params={"page": "1"}).mock(
        return_value=httpx.Response(200, json={"users": first})
    )
    respx.get(f"{AUTH}/admin/users", params={"page": "2"}).mock(
        return_value=httpx.Response(200, json={"users": [{"id": "target", "email": "Me@B.test"}]})
    )
    assert provider.admin_find_user_id("me@b.test") == "target"
    respx.get(f"{AUTH}/admin/users", params={"page": "2"}).mock(
        return_value=httpx.Response(200, json={"users": []})
    )
    assert provider.admin_find_user_id("nobody@b.test") is None


@respx.mock
def test_unban_clears_ban(provider: SupabaseAuthProvider) -> None:
    route = respx.put(f"{AUTH}/admin/users/uid").mock(return_value=httpx.Response(200, json={}))
    provider.admin_set_banned("uid", False)
    assert json.loads(route.calls.last.request.content) == {"ban_duration": "none"}
