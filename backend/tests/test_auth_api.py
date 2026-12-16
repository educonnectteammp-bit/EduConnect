"""Authentication flows against a real (throwaway) PostgreSQL database."""

from __future__ import annotations

import time

import jwt
import pytest

from tests.support.api import ApiHarness
from tests.support.db import TEST_PASSWORD

pytestmark = pytest.mark.database


def audit_actions(api: ApiHarness, action: str) -> list[tuple[str, dict]]:
    with api.db.connect() as conn:
        return conn.execute(
            "select outcome, metadata from public.audit_logs "
            "where action = %s order by occurred_at",
            (action,),
        ).fetchall()


# ------------------------------------------------------------------------ login


@pytest.mark.parametrize(
    ("handle", "role", "app"),
    [
        ("superadmin", "SUPER_ADMIN", "staff"),
        ("admin.a", "COLLEGE_ADMIN", "staff"),
        ("teacher1", "TEACHER", "staff"),
        ("student1", "STUDENT", "portal"),
        ("parent1", "PARENT", "portal"),
    ],
)
def test_valid_login_for_every_role(api: ApiHarness, handle: str, role: str, app: str) -> None:
    response = api.login(handle, app=app)
    assert response.status_code == 200, response.get_json()
    data = response.get_json()["data"]
    assert data["token_type"] == "bearer"
    assert data["access_token"]
    assert data["refresh_token"]
    assert data["user"]["role"] == role
    assert data["user"]["email"] == api.email(handle)
    # The response never carries provider secrets.
    body = response.get_data(as_text=True)
    assert "service_role" not in body
    assert "apikey" not in body

    with api.db.connect() as conn:
        sessions = conn.execute(
            "select count(*) from public.user_sessions "
            "where profile_id = %s and revoked_at is null",
            (api.id(handle),),
        ).fetchone()
        last_login = conn.execute(
            "select last_login_at from public.profiles where id = %s", (api.id(handle),)
        ).fetchone()
    assert sessions == (1,)
    assert last_login
    assert last_login[0] is not None
    assert audit_actions(api, "auth.login")[-1][0] == "success"


def test_wrong_password_is_rejected_generically(api: ApiHarness) -> None:
    response = api.login("teacher1", password="Wrong-password-1")
    assert response.status_code == 401
    error = response.get_json()["error"]
    assert error["code"] == "invalid_credentials"
    unknown = api.client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@educonnect.test", "password": "Whatever-123", "app": "staff"},
    )
    # Same answer for an unknown account: no account enumeration.
    assert unknown.status_code == 401
    assert unknown.get_json()["error"] == error
    outcomes = [row[0] for row in audit_actions(api, "auth.login")]
    assert outcomes == ["denied", "denied"]


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"email": "not-an-email", "password": "x", "app": "staff"},
        {"email": "teacher1@educonnect.test", "app": "staff"},
        {"email": "teacher1@educonnect.test", "password": "x", "app": "root"},
        {"email": ["teacher1@educonnect.test"], "password": "x", "app": "staff"},
    ],
)
def test_malformed_login_requests(api: ApiHarness, body: dict) -> None:
    response = api.client.post("/api/v1/auth/login", json=body)
    assert response.status_code == 422
    assert response.get_json()["error"]["code"] == "validation_error"


@pytest.mark.parametrize(("handle", "app"), [("student1", "staff"), ("teacher1", "portal")])
def test_role_cannot_sign_in_to_the_other_app(api: ApiHarness, handle: str, app: str) -> None:
    response = api.login(handle, app=app)
    assert response.status_code == 403
    assert response.get_json()["error"]["code"] == "wrong_app"
    with api.db.connect() as conn:
        assert conn.execute(
            "select count(*) from public.user_sessions where profile_id = %s", (api.id(handle),)
        ).fetchone() == (0,)
    # The provider session that was opened is closed again.
    assert "sign_out:local" in api.provider.calls


def test_disabled_account_cannot_sign_in(api: ApiHarness) -> None:
    with api.db.connect() as conn:
        conn.execute(
            "update public.profiles set status = 'disabled', disabled_at = now() where id = %s",
            (api.id("teacher2"),),
        )
    response = api.login("teacher2")
    assert response.status_code == 403
    assert response.get_json()["error"]["code"] == "account_disabled"


def test_auth_user_without_profile_cannot_sign_in(api: ApiHarness) -> None:
    api.provider.add_user("stranger@educonnect.test", TEST_PASSWORD)
    response = api.client.post(
        "/api/v1/auth/login",
        json={"email": "stranger@educonnect.test", "password": TEST_PASSWORD, "app": "staff"},
    )
    assert response.status_code == 403
    assert response.get_json()["error"]["code"] == "account_not_provisioned"


def test_inactive_institution_blocks_sign_in_and_requests(api: ApiHarness) -> None:
    token = api.token("teacher1")
    with api.db.connect() as conn:
        conn.execute(
            "update public.institutions set status = 'inactive' where id = %s", (api.id("inst_a"),)
        )
    assert api.login("admin.a").get_json()["error"]["code"] == "institution_inactive"
    response = api.client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert response.get_json()["error"]["code"] == "institution_inactive"
    # Institution B and the super admin are unaffected.
    assert api.login("admin.b").status_code == 200
    assert api.login("superadmin").status_code == 200


def test_login_rate_limit(seeded_db) -> None:  # type: ignore[no-untyped-def]
    harness = ApiHarness.create(seeded_db, LOGIN_RATE_LIMIT="3 per minute")
    try:
        codes = [harness.login("teacher1", password="Wrong-pass-1").status_code for _ in range(4)]
        assert codes == [401, 401, 401, 429]
        limited = harness.login("teacher1")
        assert limited.status_code == 429
        assert int(limited.headers["Retry-After"]) >= 1
    finally:
        harness.close()


def test_per_account_rate_limit(api: ApiHarness) -> None:
    codes = [api.login("teacher1", password="Wrong-pass-1").status_code for _ in range(6)]
    assert codes[-1] == 429
    # Other accounts from the same address are not locked out by it.
    assert api.login("teacher2").status_code == 200


def test_first_login_activates_invited_account(api: ApiHarness) -> None:
    with api.db.connect() as conn:
        conn.execute(
            "update public.profiles set status = 'invited' where id = %s", (api.id("teacher3"),)
        )
    assert api.login("teacher3").get_json()["data"]["user"]["status"] == "active"


# --------------------------------------------------------- tokens and sessions


def test_protected_endpoint_requires_token(api: ApiHarness) -> None:
    for headers in ({}, {"Authorization": "Basic abc"}, {"Authorization": "Bearer "}):
        response = api.client.get("/api/v1/me", headers=headers)
        assert response.status_code == 401
        assert response.get_json()["error"]["code"] == "unauthorized"


def test_forged_and_expired_tokens_rejected(api: ApiHarness) -> None:
    api.token("teacher1")
    with api.db.connect() as conn:
        sid = conn.execute(
            "select id::text from public.user_sessions where profile_id = %s", (api.id("teacher1"),)
        ).fetchone()[0]
    forged = {
        "expired": api.provider.mint(api.id("teacher1"), sid, exp=int(time.time()) - 300),
        "other_secret": jwt.encode(
            {
                "sub": api.id("teacher1"),
                "session_id": sid,
                "aud": "authenticated",
                "iss": api.provider.issuer,
                "role": "authenticated",
                "iat": int(time.time()),
                "exp": int(time.time()) + 600,
            },
            "attacker-controlled-secret-0123456789",
            algorithm="HS256",
        ),
        "unknown_session": api.provider.mint(
            api.id("teacher1"), "00000000-0000-0000-0000-000000000001"
        ),
        "other_users_session": api.provider.mint(api.id("superadmin"), sid),
    }
    for name, token in forged.items():
        response = api.client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})
        assert response.status_code == 401, name


def test_role_claims_in_token_cannot_escalate(api: ApiHarness) -> None:
    api.token("student1")
    with api.db.connect() as conn:
        sid = conn.execute(
            "select id::text from public.user_sessions where profile_id = %s", (api.id("student1"),)
        ).fetchone()[0]
    token = api.provider.mint(
        api.id("student1"),
        sid,
        app_metadata={"role": "SUPER_ADMIN"},
        user_metadata={"role": "SUPER_ADMIN"},
        user_role="SUPER_ADMIN",
    )
    headers = {"Authorization": f"Bearer {token}"}
    me = api.client.get("/api/v1/me", headers=headers).get_json()["data"]
    assert me["role"] == "STUDENT"
    assert api.client.get("/api/v1/admin/users", headers=headers).status_code == 403


def test_logout_revokes_the_session(api: ApiHarness) -> None:
    headers = api.headers("teacher1")
    assert api.client.post("/api/v1/auth/logout", headers=headers, json={}).status_code == 200
    response = api.client.get("/api/v1/me", headers=headers)
    assert response.status_code == 401
    assert response.get_json()["error"]["code"] == "session_revoked"
    # The refresh token is dead too.
    refresh = api.client.post(
        "/api/v1/auth/refresh", json={"refresh_token": api.tokens["teacher1"]["refresh_token"]}
    )
    assert refresh.status_code == 401
    assert "sign_out:local" in api.provider.calls


def test_logout_everywhere(api: ApiHarness) -> None:
    first = api.login("parent1").get_json()["data"]["access_token"]
    second = api.login("parent1").get_json()["data"]["access_token"]
    response = api.client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {second}"},
        json={"scope": "global"},
    )
    assert response.status_code == 200
    for token in (first, second):
        assert (
            api.client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"}).status_code
            == 401
        )


def test_refresh_rotates_tokens(api: ApiHarness) -> None:
    api.login("student1")
    old = api.tokens["student1"]
    response = api.client.post("/api/v1/auth/refresh", json={"refresh_token": old["refresh_token"]})
    assert response.status_code == 200
    new = response.get_json()["data"]
    assert new["refresh_token"] != old["refresh_token"]
    me = api.client.get("/api/v1/me", headers={"Authorization": f"Bearer {new['access_token']}"})
    assert me.status_code == 200
    # Refresh tokens are single use.
    reused = api.client.post("/api/v1/auth/refresh", json={"refresh_token": old["refresh_token"]})
    assert reused.status_code == 401
    assert reused.get_json()["error"]["code"] == "invalid_refresh_token"


def test_refresh_refused_for_deactivated_account(api: ApiHarness) -> None:
    api.login("teacher2")
    with api.db.connect() as conn:
        conn.execute(
            "update public.profiles set status = 'disabled', disabled_at = now() where id = %s",
            (api.id("teacher2"),),
        )
    response = api.client.post(
        "/api/v1/auth/refresh", json={"refresh_token": api.tokens["teacher2"]["refresh_token"]}
    )
    assert response.status_code == 401
    assert response.get_json()["error"]["code"] == "account_disabled"


def test_session_listing_and_revocation(api: ApiHarness) -> None:
    other = api.login("admin.a").get_json()["data"]["access_token"]
    current = api.login("admin.a").get_json()["data"]["access_token"]
    headers = {"Authorization": f"Bearer {current}"}
    sessions = api.client.get("/api/v1/auth/sessions", headers=headers).get_json()["data"]
    assert len(sessions) == 2
    assert sum(s["current"] for s in sessions) == 1
    other_id = next(s["id"] for s in sessions if not s["current"])

    assert (
        api.client.delete(f"/api/v1/auth/sessions/{other_id}", headers=headers).status_code == 200
    )
    assert (
        api.client.get("/api/v1/me", headers={"Authorization": f"Bearer {other}"}).status_code
        == 401
    )
    assert api.client.get("/api/v1/me", headers=headers).status_code == 200
    # Already revoked, someone else's or malformed ids: 404.
    assert (
        api.client.delete(f"/api/v1/auth/sessions/{other_id}", headers=headers).status_code == 404
    )
    assert api.client.delete("/api/v1/auth/sessions/not-a-uuid", headers=headers).status_code == 404


def test_cannot_revoke_another_users_session(api: ApiHarness) -> None:
    api.login("teacher1")
    with api.db.connect() as conn:
        victim = conn.execute(
            "select id::text from public.user_sessions where profile_id = %s", (api.id("teacher1"),)
        ).fetchone()[0]
    response = api.delete(f"/auth/sessions/{victim}", "teacher2")
    assert response.status_code == 404
    assert api.get("/me", "teacher1").status_code == 200


def test_sign_out_every_other_device_sends_a_security_notice(api: ApiHarness) -> None:
    """S-73: others only, server-side, with a notice in the inbox."""
    phone = api.client.post(
        "/api/v1/auth/login",
        json={"email": api.email("parent1"), "password": TEST_PASSWORD, "app": "mobile"},
        headers={"X-Device-Name": "Redmi Note 12 <b>", "User-Agent": "okhttp/4.12.0"},
    ).get_json()["data"]["access_token"]
    current = api.login("parent1").get_json()["data"]["access_token"]
    headers = {"Authorization": f"Bearer {current}"}

    listed = api.client.get("/api/v1/auth/sessions", headers=headers).get_json()["data"]
    app_row = next(s for s in listed if s["app"] == "mobile")
    assert app_row["device_name"] == "Redmi Note 12 b"
    assert app_row["device_type"] == "phone"
    assert app_row["client"] == "EduConnect app"

    response = api.client.post("/api/v1/auth/logout", headers=headers, json={"scope": "others"})
    assert response.status_code == 200
    assert response.get_json()["data"]["sessions"] == 1
    assert (
        api.client.get("/api/v1/me", headers={"Authorization": f"Bearer {phone}"}).status_code
        == 401
    )
    assert api.client.get("/api/v1/me", headers=headers).status_code == 200
    assert "sign_out:others" in api.provider.calls

    inbox = api.client.get("/api/v1/me/notifications", headers=headers).get_json()["data"]
    items = inbox["items"] if isinstance(inbox, dict) else inbox
    notice = next(n for n in items if n["title"] == "Devices signed out of your account")
    assert "1 other device." in notice["body"]
    assert notice["link"] == "/account"

    # Nothing else to sign out: no second notice.
    again = api.client.post("/api/v1/auth/logout", headers=headers, json={"scope": "others"})
    assert again.get_json()["data"]["sessions"] == 0


def test_a_web_device_name_header_is_ignored(api: ApiHarness) -> None:
    response = api.client.post(
        "/api/v1/auth/login",
        json={"email": api.email("teacher1"), "password": TEST_PASSWORD, "app": "staff"},
        headers={
            "X-Device-Name": "Pretend phone",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0",
        },
    )
    token = response.get_json()["data"]["access_token"]
    rows = api.client.get(
        "/api/v1/auth/sessions", headers={"Authorization": f"Bearer {token}"}
    ).get_json()["data"]
    row = next(r for r in rows if r["current"])
    assert row["device_name"] == "Windows computer"
    assert row["client"] == "Edge browser"
    assert row["device_type"] == "computer"


# ---------------------------------------------------------------- passwords


def test_forgot_password_does_not_reveal_accounts(api: ApiHarness) -> None:
    known = api.client.post("/api/v1/auth/password/forgot", json={"email": api.email("parent1")})
    unknown = api.client.post(
        "/api/v1/auth/password/forgot", json={"email": "nobody@educonnect.test"}
    )
    assert known.status_code == unknown.status_code == 202
    assert known.get_json()["data"] == unknown.get_json()["data"]
    assert len(api.provider.sent_resets) == 1
    email, redirect_to, _ = api.provider.sent_resets[0]
    assert email == api.email("parent1")
    assert redirect_to == "http://localhost:5174/reset-password"  # portal app for parents


def test_password_reset_flow(api: ApiHarness) -> None:
    old_token = api.token("teacher1")
    api.client.post("/api/v1/auth/password/forgot", json={"email": api.email("teacher1")})
    _, redirect_to, token_hash = api.provider.sent_resets[-1]
    assert redirect_to == "http://localhost:5173/reset-password"  # staff app for teachers

    weak = api.client.post(
        "/api/v1/auth/password/reset", json={"token_hash": token_hash, "new_password": "short"}
    )
    assert weak.status_code == 422  # rejected before the one-time token is used

    response = api.client.post(
        "/api/v1/auth/password/reset",
        json={"token_hash": token_hash, "new_password": "Brand-new-passw0rd"},
    )
    assert response.status_code == 200, response.get_json()
    # Old sessions are gone, the old password no longer works, the new one does.
    assert (
        api.client.get("/api/v1/me", headers={"Authorization": f"Bearer {old_token}"}).status_code
        == 401
    )
    assert api.login("teacher1").status_code == 401
    assert api.login("teacher1", password="Brand-new-passw0rd").status_code == 200
    # The link is single use.
    again = api.client.post(
        "/api/v1/auth/password/reset",
        json={"token_hash": token_hash, "new_password": "Another-passw0rd"},
    )
    assert again.status_code == 400
    assert again.get_json()["error"]["code"] == "invalid_reset_token"


def test_password_change(api: ApiHarness) -> None:
    other_device = api.login("student1").get_json()["data"]["access_token"]
    headers = {
        "Authorization": f"Bearer {api.login('student1').get_json()['data']['access_token']}"
    }

    wrong = api.client.post(
        "/api/v1/auth/password/change",
        headers=headers,
        json={"current_password": "Not-my-passw0rd", "new_password": "Changed-passw0rd-1"},
    )
    assert wrong.status_code == 400
    assert wrong.get_json()["error"]["code"] == "invalid_current_password"

    ok = api.client.post(
        "/api/v1/auth/password/change",
        headers=headers,
        json={"current_password": TEST_PASSWORD, "new_password": "Changed-passw0rd-1"},
    )
    assert ok.status_code == 200, ok.get_json()
    assert api.client.get("/api/v1/me", headers=headers).status_code == 200  # this device stays in
    assert (
        api.client.get(
            "/api/v1/me", headers={"Authorization": f"Bearer {other_device}"}
        ).status_code
        == 401
    )
    assert api.login("student1", password="Changed-passw0rd-1").status_code == 200


def test_password_policy(api: ApiHarness) -> None:
    headers = api.headers("student1")
    for weak in ("short1", "onlyletterslong", "1234567890123"):
        response = api.client.post(
            "/api/v1/auth/password/change",
            headers=headers,
            json={"current_password": TEST_PASSWORD, "new_password": weak},
        )
        assert response.status_code == 422, weak
        assert "new_password" in response.get_json()["error"]["details"]


def test_me_returns_profile_and_permissions(api: ApiHarness) -> None:
    data = api.get("/me", "parent1").get_json()["data"]
    assert data["role"] == "PARENT"
    assert data["parent_id"] == api.id("parent1.parent")
    assert data["institution"]["code"] == "DEMO-POLY"
    assert "fees.read" in data["permissions"]
    assert "users.manage" not in data["permissions"]


# ------------------------------------------------------------ failure handling


def test_auth_not_configured_answers_503(seeded_db) -> None:  # type: ignore[no-untyped-def]
    from app import create_app
    from tests.conftest import make_settings

    app = create_app(make_settings(DATABASE_URL=seeded_db.url, DB_SSLMODE="disable"))
    try:
        client = app.test_client()
        login = client.post(
            "/api/v1/auth/login",
            json={"email": "a@educonnect.test", "password": "x", "app": "staff"},
        )
        assert login.status_code == 503
        assert login.get_json()["error"]["code"] == "auth_not_configured"
        me = client.get("/api/v1/me", headers={"Authorization": "Bearer abc"})
        assert me.status_code == 503
    finally:
        app.extensions["database"].close()


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("sign_in", "/auth/login", {"email": "teacher1@educonnect.test", "password": "x1",
                                    "app": "staff"}),
        ("refresh", "/auth/refresh", {"refresh_token": "abc"}),
        ("verify_recovery", "/auth/password/reset", {"token_hash": "abc",
                                                      "new_password": "Long-enough-1"}),
    ],
)  # fmt: skip
def test_identity_provider_outage_answers_503(
    api: ApiHarness, monkeypatch: pytest.MonkeyPatch, method: str, path: str, body: dict
) -> None:
    from services.auth.provider import AuthProviderError

    def down(*_args: object, **_kwargs: object) -> None:
        raise AuthProviderError("unreachable")

    monkeypatch.setattr(api.provider, method, down)
    response = api.post(path, json=body)
    assert response.status_code == 503
    assert response.get_json()["error"]["code"] == "service_unavailable"


def test_logout_succeeds_even_if_provider_is_down(
    api: ApiHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    from services.auth.provider import AuthProviderError

    headers = api.headers("teacher1")

    def down(*_args: object, **_kwargs: object) -> None:
        raise AuthProviderError("unreachable")

    monkeypatch.setattr(api.provider, "sign_out", down)
    assert api.client.post("/api/v1/auth/logout", headers=headers, json={}).status_code == 200
    # The API-side session is revoked regardless.
    assert api.client.get("/api/v1/me", headers=headers).status_code == 401


def test_forgot_password_hides_provider_failures(
    api: ApiHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    from services.auth.provider import AuthProviderError

    def down(*_args: object, **_kwargs: object) -> None:
        raise AuthProviderError("unreachable")

    monkeypatch.setattr(api.provider, "send_password_reset", down)
    response = api.client.post("/api/v1/auth/password/forgot", json={"email": api.email("parent1")})
    assert response.status_code == 202


def test_disabled_account_cannot_reset_password(api: ApiHarness) -> None:
    api.client.post("/api/v1/auth/password/forgot", json={"email": api.email("teacher2")})
    _, _, token_hash = api.provider.sent_resets[-1]
    with api.db.connect() as conn:
        conn.execute(
            "update public.profiles set status = 'disabled', disabled_at = now() where id = %s",
            (api.id("teacher2"),),
        )
    response = api.client.post(
        "/api/v1/auth/password/reset",
        json={"token_hash": token_hash, "new_password": "Brand-new-passw0rd"},
    )
    assert response.status_code == 403
    assert response.get_json()["error"]["code"] == "account_disabled"
    # Disabled accounts are not sent reset emails at all.
    sent = len(api.provider.sent_resets)
    api.client.post("/api/v1/auth/password/forgot", json={"email": api.email("teacher2")})
    assert len(api.provider.sent_resets) == sent
