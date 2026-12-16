"""Phase 12: Expo push for the mobile app (ADR-052, ADR-053).

Against a real database: who may sign in to the mobile app, registering and removing
push tokens, tokens tied to the login session, the worker turning in-app notifications
into push deliveries (mock Expo service), invalid tokens revoked, and how the Expo
answer is interpreted (unit tests with an httpx mock transport).
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import httpx
import psycopg
import pytest

from services.notifications import queue
from services.notifications.providers import Providers
from services.notifications.providers.base import PushMessage
from services.notifications.providers.expo import ExpoPushProvider, interpret
from services.notifications.providers.mock import (
    MockEmailProvider,
    MockPushProvider,
    MockWhatsAppProvider,
)
from services.notifications.worker import Worker
from tests.support.api import ApiHarness
from tests.test_notification_engine import data, deliveries, error, one, produce, sql
from tests.test_rls import as_user

TOKEN_A = "ExponentPushToken[parentPhoneAAAA1111]"
TOKEN_B = "ExponentPushToken[parentTabletBBBB2222]"
TOKEN_GONE = "ExponentPushToken[UnregisteredCCCC3333]"


@pytest.fixture
def mapi(seeded_db) -> Iterator[ApiHarness]:  # type: ignore[no-untyped-def]
    harness = ApiHarness.create(seeded_db)
    sql(
        harness,
        "update public.institutions set settings = settings || %s::jsonb where id = %s",
        (json.dumps({"quiet_hours_enabled": False}), harness.id("inst_a")),
    )
    yield harness
    harness.close()


def mobile(api: ApiHarness, handle: str) -> dict[str, str]:
    """Sign in to the mobile app; returns auth headers for that session."""
    response = api.login(handle, app="mobile")
    assert response.status_code == 200, response.get_json()
    return {"Authorization": f"Bearer {response.get_json()['data']['access_token']}"}


def register(api: ApiHarness, headers: dict[str, str], token: str, **extra: Any) -> Any:
    return api.client.post(
        "/api/v1/me/push-devices",
        headers=headers,
        json={"token": token, "platform": "android", "device_name": "Pixel 8", **extra},
    )


def unregister(api: ApiHarness, headers: dict[str, str], token: str, **extra: Any) -> Any:
    return api.client.delete(
        "/api/v1/me/push-devices", headers=headers, json={"token": token, **extra}
    )


def devices(api: ApiHarness, headers: dict[str, str]) -> list[dict[str, Any]]:
    return data(api.client.get("/api/v1/me/push-devices", headers=headers))["devices"]


def run_worker(api: ApiHarness, push: Any) -> dict[str, Any]:
    with psycopg.connect(api.db.url, autocommit=True) as conn:
        worker = Worker(
            conn,
            settings=api.app.extensions["settings"],
            providers=Providers(MockEmailProvider(), MockWhatsAppProvider(), push),
            name="push-test-worker",
            clock=lambda: datetime.now(UTC),
            limiter=queue.RateLimiter({"email": 1000, "whatsapp": 1000, "push": 1000}),
        )
        return worker.run_once()


# ------------------------------------------------------------------ who may sign in


@pytest.mark.parametrize("handle", ["parent1", "student1", "teacher1"])
def test_families_and_teachers_sign_in_to_the_mobile_app(mapi: ApiHarness, handle: str) -> None:
    assert mapi.login(handle, app="mobile").status_code == 200


def test_administrators_are_sent_to_the_web_dashboard(mapi: ApiHarness) -> None:
    response = mapi.login("admin.a", app="mobile")
    assert response.status_code == 403
    assert error(response)["code"] == "wrong_app"
    assert "staff dashboard on the web" in error(response)["message"]


# ------------------------------------------------------------------ registration


def test_register_list_and_remove_a_device(mapi: ApiHarness) -> None:
    headers = mobile(mapi, "parent1")
    response = register(mapi, headers, TOKEN_A, app_version="1.0.0")
    assert response.status_code == 201, response.get_json()
    body = data(response)
    assert body["push_enabled"] is True
    assert body["device"]["platform"] == "android"
    assert "token" not in body["device"]

    # Registering again (every app start) updates the same row.
    assert register(mapi, headers, TOKEN_A).status_code == 201
    listed = devices(mapi, headers)
    assert len(listed) == 1
    assert listed[0]["device_name"] == "Pixel 8"
    assert listed[0]["this_device"] is True
    assert "token" not in listed[0]
    audit = sql(
        mapi,
        "select count(*) from public.audit_logs where action = 'push_device.registered'",
    )
    assert audit[0][0] == 1

    assert data(unregister(mapi, headers, TOKEN_A))["removed"] is True
    assert devices(mapi, headers) == []
    # Idempotent: removing again is not an error.
    assert data(unregister(mapi, headers, TOKEN_A))["removed"] is False


def test_only_mobile_sessions_register_devices(mapi: ApiHarness) -> None:
    response = mapi.post("/me/push-devices", "parent1", {"token": TOKEN_A, "platform": "android"})
    assert response.status_code == 403
    assert error(response)["code"] == "not_mobile_session"


def test_register_validates_token_and_platform(mapi: ApiHarness) -> None:
    headers = mobile(mapi, "parent1")
    response = mapi.client.post(
        "/api/v1/me/push-devices",
        headers=headers,
        json={"token": "fcm:not-an-expo-token", "platform": "windows"},
    )
    assert response.status_code == 422
    assert set(error(response)["details"]) == {"token", "platform"}
    assert mapi.client.post("/api/v1/me/push-devices", json={}).status_code == 401


def test_a_token_moves_to_whoever_signs_in_on_the_phone(mapi: ApiHarness) -> None:
    parent = mobile(mapi, "parent1")
    student = mobile(mapi, "student1")
    register(mapi, parent, TOKEN_A)
    register(mapi, student, TOKEN_A)
    assert devices(mapi, parent) == []
    assert len(devices(mapi, student)) == 1
    # The parent cannot remove the student's device by knowing the token.
    assert data(unregister(mapi, parent, TOKEN_A))["removed"] is False
    assert len(devices(mapi, student)) == 1


def test_signing_out_stops_pushes_to_that_phone(mapi: ApiHarness) -> None:
    headers = mobile(mapi, "parent1")
    register(mapi, headers, TOKEN_A)
    assert mapi.client.post(
        "/api/v1/auth/logout", headers=headers, json={"scope": "local"}
    ).status_code in (200, 204)
    other = mobile(mapi, "parent1")
    assert devices(mapi, other) == []
    with psycopg.connect(mapi.db.url) as conn:
        from services import push_devices

        assert push_devices.active_tokens(conn, mapi.id("parent1")) == []


def test_device_tokens_are_private_under_row_level_security(mapi: ApiHarness) -> None:
    register(mapi, mobile(mapi, "parent1"), TOKEN_A)
    rows = sql(mapi, "select count(*) from public.push_devices")
    assert rows[0][0] == 1
    with psycopg.connect(mapi.db.url) as conn:
        for handle, expected in (("parent2", 0), ("admin.a", 0), ("parent1", 1)):
            with as_user(conn, mapi.id(handle)) as scoped:
                row = scoped.execute("select count(*) from public.push_devices").fetchone()
            assert row is not None
            assert row[0] == expected, handle


# ------------------------------------------------------------------ worker


def test_in_app_notifications_are_pushed_to_signed_in_devices(mapi: ApiHarness) -> None:
    headers = mobile(mapi, "parent1")
    register(mapi, headers, TOKEN_A)
    register(mapi, headers, TOKEN_B, device_name="Tablet")
    register(mapi, headers, TOKEN_GONE, device_name="Old phone")
    produce(mapi, code="fee_overdue", category="fee", priority="urgent")

    push = MockPushProvider()
    stats = run_worker(mapi, push)
    assert stats["accepted"] >= 1

    rows = deliveries(mapi, "d.channel = 'push'")
    row = one(rows, recipient_name="Demo Parent One")
    assert row["status"] == "accepted"
    assert row["destination"] == "mobile app"
    assert row["provider_message_id"].startswith("mock-push-")
    # Only parent1 has a device: nobody else gets a push row (not a skipped channel).
    assert len(rows) == 1

    [message] = push.sent
    assert set(message.tokens) == {TOKEN_A, TOKEN_B, TOKEN_GONE}
    assert message.urgent is True
    title, body = sql(
        mapi,
        "select n.title, n.body from public.notifications n "
        "join public.notification_deliveries d on d.notification_id = n.id "
        "where d.channel = 'push'",
    )[0]
    assert (message.title, message.body) == (title, body)
    assert message.data["recipient_id"]
    assert message.data["link"] == "/fees"  # S-62: a tap opens Fees
    # The token Expo no longer knows is revoked; the others stay.
    revoked = dict(
        sql(mapi, "select token, revoked_reason from public.push_devices order by token")
    )
    assert revoked[TOKEN_GONE] == "device_not_registered"
    assert revoked[TOKEN_A] is None
    assert revoked[TOKEN_B] is None


def test_no_push_row_without_a_device_and_cancel_after_sign_out(mapi: ApiHarness) -> None:
    produce(mapi, code="fee_overdue", category="fee", key="before-devices")
    run_worker(mapi, MockPushProvider())
    assert deliveries(mapi, "d.channel = 'push'") == []

    headers = mobile(mapi, "parent1")
    register(mapi, headers, TOKEN_A)
    produce(mapi, code="fee_overdue", category="fee", key="after-devices")
    with psycopg.connect(mapi.db.url, autocommit=True) as conn:
        from services.notifications import planner

        settings = mapi.app.extensions["settings"]
        planner.plan_pending(
            conn,
            app=settings,
            providers=Providers(MockEmailProvider(), MockWhatsAppProvider(), MockPushProvider()),
        )
    assert one(deliveries(mapi, "d.channel = 'push'"), status="pending")
    unregister(mapi, headers, TOKEN_A, reason="signed_out")
    run_worker(mapi, MockPushProvider())
    row = one(deliveries(mapi, "d.channel = 'push'"), status="cancelled")
    assert row["status_reason"] == "no_device"


def test_push_disabled_creates_no_push_rows(mapi: ApiHarness) -> None:
    register(mapi, mobile(mapi, "parent1"), TOKEN_A)
    produce(mapi, code="fee_overdue", category="fee")
    run_worker(mapi, None)
    assert deliveries(mapi, "d.channel = 'push'") == []


def test_push_appears_in_delivery_statistics(mapi: ApiHarness) -> None:
    register(mapi, mobile(mapi, "parent1"), TOKEN_A)
    produce(mapi, code="fee_overdue", category="fee")
    run_worker(mapi, MockPushProvider())
    stats = data(mapi.get("/admin/notifications/stats", "admin.a"))
    assert "push" in json.dumps(stats)
    log = data(mapi.get("/admin/notifications/deliveries?channel=push", "admin.a"))
    assert log
    assert stats["providers"]["push"] == {"provider": "mock", "access_token_set": False}


# ------------------------------------------------------------------ Expo answers


MESSAGE = PushMessage("d1", (TOKEN_A, TOKEN_GONE), "Fee overdue", "Please pay", {"k": "v"})


def test_interpret_mixed_tickets_accepts_and_reports_unregistered_tokens() -> None:
    result = interpret(
        MESSAGE,
        200,
        {
            "data": [
                {"status": "ok", "id": "ticket-1"},
                {"status": "error", "message": "gone", "details": {"error": "DeviceNotRegistered"}},
            ]
        },
        5,
    )
    assert result.outcome == "accepted"
    assert result.provider_message_id == "ticket-1"
    assert result.invalid_tokens == (TOKEN_GONE,)


def test_interpret_failures_and_retries() -> None:
    gone = {"status": "error", "message": "gone", "details": {"error": "DeviceNotRegistered"}}
    all_gone = interpret(MESSAGE, 200, {"data": [gone, gone]}, 1)
    assert all_gone.outcome == "failed"
    assert all_gone.contact_invalid is True
    assert all_gone.invalid_tokens == (TOKEN_A, TOKEN_GONE)

    rate = {"status": "error", "message": "slow", "details": {"error": "MessageRateExceeded"}}
    assert interpret(MESSAGE, 200, {"data": [rate, rate]}, 1).outcome == "retry"
    assert interpret(MESSAGE, 429, {}, 1).outcome == "retry"
    down = interpret(MESSAGE, 503, {}, 1)
    assert down.outcome == "retry"
    assert down.infrastructure is True
    refused = interpret(MESSAGE, 400, {"errors": [{"code": "VALIDATION_ERROR"}]}, 1)
    assert refused.outcome == "failed"
    assert refused.error_code == "VALIDATION_ERROR"
    creds = {"status": "error", "message": "bad", "details": {"error": "InvalidCredentials"}}
    assert interpret(MESSAGE, 200, {"data": [creds, creds]}, 1).infrastructure is True
    assert interpret(MESSAGE, 200, {"data": []}, 1).outcome == "unknown"


def test_expo_provider_sends_one_message_per_device() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["auth"] = request.headers.get("authorization")
        seen["body"] = json.loads(request.content)
        return httpx.Response(
            200, json={"data": [{"status": "ok", "id": "a"}, {"status": "ok", "id": "b"}]}
        )

    provider = ExpoPushProvider(
        url="https://exp.example/--/api/v2/push/send",
        access_token="expo-secret",
        transport=httpx.MockTransport(handler),
    )
    result = provider.send_push(MESSAGE)
    provider.close()
    assert result.outcome == "accepted"
    assert seen["auth"] == "Bearer expo-secret"
    assert [m["to"] for m in seen["body"]] == [TOKEN_A, TOKEN_GONE]
    assert seen["body"][0]["title"] == "Fee overdue"
    assert seen["body"][0]["data"] == {"k": "v"}
    assert seen["body"][0]["priority"] == "default"


def test_expo_provider_network_errors() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    def hang(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("no answer", request=request)

    for handler, outcome in ((refuse, "retry"), (hang, "unknown")):
        provider = ExpoPushProvider(
            url="https://exp.example/x", transport=httpx.MockTransport(handler)
        )
        assert provider.send_push(MESSAGE).outcome == outcome
        provider.close()
