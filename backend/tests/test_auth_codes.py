"""Logging in with a mobile number (A-164) and choosing a new password with a 6-digit
email code (design v2). Seed: parent1 +919800000001, parent2 +919800000002 (portal)."""

from __future__ import annotations

from typing import Any

import psycopg
import pytest

from tests.support.api import ApiHarness
from tests.support.db import TEST_PASSWORD

pytestmark = pytest.mark.database

NEW_PASSWORD = "Brand-New-Passw0rd-5"


def login(api: ApiHarness, who: str, password: str = TEST_PASSWORD, app: str = "portal") -> Any:
    return api.client.post(
        "/api/v1/auth/login", json={"login": who, "password": password, "app": app}
    )


def error(response: Any) -> dict[str, Any]:
    return response.get_json()["error"]


def sql(api: ApiHarness, query: str, params: Any = None) -> list[tuple[Any, ...]]:
    with psycopg.connect(api.db.url) as conn:
        cursor = conn.execute(query, params)
        return cursor.fetchall() if cursor.description else []


# ----------------------------------------------------------------- mobile login


def test_login_with_email_or_mobile_number(api: ApiHarness) -> None:
    assert login(api, api.email("parent1")).status_code == 200
    for typed in ("9800000001", "+91 98000 00001", "098000-00001"):
        response = login(api, typed)
        assert response.status_code == 200, (typed, response.get_json())
        assert response.get_json()["data"]["user"]["email"] == api.email("parent1")
    # The older field name still works.
    older = api.client.post(
        "/api/v1/auth/login",
        json={"email": api.email("parent1"), "password": TEST_PASSWORD, "app": "portal"},
    )
    assert older.status_code == 200


def test_unknown_number_and_wrong_password_get_the_same_answer(api: ApiHarness) -> None:
    unknown = login(api, "9999999999")
    wrong = login(api, "9800000001", password="Not-The-Passw0rd")
    assert unknown.status_code == wrong.status_code == 401
    assert error(unknown) == error(wrong)
    bad = login(api, "12ab")
    assert bad.status_code == 422


def test_shared_mobile_number_asks_for_the_email(api: ApiHarness) -> None:
    sql(
        api,
        "update public.parents set phone = '+919800000001' where id = %s",
        (api.id("parent2.parent"),),
    )
    shared = login(api, "9800000001")
    assert shared.status_code == 409
    assert error(shared)["code"] == "phone_ambiguous"
    assert "Log in with your email" in error(shared)["message"]
    assert login(api, api.email("parent2")).status_code == 200


# ----------------------------------------------------------- reset with a code


def test_forgot_password_with_a_code(api: ApiHarness) -> None:
    email = api.email("parent1")
    old_session = login(api, email).get_json()["data"]["access_token"]
    asked = api.post("/auth/password/forgot-code", json={"login": "9800000001"})
    assert asked.status_code == 202
    code = api.last_code(email)
    assert "new EduConnect password" in api.emails[-1][2]

    wrong = "000000" if code != "000000" else "111111"
    bad = api.post("/auth/password/check-code", json={"login": email, "code": wrong})
    assert error(bad)["code"] == "invalid_code"
    ok = api.post("/auth/password/check-code", json={"login": email, "code": code})
    assert ok.get_json()["data"] == {"valid": True}

    # A weak password is refused and the code stays usable.
    weak = api.post(
        "/auth/password/reset-code",
        json={"login": email, "code": code, "new_password": "short"},
    )
    assert weak.status_code == 422
    done = api.post(
        "/auth/password/reset-code",
        json={"login": "9800000001", "code": code, "new_password": NEW_PASSWORD},
    )
    assert done.status_code == 200, done.get_json()
    assert done.get_json()["data"]["message"] == "Your password has been updated successfully."

    assert login(api, email).status_code == 401
    assert login(api, email, password=NEW_PASSWORD).status_code == 200
    # Every earlier session ended.
    me = api.client.get("/api/v1/me", headers={"Authorization": f"Bearer {old_session}"})
    assert me.status_code == 401
    # The code works once.
    again = api.post(
        "/auth/password/reset-code",
        json={"login": email, "code": code, "new_password": "Other-Passw0rd-6"},
    )
    assert again.status_code == 422
    actions = [r[0] for r in sql(api, "select action from public.audit_logs")]
    assert "auth.password_reset_requested" in actions
    assert "auth.password_reset" in actions


def test_forgot_password_says_the_same_for_unknown_accounts(api: ApiHarness) -> None:
    known = api.post("/auth/password/forgot-code", json={"login": api.email("parent1")})
    unknown = api.post("/auth/password/forgot-code", json={"login": "nobody@example.org"})
    number = api.post("/auth/password/forgot-code", json={"login": "9999999999"})
    assert known.status_code == unknown.status_code == number.status_code == 202
    assert known.get_json()["data"] == unknown.get_json()["data"] == number.get_json()["data"]
    assert [e[0] for e in api.emails] == [api.email("parent1")]
    guess = api.post(
        "/auth/password/reset-code",
        json={"login": "nobody@example.org", "code": "123456", "new_password": NEW_PASSWORD},
    )
    assert error(guess)["code"] == "invalid_code"


def test_disabled_accounts_get_no_code(api: ApiHarness) -> None:
    sql(
        api,
        "update public.profiles set status = 'disabled', disabled_at = now() where id = %s",
        (api.id("parent1"),),
    )
    api.post("/auth/password/forgot-code", json={"login": api.email("parent1")})
    assert api.emails == []
