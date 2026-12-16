"""Phase 8: the notification engine end to end, against a real database.

Producers write notifications in their own transaction; the worker (run here in-process
with the mock providers, or a test provider) plans them into email / WhatsApp
deliveries, sends them, retries, dead-letters; provider webhooks (posted over HTTP with
real signatures) move them to delivered / read / failed. Admin and portal endpoints are
called as the seeded users.

Seed (college A): student1 (login) -> parent1 + parent2; student2 (no login) -> parent3
(no login); student3 (login) -> parent1. College B: admin.b, student.b, parent.b.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
import pytest

from services import notify
from services.notifications import planner, queue
from services.notifications.providers import Providers
from services.notifications.providers.base import SendResult
from services.notifications.providers.mock import MockEmailProvider, MockWhatsAppProvider
from services.notifications.worker import Worker
from tests.support.api import ApiHarness

APP_SECRET = "test-app-secret"
VERIFY_TOKEN = "test-verify-token"
BREVO_SECRET = "test-brevo-secret"
IST = ZoneInfo("Asia/Kolkata")


def data(response: Any) -> Any:
    body = response.get_json()
    assert body["success"], body
    return body["data"]


def error(response: Any) -> dict[str, Any]:
    return response.get_json()["error"]


def sql(api: ApiHarness, query: str, params: Any = None) -> list[tuple[Any, ...]]:
    with psycopg.connect(api.db.url) as conn:
        cursor = conn.execute(query, params)
        return cursor.fetchall() if cursor.description else []


@pytest.fixture
def napi(seeded_db) -> Iterator[ApiHarness]:  # type: ignore[no-untyped-def]
    harness = ApiHarness.create(
        seeded_db,
        BREVO_WEBHOOK_SECRET=BREVO_SECRET,
        WHATSAPP_APP_SECRET=APP_SECRET,
        WHATSAPP_VERIFY_TOKEN=VERIFY_TOKEN,
    )
    # WhatsApp on for college A; quiet hours off so tests do not depend on the time of day.
    sql(
        harness,
        "update public.institutions set settings = settings || %s::jsonb where id = %s",
        (
            json.dumps({"channel_whatsapp": True, "quiet_hours_enabled": False}),
            harness.id("inst_a"),
        ),
    )
    yield harness
    harness.close()


@dataclass
class Engine:
    api: ApiHarness
    email: Any = field(default_factory=MockEmailProvider)
    whatsapp: Any = field(default_factory=MockWhatsAppProvider)

    def run(self, at: datetime | None = None) -> dict[str, Any]:
        settings = self.api.app.extensions["settings"]
        with psycopg.connect(self.api.db.url, autocommit=True) as conn:
            worker = Worker(
                conn,
                settings=settings,
                providers=Providers(self.email, self.whatsapp),
                name="test-worker",
                clock=(lambda: at) if at else (lambda: datetime.now(UTC)),
                limiter=queue.RateLimiter({"email": 1000, "whatsapp": 1000}),
            )
            return worker.run_once()


def produce(
    api: ApiHarness,
    *,
    code: str = "fee_overdue",
    category: str = "fee",
    students: tuple[str, ...] = ("student1",),
    to_students: bool = False,
    priority: str = "important",
    key: str | None = None,
    extra: dict[str, Any] | None = None,
) -> int:
    """What a producing module does: one in-app notification per person, in its own
    transaction, nothing sent."""
    key = key or uuid.uuid4().hex
    source = str(uuid.uuid4())
    with psycopg.connect(api.db.url) as conn:
        recipients = notify.students_and_guardians(
            conn, [api.id(f"{s}.student") for s in students], students=to_students
        )
        return notify.send(
            conn,
            institution=api.id("inst_a"),
            category=category,
            template_code=code,
            recipients=recipients,
            key=lambda r: f"test:{key}:{r.student_id}:{r.key}",
            message=lambda r: (f"Test {code}", f"Dear {r.name}, a test message."),
            data=lambda r: {
                "student_id": r.student_id,
                "student_name": r.student_name,
                "fee_name": "Tuition fee",
                "balance": "12500.00",
                "due_date": "2026-11-30",
                **(extra or {}),
            },
            source_type="test",
            source_id=source,
            created_by=None,
            priority=priority,
        )


def deliveries(api: ApiHarness, where: str = "true", params: Any = None) -> list[dict[str, Any]]:
    with psycopg.connect(api.db.url) as conn, conn.cursor() as cur:
        cur.execute(
            "select d.id::text as id, d.channel, d.status, d.status_reason, d.destination, "
            "d.recipient_kind, d.recipient_name, d.provider_message_id, d.attempt_count, "
            "d.max_attempts, d.next_attempt_at, d.failure_code, d.subject, d.content, "
            "d.trigger_code, d.template_code, d.parent_id::text as parent_id "
            f"from public.notification_deliveries d where {where} "
            "order by d.created_at, d.recipient_name, d.channel",
            params,
        )
        columns = [c.name for c in cur.description or []]
        return [dict(zip(columns, row, strict=True)) for row in cur.fetchall()]


def one(rows: list[dict[str, Any]], **match: Any) -> dict[str, Any]:
    found = [r for r in rows if all(r[k] == v for k, v in match.items())]
    assert len(found) == 1, (match, rows)
    return found[0]


def consent(api: ApiHarness, parent: str = "parent1") -> None:
    response = api.put(
        f"/admin/notifications/parents/{api.id(f'{parent}.parent')}/preferences",
        "admin.a",
        {"whatsapp_consent": True, "consent_source": "admission_form"},
    )
    assert response.status_code == 200, response.get_json()


def approve(api: ApiHarness, *codes: str) -> None:
    """Register the suggested WhatsApp templates and read their status from 'Meta'."""
    templates = {
        t["code"]: t
        for t in data(api.get("/admin/notifications/templates", "admin.a"))["templates"]
    }
    for code in codes:
        suggestion = templates[code]["whatsapp_suggestion"]
        response = api.put(
            f"/admin/notifications/templates/{code}/whatsapp",
            "admin.a",
            {
                "template_name": suggestion["name"],
                "provider_language": "en",
                "parameters": suggestion["parameters"],
                "body": suggestion["body"],
            },
        )
        assert response.status_code == 200, response.get_json()
    synced = data(api.post("/admin/notifications/templates/whatsapp/sync", "admin.a"))
    assert synced["summary"]["approved"] >= len(codes)


def brevo_post(api: ApiHarness, payload: Any, secret: str | None = BREVO_SECRET) -> Any:
    headers = {"Authorization": f"Bearer {secret}"} if secret else {}
    return api.client.post("/api/v1/webhooks/brevo", json=payload, headers=headers)


def meta_post(api: ApiHarness, payload: Any, secret: str = APP_SECRET) -> Any:
    raw = json.dumps(payload).encode()
    signature = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return api.client.post(
        "/api/v1/webhooks/whatsapp",
        data=raw,
        headers={"X-Hub-Signature-256": signature, "Content-Type": "application/json"},
    )


def meta_statuses(*statuses: dict[str, Any]) -> dict[str, Any]:
    return {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "id": "9876543210",
                "changes": [
                    {
                        "field": "messages",
                        "value": {"messaging_product": "whatsapp", "statuses": list(statuses)},
                    }
                ],
            }
        ],
    }


def meta_text(sender: str, text: str) -> dict[str, Any]:
    return {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "id": "9876543210",
                "changes": [
                    {
                        "field": "messages",
                        "value": {
                            "messaging_product": "whatsapp",
                            "messages": [
                                {
                                    "from": sender,
                                    "id": f"wamid.IN{uuid.uuid4().hex}",
                                    "timestamp": "1765180000",
                                    "type": "text",
                                    "text": {"body": text},
                                }
                            ],
                        },
                    }
                ],
            }
        ],
    }


# ------------------------------------------------------------------ planning and sending


def test_requests_only_record_and_the_worker_plans_each_channel(napi: ApiHarness) -> None:
    assert produce(napi, to_students=True) == 3  # student1, parent1, parent2
    assert deliveries(napi) == []  # nothing is sent while the producer runs
    pending = sql(napi, "select count(*) from public.notifications where planned_at is null")
    assert pending[0][0] >= 3

    engine = Engine(napi)
    stats = engine.run()
    assert stats["planned"]["notifications"] >= 3
    rows = deliveries(napi)
    # Fee messages go to guardians only; students are told nothing by email or WhatsApp.
    assert (
        one(rows, recipient_kind="student", channel="email")["status_reason"] == "not_for_students"
    )
    for parent in ("Demo Parent One", "Demo Parent Two"):
        email = one(rows, recipient_name=parent, channel="email")
        assert email["status"] == "accepted"
        assert email["provider_message_id"]
        assert email["subject"] == "Fee pending: Tuition fee for Demo Student One"
        whatsapp = one(rows, recipient_name=parent, channel="whatsapp")
        assert (whatsapp["status"], whatsapp["status_reason"]) == ("skipped", "no_consent")
    assert len(engine.email.sent) == 2
    assert "12,500.00" in engine.email.sent[0].text
    status = sql(
        napi,
        "select distinct n.status from public.notifications n "
        "join public.notification_deliveries d on d.notification_id = n.id",
    )
    assert {s for (s,) in status} == {"sent"}
    # A second run plans nothing again and sends nothing twice.
    again = engine.run()
    assert again["planned"]["notifications"] == 0
    assert again["sent"] == 0
    assert len(deliveries(napi)) == len(rows)


def test_producers_are_idempotent(napi: ApiHarness) -> None:
    assert produce(napi, key="same") == 2
    assert produce(napi, key="same") == 0
    Engine(napi).run()
    Engine(napi).run()
    assert len(deliveries(napi, "channel = 'email'")) == 2


def test_whatsapp_needs_recorded_consent_and_an_approved_template(napi: ApiHarness) -> None:
    engine = Engine(napi)
    # Consent needs a source.
    refused = napi.put(
        f"/admin/notifications/parents/{napi.id('parent1.parent')}/preferences",
        "admin.a",
        {"whatsapp_consent": True},
    )
    assert refused.status_code == 409
    consent(napi)
    produce(napi)
    engine.run()
    rows = deliveries(napi, "channel = 'whatsapp'")
    assert one(rows, recipient_name="Demo Parent One")["status_reason"] == "template_not_approved"
    assert one(rows, recipient_name="Demo Parent Two")["status_reason"] == "no_consent"

    approve(napi, "fee_overdue")
    produce(napi)
    engine.run()
    sent = one(
        deliveries(napi, "channel = 'whatsapp' and status = 'accepted'"),
        recipient_name="Demo Parent One",
    )
    assert sent["destination"] == "+919800000001"
    assert sent["content"]["template"] == "educonnect_fee_pending"
    assert sent["content"]["parameters"][:3] == [
        "Demo Parent One",
        "Tuition fee",
        "Demo Student One",
    ]
    message = engine.whatsapp.sent[-1]
    assert message.to_phone == "+919800000001"
    assert message.template == "educonnect_fee_pending"

    # Consent belongs to the number: a new number needs a new opt-in.
    sql(
        napi,
        "update public.parents set whatsapp_phone = '+919811111111' where id = %s",
        (napi.id("parent1.parent"),),
    )
    produce(napi)
    engine.run()
    latest = deliveries(
        napi,
        "channel = 'whatsapp' and parent_id = %s order by created_at desc limit 1 --",
        (napi.id("parent1.parent"),),
    )
    assert latest[0]["status_reason"] == "no_consent"


def test_routine_announcements_do_not_use_whatsapp(napi: ApiHarness) -> None:
    consent(napi)
    approve(napi, "announcement_published")
    produce(napi, code="announcement_published", category="announcement", priority="normal")
    Engine(napi).run()
    row = one(deliveries(napi, "channel = 'whatsapp'"), recipient_name="Demo Parent One")
    assert row["status_reason"] == "routine_priority"


def test_trigger_and_college_switches(napi: ApiHarness) -> None:
    consent(napi)
    approve(napi, "fee_overdue")
    teacher = napi.put("/admin/notifications/settings", "teacher1", {"triggers": {}})
    assert teacher.status_code == 403
    bad = napi.put(
        "/admin/notifications/settings",
        "admin.a",
        {"triggers": {"fee_overdue": {"enabled": True, "channels": ["sms"]}}},
    )
    assert bad.status_code == 422
    saved = data(
        napi.put(
            "/admin/notifications/settings",
            "admin.a",
            {"triggers": {"fee_overdue": {"enabled": True, "channels": ["email"]}}},
        )
    )
    fee = next(t for t in saved["triggers"] if t["code"] == "fee_overdue")
    assert fee["channels"] == ["email"]
    assert fee["customised"]
    produce(napi)
    Engine(napi).run()
    assert (
        one(deliveries(napi, "channel = 'whatsapp'"), recipient_name="Demo Parent One")[
            "status_reason"
        ]
        == "channel_off"
    )

    data(
        napi.put(
            "/admin/notifications/settings",
            "admin.a",
            {"triggers": {"fee_overdue": {"enabled": False, "channels": ["email", "whatsapp"]}}},
        )
    )
    produce(napi)
    Engine(napi).run()
    latest = deliveries(napi, "status_reason = 'trigger_off'")
    assert len(latest) == 4  # two guardians, two channels

    data(
        napi.put(
            "/admin/notifications/settings",
            "admin.a",
            {
                "triggers": {"fee_overdue": {"enabled": True, "channels": ["email", "whatsapp"]}},
                "college": {"channel_whatsapp": False},
            },
        )
    )
    produce(napi)
    Engine(napi).run()
    assert deliveries(napi, "status_reason = 'college_channel_off'")
    wrong = napi.put(
        "/admin/notifications/settings", "admin.a", {"college": {"periods_per_day": 3}}
    )
    assert wrong.status_code == 422
    audit = sql(
        napi,
        "select count(*) from public.audit_logs where action = 'notification.triggers_updated'",
    )
    assert audit[0][0] == 3


def test_quiet_hours_hold_routine_messages_but_not_urgent_ones(napi: ApiHarness) -> None:
    sql(
        napi,
        "update public.institutions set settings = settings || '{\"quiet_hours_enabled\": true}' "
        "where id = %s",
        (napi.id("inst_a"),),
    )
    # Tomorrow night, college time: always after the notifications are created
    # (the planner only picks up notifications already due at the time it runs).
    tomorrow = datetime.now(IST).date() + timedelta(days=1)
    night = datetime.combine(tomorrow, time(22, 15), tzinfo=IST).astimezone(UTC)
    morning = tomorrow + timedelta(days=1)
    produce(napi, priority="important", key="routine")
    produce(napi, priority="urgent", key="urgent")
    engine = Engine(napi)
    engine.run(at=night)
    emails = deliveries(napi, "channel = 'email'")
    held = [r for r in emails if r["status"] == "pending"]
    sent = [r for r in emails if r["status"] == "accepted"]
    assert len(held) == 2
    assert len(sent) == 2
    assert {r["next_attempt_at"].astimezone(IST) for r in held} == {
        datetime.combine(morning, time(7, 0), tzinfo=IST)
    }
    engine.run(at=datetime.combine(morning, time(7, 1), tzinfo=IST).astimezone(UTC))
    assert {r["status"] for r in deliveries(napi, "channel = 'email'")} == {"accepted"}


def test_the_same_message_is_not_sent_twice_to_a_shared_number(napi: ApiHarness) -> None:
    sql(
        napi,
        "update public.parents set whatsapp_phone = '+919800000001' where id = %s",
        (napi.id("parent2.parent"),),
    )
    consent(napi, "parent1")
    consent(napi, "parent2")
    approve(napi, "fee_overdue")
    produce(napi)
    Engine(napi).run()
    rows = deliveries(napi, "channel = 'whatsapp'")
    assert sorted((r["status"], r["status_reason"]) for r in rows) == [
        ("accepted", None),
        ("skipped", "duplicate"),
    ]


def test_missing_contact_is_recorded(napi: ApiHarness) -> None:
    sql(napi, "update public.parents set email = null where id = %s", (napi.id("parent3.parent"),))
    produce(napi, students=("student2",))
    Engine(napi).run()
    rows = deliveries(napi)
    assert one(rows, channel="email")["status_reason"] == "no_contact"
    # parent3 has no login and nothing could be sent: nobody was reached.
    status = sql(
        napi,
        "select n.status from public.notifications n join public.notification_recipients r "
        "on r.notification_id = n.id where r.parent_id = %s",
        (napi.id("parent3.parent"),),
    )
    assert status[-1][0] == "failed"


# ------------------------------------------------------------------ retries and failures


def test_temporary_failures_back_off_then_dead_letter_then_manual_retry(napi: ApiHarness) -> None:
    sql(
        napi,
        "update public.parents set email = 'parent1+down@educonnect.test' where id = %s",
        (napi.id("parent1.parent"),),
    )
    produce(napi)
    engine = Engine(napi)
    start = datetime.now(UTC)
    engine.run(at=start)
    row = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert row["status"] == "retry_scheduled"
    assert row["attempt_count"] == 1
    wait = (row["next_attempt_at"] - start).total_seconds()
    assert 54 <= wait <= 66
    # Not due yet: nothing happens.
    engine.run(at=start + timedelta(seconds=10))
    assert (
        one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")[
            "attempt_count"
        ]
        == 1
    )
    for day in range(1, 5):
        engine.run(at=start + timedelta(days=day))
    row = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert row["status"] == "dead"
    assert row["attempt_count"] == 5
    assert row["failure_code"] == "http_503"
    attempts = sql(
        napi,
        "select attempt_no, http_status, retryable from public.notification_attempts "
        "where delivery_id = %s order by attempt_no",
        (row["id"],),
    )
    assert attempts == [(n, 503, True) for n in range(1, 6)]
    # The other guardian was not held up by this one.
    assert (
        one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent Two")["status"]
        == "accepted"
    )

    detail = data(napi.get(f"/admin/notifications/deliveries/{row['id']}", "admin.a"))
    assert detail["can_retry"]
    assert len(detail["attempts"]) == 5
    assert (
        napi.post(f"/admin/notifications/deliveries/{row['id']}/retry", "teacher1").status_code
        == 403
    )
    assert (
        napi.post(f"/admin/notifications/deliveries/{row['id']}/retry", "admin.b").status_code
        == 404
    )
    # The office corrects the address, then retries: the retry goes to the new one.
    sql(
        napi,
        "update public.parents set email = 'parent1@educonnect.test' where id = %s",
        (napi.id("parent1.parent"),),
    )
    queued = data(napi.post(f"/admin/notifications/deliveries/{row['id']}/retry", "admin.a"))
    assert queued["queued"] == [row["id"]]
    again = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert (again["status"], again["max_attempts"]) == ("pending", 8)
    assert again["destination"] == "parent1@educonnect.test"
    assert (
        sql(
            napi,
            "select count(*) from public.audit_logs where action = 'notification.delivery_retried'",
        )[0][0]
        == 1
    )
    accepted = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent Two")
    conflict = napi.post(f"/admin/notifications/deliveries/{accepted['id']}/retry", "admin.a")
    assert conflict.status_code == 409
    engine.run()
    final = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert (final["status"], final["attempt_count"]) == ("accepted", 6)


def test_a_flaky_provider_succeeds_on_the_next_attempt(napi: ApiHarness) -> None:
    sql(
        napi,
        "update public.parents set email = 'parent2+flaky@educonnect.test' where id = %s",
        (napi.id("parent2.parent"),),
    )
    produce(napi)
    engine = Engine(napi)
    now = datetime.now(UTC)
    engine.run(at=now)
    assert (
        one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent Two")["status"]
        == "retry_scheduled"
    )
    engine.run(at=now + timedelta(minutes=2))
    row = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent Two")
    assert row["status"] == "accepted"
    assert row["attempt_count"] == 2


def test_permanent_failure_marks_the_contact(napi: ApiHarness) -> None:
    sql(
        napi,
        "update public.parents set email = 'parent1+reject@educonnect.test' where id = %s",
        (napi.id("parent1.parent"),),
    )
    produce(napi)
    engine = Engine(napi)
    engine.run()
    row = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert (row["status"], row["attempt_count"]) == ("failed", 1)
    flagged = sql(
        napi,
        "select email_failed_at is not null from public.parents where id = %s",
        (napi.id("parent1.parent"),),
    )
    assert flagged[0][0]
    issues = data(napi.get("/admin/notifications/contact-issues", "admin.a"))
    assert [i["full_name"] for i in issues] == ["Demo Parent One"]
    produce(napi)
    engine.run()
    latest = deliveries(napi, "channel = 'email' and parent_id = %s", (napi.id("parent1.parent"),))
    assert latest[-1]["status_reason"] == "contact_invalid"
    # Correcting the address clears the mark.
    sql(
        napi,
        "update public.parents set email = 'parent1.new@educonnect.test' where id = %s",
        (napi.id("parent1.parent"),),
    )
    assert data(napi.get("/admin/notifications/contact-issues", "admin.a")) == []


def test_provider_outage_pauses_the_channel(napi: ApiHarness) -> None:
    for parent in ("parent1", "parent2", "parent3"):
        sql(
            napi,
            "update public.parents set email = %s where id = %s",
            (f"{parent}+down@educonnect.test", napi.id(f"{parent}.parent")),
        )
    produce(napi, students=("student1", "student2", "student3"))
    stats = Engine(napi).run()
    assert stats["retry_scheduled"] == 3
    assert stats["paused"] == 1
    rows = deliveries(napi, "channel = 'email'")
    assert sorted(r["attempt_count"] for r in rows) == [0, 1, 1, 1]
    assert {r["status"] for r in rows} == {"retry_scheduled"}


def test_unknown_outcome_is_not_retried_automatically(napi: ApiHarness) -> None:
    sql(
        napi,
        "update public.parents set email = 'parent1+timeout@educonnect.test' where id = %s",
        (napi.id("parent1.parent"),),
    )
    produce(napi)
    engine = Engine(napi)
    engine.run()
    row = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert (row["status"], row["failure_code"]) == ("failed", "no_response")
    engine.run(at=datetime.now(UTC) + timedelta(days=1))
    assert (
        one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")[
            "attempt_count"
        ]
        == 1
    )


def test_a_crashed_worker_leaves_outcome_unknown_until_the_provider_confirms(
    napi: ApiHarness,
) -> None:
    produce(napi)
    settings = napi.app.extensions["settings"]
    now = datetime.now(UTC)
    with psycopg.connect(napi.db.url, autocommit=True) as conn:
        planner.plan_pending(
            conn,
            app=settings,
            providers=Providers(MockEmailProvider(), MockWhatsAppProvider()),
            now=now,
        )
        claimed = queue.claim(
            conn, now=now, worker="crashed", limit=10, lease_seconds=120, channels=("email",)
        )
    assert len(claimed) == 2  # ... and the worker dies here, mid-send
    Engine(napi).run(at=now + timedelta(minutes=5))
    row = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert (row["status"], row["failure_code"]) == ("failed", "outcome_unknown")
    # Brevo's webhook proves it was accepted after all.
    response = brevo_post(
        napi,
        {
            "event": "delivered",
            "email": "parent1@educonnect.test",
            "message-id": "<late@smtp-relay.mailin.fr>",
            "ts_epoch": 1765180000000,
            "X-Mailin-custom": f"delivery:{row['id']}",
        },
    )
    assert data(response)["applied"] == 1
    row = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert (row["status"], row["provider_message_id"]) == (
        "delivered",
        "<late@smtp-relay.mailin.fr>",
    )


def test_messages_no_longer_relevant_are_cancelled(napi: ApiHarness) -> None:
    created = data(
        napi.post(
            "/announcements",
            "admin.a",
            {
                "title": "Library closed",
                "body": "The library is closed on Friday.",
                "kind": "notice",
                "priority": "normal",
                "targets": [{"target_type": "division", "target_id": napi.id("a.co3a")}],
                "audiences": ["students", "parents"],
            },
        )
    )
    data(napi.post(f"/announcements/{created['id']}/publish", "admin.a"))
    data(napi.post(f"/announcements/{created['id']}/archive", "admin.a"))
    stats = Engine(napi).run()
    assert stats["cancelled"] >= 3
    emails = deliveries(napi, "channel = 'email'")
    assert {r["status_reason"] for r in emails if r["status"] == "cancelled"} == {
        "announcement_withdrawn"
    }
    assert not [r for r in emails if r["status"] == "accepted"]


# ------------------------------------------------------------------ webhooks


def test_brevo_webhooks_track_delivery_reads_and_bounces(napi: ApiHarness) -> None:
    produce(napi)
    Engine(napi).run()
    rows = deliveries(napi, "channel = 'email'")
    first = one(rows, recipient_name="Demo Parent One")
    second = one(rows, recipient_name="Demo Parent Two")

    assert brevo_post(napi, {"event": "delivered"}, secret=None).status_code == 401
    assert brevo_post(napi, {"event": "delivered"}, secret="wrong").status_code == 401

    delivered = {
        "event": "delivered",
        "email": "parent1@educonnect.test",
        "message-id": first["provider_message_id"],
        "ts_epoch": 1765180000000,
    }
    assert data(brevo_post(napi, delivered))["applied"] == 1
    assert data(brevo_post(napi, delivered))["duplicates"] == 1  # Brevo retried
    opened = {**delivered, "event": "opened", "ts_epoch": 1765180100000}
    data(brevo_post(napi, [opened]))  # batched form
    assert (
        one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")["status"]
        == "read"
    )
    late_bounce = {**delivered, "event": "hard_bounce", "ts_epoch": 1765180200000}
    assert data(brevo_post(napi, late_bounce))["stale"] == 1

    bounce = {
        "event": "hard_bounce",
        "email": "parent2@educonnect.test",
        "message-id": second["provider_message_id"],
        "ts_epoch": 1765180000000,
        "reason": "550 5.1.1 user unknown",
    }
    data(brevo_post(napi, bounce))
    bounced = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent Two")
    assert (bounced["status"], bounced["failure_code"]) == ("failed", "hard_bounce")
    reason = sql(
        napi,
        "select email_failure_reason from public.parents where id = %s",
        (napi.id("parent2.parent"),),
    )
    assert "user unknown" in reason[0][0]
    events = data(napi.get(f"/admin/notifications/deliveries/{first['id']}", "admin.a"))[
        "webhook_events"
    ]
    assert [e["event_type"] for e in events] == ["delivered", "opened", "hard_bounce"]
    assert [e["outcome"] for e in events] == ["applied", "applied", "stale"]
    status = sql(
        napi,
        "select n.status from public.notifications n join public.notification_deliveries d "
        "on d.notification_id = n.id where d.id = %s",
        (bounced["id"],),
    )
    assert status[0][0] == "partially_sent"  # failed by email, but in the parent's inbox


def test_brevo_unsubscribe_switches_email_off(napi: ApiHarness) -> None:
    produce(napi)
    Engine(napi).run()
    first = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    data(
        brevo_post(
            napi,
            {
                "event": "unsubscribed",
                "email": "parent1@educonnect.test",
                "message-id": first["provider_message_id"],
                "ts_epoch": 1765180000000,
            },
        )
    )
    prefs = data(napi.get("/me/notification-preferences", "parent1"))
    assert prefs["email"]["all"] is False
    assert prefs["email"]["opt_out_source"] == "email_unsubscribe"
    produce(napi)
    Engine(napi).run()
    latest = deliveries(napi, "channel = 'email' and parent_id = %s", (napi.id("parent1.parent"),))
    assert latest[-1]["status_reason"] == "opted_out"


def test_events_before_the_message_id_is_stored_are_replayed(napi: ApiHarness) -> None:
    class FixedEmail(MockEmailProvider):
        def send_email(self, message):  # type: ignore[no-untyped-def]
            return SendResult(
                "accepted",
                provider_message_id=f"<fixed-{message.to_email}>",
                http_status=201,
                response={},
            )

    early = {
        "event": "delivered",
        "email": "parent1@educonnect.test",
        "message-id": "<fixed-parent1@educonnect.test>",
        "ts_epoch": 1765180000000,
    }
    assert data(brevo_post(napi, early))["unmatched"] == 1
    produce(napi)
    Engine(napi, email=FixedEmail()).run()
    row = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    assert row["status"] == "delivered"
    outcome = sql(
        napi,
        "select outcome from public.webhook_events where provider_message_id = %s",
        ("<fixed-parent1@educonnect.test>",),
    )
    assert outcome == [("applied",)]


def test_meta_webhooks_verify_and_update_statuses(napi: ApiHarness) -> None:
    challenge = napi.client.get(
        "/api/v1/webhooks/whatsapp",
        query_string={
            "hub.mode": "subscribe",
            "hub.verify_token": VERIFY_TOKEN,
            "hub.challenge": "42",
        },
    )
    assert challenge.status_code == 200
    assert challenge.get_data(as_text=True) == "42"
    wrong = napi.client.get(
        "/api/v1/webhooks/whatsapp",
        query_string={"hub.mode": "subscribe", "hub.verify_token": "x", "hub.challenge": "42"},
    )
    assert wrong.status_code == 403

    consent(napi, "parent1")
    consent(napi, "parent2")
    approve(napi, "fee_overdue")
    produce(napi)
    Engine(napi).run()
    rows = deliveries(napi, "channel = 'whatsapp'")
    one_ = one(rows, recipient_name="Demo Parent One")
    two = one(rows, recipient_name="Demo Parent Two")
    assert meta_post(napi, meta_statuses(), secret="forged").status_code == 401

    # Read arrives before delivered: read wins, the late delivered is stale.
    read = {
        "id": one_["provider_message_id"],
        "status": "read",
        "timestamp": "1765180100",
        "recipient_id": "919800000001",
    }
    delivered = {**read, "status": "delivered", "timestamp": "1765180050"}
    data(meta_post(napi, meta_statuses(read)))
    result = data(meta_post(napi, meta_statuses(delivered)))
    assert result["stale"] == 1
    row = one(deliveries(napi, "channel = 'whatsapp'"), recipient_name="Demo Parent One")
    assert row["status"] == "read"
    stamps = sql(
        napi,
        "select delivered_at, read_at from public.notification_deliveries where id = %s",
        (row["id"],),
    )
    assert stamps[0][0] is not None
    assert stamps[0][1] is not None

    failed = {
        "id": two["provider_message_id"],
        "status": "failed",
        "timestamp": "1765180000",
        "recipient_id": "919800000002",
        "errors": [
            {
                "code": 131026,
                "title": "Message undeliverable",
                "error_data": {"details": "Not a WhatsApp user"},
            }
        ],
    }
    data(meta_post(napi, meta_statuses(failed)))
    row = one(deliveries(napi, "channel = 'whatsapp'"), recipient_name="Demo Parent Two")
    assert (row["status"], row["failure_code"]) == ("failed", "131026")
    flagged = sql(
        napi,
        "select whatsapp_failed_at is not null from public.parents where id = %s",
        (napi.id("parent2.parent"),),
    )
    assert flagged[0][0]


def test_whatsapp_stop_and_start_replies_change_consent(napi: ApiHarness) -> None:
    consent(napi)
    approve(napi, "fee_overdue")
    data(meta_post(napi, meta_text("919800000001", " stop ")))
    prefs = data(napi.get("/me/notification-preferences", "parent1"))
    assert prefs["whatsapp"]["consent"]["given"] is False
    assert prefs["whatsapp"]["consent"]["opt_out_source"] == "whatsapp_reply"
    produce(napi)
    Engine(napi).run()
    assert (
        one(deliveries(napi, "channel = 'whatsapp'"), recipient_name="Demo Parent One")[
            "status_reason"
        ]
        == "opted_out"
    )
    hello = data(meta_post(napi, meta_text("919800000001", "Hello, when is the exam?")))
    assert hello["ignored"] == 1
    stored = sql(
        napi,
        "select payload from public.webhook_events where event_type = 'message' "
        "order by received_at desc limit 1",
    )
    assert "exam" not in json.dumps(stored[0][0])  # other messages' text is not kept
    data(meta_post(napi, meta_text("919800000001", "START")))
    prefs = data(napi.get("/me/notification-preferences", "parent1"))
    assert prefs["whatsapp"]["consent"]["given"] is True
    assert prefs["whatsapp"]["consent"]["source"] == "whatsapp_reply"


def test_webhooks_refuse_when_not_configured(api: ApiHarness) -> None:
    assert api.client.post("/api/v1/webhooks/brevo", json={}).status_code == 503
    assert api.client.post("/api/v1/webhooks/whatsapp", json={}).status_code == 503
    assert api.client.get("/api/v1/webhooks/whatsapp").status_code == 503


# ------------------------------------------------------------------ real producers


def test_announcement_triggers_from_the_real_producers(napi: ApiHarness) -> None:
    def announce(**extra: Any) -> dict[str, Any]:
        body = {
            "title": "Sports day",
            "body": "Report to the ground.",
            "kind": "announcement",
            "priority": "normal",
            "targets": [{"target_type": "division", "target_id": napi.id("a.co3a")}],
            "audiences": ["students", "parents"],
            **extra,
        }
        created = data(napi.post("/announcements", "admin.a", body))
        data(napi.post(f"/announcements/{created['id']}/publish", "admin.a"))
        return created

    announce(title="Internal assessment marks", category="academic")
    starts = (datetime.now(UTC) + timedelta(days=5)).replace(microsecond=0)
    event = announce(
        title="Annual sports day",
        kind="event",
        priority="important",
        event_starts_at=starts.isoformat(),
        event_venue="Ground",
    )
    Engine(napi).run()
    triggers = sql(
        napi, "select distinct trigger_code, template_code from public.notification_deliveries"
    )
    assert ("academic_update", "academic_update") in triggers
    assert ("announcement", "announcement_published") in triggers

    moved = (starts + timedelta(days=1)).isoformat()
    data(napi.patch(f"/announcements/{event['id']}", "admin.a", {"event_starts_at": moved}))
    data(napi.patch(f"/announcements/{event['id']}", "admin.a", {"body": "Bring water."}))
    Engine(napi).run()
    rows = deliveries(napi, "template_code = 'schedule_updated' and channel = 'email'")
    assert {r["recipient_kind"] for r in rows} == {"student", "guardian"}
    assert len(rows) == 4  # student1, parent1, parent2, and student2's parent3 (no student2 login)
    assert all(r["subject"] == "Changed: Annual sports day" for r in rows)


def test_exam_timetable_change_notifies_the_semester(napi: ApiHarness) -> None:
    from tests.test_exams import add_paper, create_exam

    exam = create_exam(napi)
    paper = add_paper(napi, exam["id"], "dsu", 2)
    add_paper(napi, exam["id"], "dbm", 4)
    before = sql(napi, "select count(*) from public.notifications")[0][0]
    # Changing a draft's papers tells nobody.
    data(napi.patch(f"/admin/exams/papers/{paper['id']}", "admin.a", {"venue": "Hall 2"}))
    assert sql(napi, "select count(*) from public.notifications")[0][0] == before
    data(napi.post(f"/admin/exams/{exam['id']}/schedule", "admin.a"))
    data(napi.patch(f"/admin/exams/papers/{paper['id']}", "admin.a", {"venue": "Hall 3"}))
    created = sql(
        napi,
        "select count(*), min(priority) from public.notifications "
        "where template_code = 'exam_timetable_changed'",
    )
    # student1 and student3 (student2 has no login), parent1 once per child, parent2 and
    # parent3.
    assert created[0] == (6, "important")
    Engine(napi).run()
    row = deliveries(
        napi, "template_code = 'exam_timetable_changed' and recipient_name = 'Demo Student One'"
    )[0]
    assert row["trigger_code"] == "schedule_update"
    assert (
        "Hall 3"
        in sql(napi, "select body from public.notification_deliveries where id = %s", (row["id"],))[
            0
        ][0]
    )


# ------------------------------------------------------------------ preferences


def test_portal_preferences(napi: ApiHarness) -> None:
    prefs = data(napi.get("/me/notification-preferences", "parent1"))
    assert prefs["kind"] == "guardian"
    assert [c["code"] for c in prefs["categories"]] == [
        "attendance",
        "fee",
        "exam",
        "form",
        "announcement",
        "event",
    ]
    assert prefs["whatsapp"]["number"] == "+919800000001"
    assert prefs["whatsapp"]["consent"]["given"] is False
    assert prefs["in_app"]["always_on"] is True

    updated = data(
        napi.put(
            "/me/notification-preferences",
            "parent1",
            {"email": {"fee": False}, "whatsapp_consent": True},
        )
    )
    assert updated["email"]["categories"]["fee"] is False
    assert updated["whatsapp"]["consent"]["given"] is True
    assert updated["whatsapp"]["consent"]["source"] == "portal"
    assert updated["whatsapp"]["consent"]["for_number"] == "+919800000001"
    # A parent cannot record consent "from the admission form".
    assert (
        napi.put(
            "/me/notification-preferences", "parent1", {"consent_source": "admission_form"}
        ).status_code
        == 422
    )
    produce(napi)
    Engine(napi).run()
    assert (
        one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")[
            "status_reason"
        ]
        == "opted_out"
    )

    student = data(napi.get("/me/notification-preferences", "student1"))
    assert student["kind"] == "student"
    assert student["whatsapp"] is None
    assert [c["code"] for c in student["categories"]] == ["exam", "form", "announcement", "event"]
    assert (
        napi.put("/me/notification-preferences", "student1", {"whatsapp_consent": True}).status_code
        == 422
    )
    assert (
        napi.put("/me/notification-preferences", "student1", {"email": {"fee": False}}).status_code
        == 422
    )
    teacher = data(napi.get("/me/notification-preferences", "teacher1"))
    assert teacher["kind"] == "staff"
    history = data(
        napi.get(f"/admin/notifications/parents/{napi.id('parent1.parent')}/preferences", "admin.a")
    )
    assert history["history"][0]["metadata"]["by"] == "self"
    assert (
        napi.get(
            f"/admin/notifications/parents/{napi.id('parent1.parent')}/preferences", "admin.b"
        ).status_code
        == 404
    )


# ------------------------------------------------------------------ templates


def test_college_templates_validate_and_take_effect(napi: ApiHarness) -> None:
    url = "/admin/notifications/templates/fee_overdue/email"
    bad = napi.put(url, "admin.a", {"subject": "Hi {{studnet_name}}", "body": "x {{student_name}"})
    assert bad.status_code == 422
    details = error(bad)["details"]
    assert "studnet_name" in details["subject"][0]
    assert "brace" in details["body"][0]
    assert napi.put(url, "teacher1", {"subject": "x", "body": "y"}).status_code == 403
    saved = data(
        napi.put(
            url,
            "admin.a",
            {
                "subject": "Dues for {{student_name}}",
                "body": "Dear {{parent_name}}, pay {{amount_due}}.",
            },
        )
    )
    fee = next(t for t in saved["templates"] if t["code"] == "fee_overdue")
    assert fee["email"][0]["version"] == 1
    produce(napi)
    engine = Engine(napi)
    engine.run()
    assert (
        one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")["subject"]
        == "Dues for Demo Student One"
    )
    assert "pay Rs. 12,500.00." in engine.email.sent[0].text
    data(napi.delete("/admin/notifications/templates/fee_overdue/email", "admin.a"))
    assert (
        napi.delete("/admin/notifications/templates/fee_overdue/email", "admin.a").status_code
        == 404
    )

    preview = data(
        napi.post(
            "/admin/notifications/templates/preview",
            "admin.a",
            {"code": "attendance_low", "channel": "email"},
        )
    )
    assert preview["subject"] == "Attendance below 75%: Aarav Patil"
    assert "68.5% attendance in CS201 Data Structures" in preview["text"]
    assert "<p" in preview["html"]
    whatsapp = data(
        napi.post(
            "/admin/notifications/templates/preview",
            "admin.a",
            {"code": "attendance_low", "channel": "whatsapp"},
        )
    )
    assert whatsapp["text"].startswith("Dear Sunita Patil, this is to inform you")

    mismatch = napi.put(
        "/admin/notifications/templates/fee_overdue/whatsapp",
        "admin.a",
        {
            "template_name": "educonnect_fee_pending",
            "provider_language": "en",
            "parameters": ["parent_name"],
            "body": "Dear {{1}}, {{2}}",
        },
    )
    assert mismatch.status_code == 422
    unknown = napi.put(
        "/admin/notifications/templates/fee_overdue/whatsapp",
        "admin.a",
        {"template_name": "Bad Name", "provider_language": "english", "parameters": ["nope"]},
    )
    assert set(error(unknown)["details"]) == {"template_name", "provider_language", "parameters"}


# ------------------------------------------------------------------ dashboard


def test_dashboard_counts_log_and_report(napi: ApiHarness) -> None:
    sql(
        napi,
        "update public.parents set email = 'parent2+reject@educonnect.test' where id = %s",
        (napi.id("parent2.parent"),),
    )
    produce(napi)
    Engine(napi).run()
    first = one(deliveries(napi, "channel = 'email'"), recipient_name="Demo Parent One")
    data(
        brevo_post(
            napi,
            {
                "event": "delivered",
                "email": "parent1@educonnect.test",
                "message-id": first["provider_message_id"],
                "ts_epoch": 1765180000000,
            },
        )
    )
    stats = data(napi.get("/admin/notifications/stats", "admin.a"))
    cards = stats["deliveries"]
    assert (cards["sent"], cards["delivered"], cards["failed"], cards["pending"]) == (1, 1, 1, 0)
    assert stats["by_channel"]["email"]["sent"] == 1
    assert stats["by_channel"]["whatsapp"]["skipped"] == 2
    assert stats["notifications"]["total"] >= 2
    assert any(t["trigger"] == "fee_overdue" for t in stats["by_trigger"])
    assert stats["providers"]["email"]["provider"] == "mock"
    exposed = json.dumps(stats)
    assert BREVO_SECRET not in exposed
    assert APP_SECRET not in exposed
    assert VERIFY_TOKEN not in exposed
    today = datetime.now(IST).date().isoformat()
    assert next(d for d in stats["daily"] if d["date"] == today)["email"]["failed"] == 1

    failed = data(napi.get("/admin/notifications/deliveries?status=failed", "admin.a"))
    assert [r["recipient_name"] for r in failed] == ["Demo Parent Two"]
    assert failed[0]["can_retry"] is True
    by_student = data(
        napi.get(
            f"/admin/notifications/deliveries?student_id={napi.id('student1.student')}", "admin.a"
        )
    )
    assert len(by_student) == 4
    by_parent = data(
        napi.get(
            f"/admin/notifications/deliveries?parent_id={napi.id('parent1.parent')}&channel=email",
            "admin.a",
        )
    )
    assert [r["status"] for r in by_parent] == ["delivered"]
    found = data(napi.get("/admin/notifications/deliveries?q=parent%20two", "admin.a"))
    assert {r["recipient_name"] for r in found} == {"Demo Parent Two"}
    assert napi.get("/admin/notifications/deliveries?status=bogus", "admin.a").status_code == 422

    report = napi.get(f"/admin/notifications/report?from={today}&to={today}&format=csv", "admin.a")
    assert report.status_code == 200
    text = report.get_data(as_text=True)
    assert "Email delivered" in text
    assert today in text
    pdf = napi.get("/admin/notifications/report?format=pdf", "admin.a")
    assert pdf.headers["Content-Type"] == "application/pdf"

    # College B sees none of college A's messages; teachers and parents see nothing.
    assert data(napi.get("/admin/notifications/stats", "admin.b"))["deliveries"]["total"] == 0
    assert napi.get(f"/admin/notifications/deliveries/{first['id']}", "admin.b").status_code == 404
    assert napi.get("/admin/notifications/stats", "teacher1").status_code == 403
    assert napi.get("/admin/notifications/deliveries", "parent1").status_code == 403


def test_delivery_rows_are_visible_to_college_admins_only(napi: ApiHarness) -> None:
    """Row-level security on the new tables: only the college's administrators."""
    from tests.test_rls import as_user

    produce(napi)
    Engine(napi).run()
    with psycopg.connect(napi.db.url) as conn:
        for profile, expected in (("teacher1", 0), ("parent1", 0), ("admin.a", 4), ("admin.b", 0)):
            with as_user(conn, napi.id(profile)):
                for table in ("notification_deliveries", "webhook_events"):
                    count = conn.execute(f"select count(*) from public.{table}").fetchone()
                    assert count is not None
                    if table == "notification_deliveries":
                        assert count[0] == expected, profile
                    else:
                        assert count[0] == 0, profile


def test_events_are_their_own_message_choice(napi: ApiHarness) -> None:
    """S-58, A-205: a guardian can stop event emails and still get announcements."""
    prefs = data(napi.put("/me/notification-preferences", "parent1", {"email": {"event": False}}))
    assert prefs["email"]["categories"]["event"] is False
    assert prefs["email"]["categories"]["announcement"] is True
    labels = {c["code"]: c["label"] for c in prefs["categories"]}
    assert labels["event"] == "Events"
    assert labels["announcement"] == "Announcements"

    produce(napi, code="announcement_published", category="announcement", extra={"kind": "event"})
    produce(napi, code="announcement_published", category="announcement", extra={"kind": "notice"})
    Engine(napi).run()
    mine = [
        d for d in deliveries(napi, "channel = 'email'") if d["recipient_name"] == "Demo Parent One"
    ]
    assert sorted(d["status_reason"] or "" for d in mine) == ["", "opted_out"]


def test_every_notice_gets_a_link(napi: ApiHarness) -> None:
    """S-62, S-79 (migration 0032): one in-app path per notice, for every producer."""
    produce(napi, code="fee_overdue", category="fee", key="fees")
    produce(napi, code="attendance_low", category="attendance", key="att")
    produce(napi, code="result_published", category="exam", key="res")
    produce(napi, code="x", category="general", key="own", extra={"link": "/queries/abc-1"})
    produce(napi, code="x", category="general", key="bad", extra={"link": "https://evil.test/"})
    rows = dict(
        sql(
            napi,
            "select dedupe_key, link_path from public.notifications "
            "where source_type = 'test' order by created_at",
        )
    )
    by_key = {k.split(":")[1]: v for k, v in rows.items()}
    assert by_key["fees"] == "/fees"
    assert by_key["att"] == "/attendance"
    assert by_key["res"] == "/results"
    assert by_key["own"] == "/queries/abc-1"
    assert by_key["bad"] is None  # only in-app paths are kept

    # The same rule in SQL for producers that insert directly, and the inbox shows it.
    inbox = data(napi.get("/me/notifications", "parent1"))
    assert "/fees" in {m["link"] for m in inbox}
    staff = sql(
        napi,
        "select private.notification_link('announcement', 'announcement_published', "
        "'announcement', '00000000-0000-4000-8000-000000000001', '{\"kind\": \"event\"}'), "
        "private.notification_link('account', 'signup_received', 'signup_request', "
        "gen_random_uuid(), '{}'::jsonb), "
        "private.notification_link('account', 'class_request', 'enrollment_request', "
        "gen_random_uuid(), '{}'::jsonb), "
        "private.notification_link('account', 'guardian_linked', 'parent_link_request', "
        "gen_random_uuid(), '{}'::jsonb)",
    )[0]
    assert staff == (
        "/events/00000000-0000-4000-8000-000000000001",
        "/signups",
        "/class-requests",
        "/account",
    )
