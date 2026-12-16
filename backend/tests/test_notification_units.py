"""Phase 8 units without a database: templates, rules, backoff, rate limit, the Brevo and
Meta HTTP clients (through httpx.MockTransport, never the internet), webhook
authentication and configuration."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import httpx
import pytest

from config import ConfigError, load_settings
from services.notifications import queue, rules, templates, webhooks
from services.notifications.catalogue import TEMPLATES, TRIGGERS, template_for
from services.notifications.providers import build_providers, describe
from services.notifications.providers.base import EmailMessage, SendResult, WhatsAppMessage
from services.notifications.providers.brevo import BrevoEmailProvider
from services.notifications.providers.meta import MetaWhatsAppProvider
from services.notifications.providers.mock import MockEmailProvider, MockWhatsAppProvider
from tests.test_config import PROD_OK

IST = ZoneInfo("Asia/Kolkata")


# ------------------------------------------------------------------ catalogue and templates


def test_catalogue_covers_every_trigger_and_featured_template() -> None:
    assert set(TRIGGERS) == {
        "attendance_shortage",
        "fee_due_soon",
        "fee_overdue",
        "payment_recorded",
        "result_published",
        "academic_update",
        "form_incomplete",
        "form_deadline",
        "form_review",
        "announcement",
        "schedule_update",
        "account_decision",
        "signup_received",
    }
    featured = {t.label for t in TEMPLATES.values() if t.featured}
    assert featured == {
        "Attendance shortage",
        "Pending fee",
        "Upcoming fee deadline",
        "Published examination results",
        "Incomplete forms",
        "Deadline reminders",
        "College announcements",
    }
    for template in TEMPLATES.values():
        assert template.trigger in TRIGGERS
        for text in (template.email_subject, template.email_body):
            assert templates.unknown_placeholders(text, template.all_variables) == []
        if template.whatsapp:
            assert set(template.whatsapp.parameters) <= set(template.all_variables)
            count = len(set(__import__("re").findall(r"\{\{(\d+)\}\}", template.whatsapp.body)))
            assert count == len(template.whatsapp.parameters), template.code


def test_attendance_template_matches_the_brief() -> None:
    template = TEMPLATES["attendance_low"]
    assert "Dear {{parent_name}}" in template.email_body
    assert "your child {{student_name}} currently has {{attendance_percentage}}%" in (
        template.email_body
    )
    assert "{{required_percentage}}%" in template.email_body


def test_unknown_codes_fall_back_to_a_generic_template() -> None:
    template = template_for("something_new", "fee")
    assert template.trigger == "payment_recorded"
    assert template.email_body == "{{message_body}}"


def test_placeholder_validation() -> None:
    allowed = ("student_name", "college_name")
    assert templates.unknown_placeholders("Hi {{ student_name }} {{studnet}}", allowed) == [
        "studnet"
    ]
    assert templates.malformed("Hello {{student_name}") is True
    assert templates.malformed("Hello {{student_name}}") is False


def test_email_rendering_escapes_html_and_keeps_subject_on_one_line() -> None:
    email = templates.render_email(
        "Result for {{student_name}}\nBcc: x@y",
        "Dear {{parent_name}},\n\n<script>alert(1)</script>\nLine two",
        {
            "student_name": "Aarav <b>",
            "parent_name": "Sunita & Co",
            "college_name": "Demo College",
            "portal_url": "https://portal.example.edu",
        },
    )
    assert "\n" not in email.subject
    assert email.subject == "Result for Aarav <b> Bcc: x@y"
    assert "<script>" not in email.html
    assert "&lt;script&gt;" in email.html
    assert "Sunita &amp; Co" in email.html
    assert 'href="https://portal.example.edu"' in email.html
    assert "Dear Sunita & Co," in email.text
    assert "Demo College" in email.text


def test_email_button_only_for_safe_links() -> None:
    email = templates.render_email("S", "B", {"portal_url": "javascript:alert(1)"})
    assert "javascript" not in email.html


def test_whatsapp_parameters_follow_meta_rules() -> None:
    message = templates.render_whatsapp(
        "educonnect_fee_pending",
        "en",
        ["parent_name", "fee_name", "amount_due"],
        {"parent_name": "A\nB\tC", "fee_name": "x" + " " * 9 + "y", "amount_due": ""},
    )
    assert message["parameters"] == ["A B C", "x    y", "-"]
    assert templates.whatsapp_preview("Dear {{1}}, {{2}}: {{3}}", message["parameters"]) == (
        "Dear A B C, x    y: -"
    )


# ------------------------------------------------------------------ rules


def test_quiet_hours_hold_routine_messages_until_morning() -> None:
    college = {"quiet_hours_enabled": True, "quiet_hours_start": 21, "quiet_hours_end": 7}
    night = datetime(2026, 12, 8, 22, 30, tzinfo=IST).astimezone(UTC)
    held = rules.quiet_until(night, IST, college, "normal")
    assert held.astimezone(IST) == datetime(2026, 12, 9, 7, 0, tzinfo=IST)
    early = datetime(2026, 12, 9, 3, 0, tzinfo=IST).astimezone(UTC)
    assert rules.quiet_until(early, IST, college, "important").astimezone(IST).hour == 7
    assert rules.quiet_until(night, IST, college, "urgent") == night
    day = datetime(2026, 12, 9, 11, 0, tzinfo=IST).astimezone(UTC)
    assert rules.quiet_until(day, IST, college, "normal") == day
    assert rules.quiet_until(night, IST, {**college, "quiet_hours_enabled": False}, "normal") == (
        night
    )
    same = {**college, "quiet_hours_start": 7, "quiet_hours_end": 7}
    assert rules.quiet_until(night, IST, same, "normal") == night


def test_channel_rules() -> None:
    setting = rules.TriggerSetting("announcement", True, ("email", "whatsapp"), False)
    trigger = TRIGGERS["announcement"]
    base = {
        "channel": "whatsapp",
        "trigger": trigger,
        "setting": setting,
        "college": {"channel_email": True, "channel_whatsapp": True},
        "recipient_kind": "guardian",
        "priority": "important",
        "provider_enabled": True,
    }
    assert rules.channel_rule(**base) is None
    assert rules.channel_rule(**{**base, "priority": "normal"}) == "routine_priority"
    assert rules.channel_rule(**{**base, "recipient_kind": "student"}) == "not_for_students"
    assert rules.channel_rule(**{**base, "recipient_kind": "staff"}) == "not_for_staff"
    assert (
        rules.channel_rule(**{**base, "college": {"channel_whatsapp": False}})
        == "college_channel_off"
    )
    assert rules.channel_rule(**{**base, "provider_enabled": False}) == "provider_disabled"
    off = rules.TriggerSetting("announcement", False, ("email",), True)
    assert rules.channel_rule(**{**base, "setting": off}) == "trigger_off"
    email_only = rules.TriggerSetting("announcement", True, ("email",), True)
    assert rules.channel_rule(**{**base, "setting": email_only}) == "channel_off"
    fee = TRIGGERS["fee_overdue"]
    assert (
        rules.channel_rule(
            **{**base, "channel": "email", "trigger": fee, "recipient_kind": "student"}
        )
        == "not_for_students"
    )


# ------------------------------------------------------------------ backoff and rate limit


def test_backoff_grows_with_jitter_and_honours_retry_after() -> None:
    assert queue.backoff(1, rand=lambda: 0.5) == 60
    assert 54 <= queue.backoff(1, rand=lambda: 0.0) <= 66
    assert queue.backoff(2, rand=lambda: 0.5) == 300
    assert queue.backoff(9, rand=lambda: 0.5) == 21600
    assert queue.backoff(1, retry_after=600, rand=lambda: 0.5) == 600


def test_rate_limiter_waits_for_tokens() -> None:
    now = [0.0]
    slept: list[float] = []

    def sleep(seconds: float) -> None:
        slept.append(seconds)
        now[0] += seconds

    limiter = queue.RateLimiter({"email": 2}, clock=lambda: now[0], sleep=sleep)
    for _ in range(4):
        limiter.acquire("email")
    assert sum(slept) == pytest.approx(1.0, abs=0.01)


def test_breaker_opens_after_repeated_infrastructure_failures() -> None:
    breaker = queue.Breaker()
    down = SendResult("retry", infrastructure=True)
    for _ in range(2):
        breaker.record("email", down)
    assert not breaker.open("email")
    breaker.record("email", SendResult("failed"))  # a bad address is not an outage
    assert not breaker.open("email")
    for _ in range(3):
        breaker.record("email", down)
    assert breaker.open("email")
    assert not breaker.open("whatsapp")


# ------------------------------------------------------------------ Brevo client

EMAIL = EmailMessage(
    delivery_id="11111111-1111-1111-1111-111111111111",
    to_email="parent@example.org",
    to_name="Parent",
    subject="Subject",
    html="<p>Hi</p>",
    text="Hi",
    tags=("fee_overdue",),
)


def brevo(handler) -> BrevoEmailProvider:  # type: ignore[no-untyped-def]
    return BrevoEmailProvider(
        api_key="test-key",
        api_url="https://api.brevo.test/v3",
        sender_email="office@college.example",
        sender_name="College",
        reply_to="help@college.example",
        transport=httpx.MockTransport(handler),
    )


def test_brevo_accepts_with_message_id_and_sends_the_right_request() -> None:
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["key"] = request.headers["api-key"]
        seen["body"] = json.loads(request.content)
        return httpx.Response(201, json={"messageId": "<abc@smtp-relay.mailin.fr>"})

    result = brevo(handler).send_email(EMAIL)
    assert result.outcome == "accepted"
    assert result.provider_message_id == "<abc@smtp-relay.mailin.fr>"
    assert seen["url"] == "https://api.brevo.test/v3/smtp/email"
    assert seen["key"] == "test-key"
    body = seen["body"]
    assert body["sender"] == {"email": "office@college.example", "name": "College"}
    assert body["to"] == [{"email": "parent@example.org", "name": "Parent"}]
    assert body["headers"]["X-Mailin-custom"] == f"delivery:{EMAIL.delivery_id}"
    assert body["tags"] == ["fee_overdue"]
    assert body["replyTo"] == {"email": "help@college.example"}
    assert body["htmlContent"] == "<p>Hi</p>"
    assert body["textContent"] == "Hi"


@pytest.mark.parametrize(
    ("status", "payload", "headers", "outcome", "infrastructure", "code"),
    [
        (
            400,
            {"code": "invalid_parameter", "message": "bad"},
            {},
            "failed",
            False,
            "invalid_parameter",
        ),
        (
            401,
            {"code": "unauthorized", "message": "Key not found"},
            {},
            "retry",
            True,
            "unauthorized",
        ),
        (
            402,
            {"code": "not_enough_credits", "message": "no"},
            {},
            "retry",
            True,
            "not_enough_credits",
        ),
        (429, {"message": "slow down"}, {"retry-after": "30"}, "retry", False, "rate_limited"),
        (503, {"message": "down"}, {}, "retry", True, "http_503"),
        (201, {}, {}, "unknown", False, "no_message_id"),
    ],
)
def test_brevo_error_mapping(status, payload, headers, outcome, infrastructure, code) -> None:  # type: ignore[no-untyped-def]
    result = brevo(lambda r: httpx.Response(status, json=payload, headers=headers)).send_email(
        EMAIL
    )
    assert (result.outcome, result.infrastructure, result.error_code) == (
        outcome,
        infrastructure,
        code,
    )
    assert result.http_status == status
    if status == 429:
        assert result.retry_after == 30


def test_brevo_network_errors() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    def silent(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout", request=request)

    assert brevo(refuse).send_email(EMAIL).outcome == "retry"
    # Sent but unanswered: may have been accepted, so never retried automatically.
    assert brevo(silent).send_email(EMAIL).outcome == "unknown"


# ------------------------------------------------------------------ Meta client

WA = WhatsAppMessage(
    delivery_id="22222222-2222-2222-2222-222222222222",
    to_phone="+919812345678",
    template="educonnect_fee_pending",
    language="en",
    parameters=("Sunita", "Tuition fee"),
)


def meta(handler) -> MetaWhatsAppProvider:  # type: ignore[no-untyped-def]
    return MetaWhatsAppProvider(
        access_token="token-123",
        phone_number_id="1234567890",
        business_account_id="9876543210",
        api_url="https://graph.test",
        api_version="v27.0",
        transport=httpx.MockTransport(handler),
    )


def test_meta_sends_an_approved_template() -> None:
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers["authorization"]
        seen["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "messaging_product": "whatsapp",
                "contacts": [{"input": "919812345678", "wa_id": "919812345678"}],
                "messages": [{"id": "wamid.ABC"}],
            },
        )

    result = meta(handler).send_whatsapp(WA)
    assert result.outcome == "accepted"
    assert result.provider_message_id == "wamid.ABC"
    assert seen["url"] == "https://graph.test/v27.0/1234567890/messages"
    assert seen["auth"] == "Bearer token-123"
    assert seen["body"] == {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": "919812345678",
        "type": "template",
        "template": {
            "name": "educonnect_fee_pending",
            "language": {"code": "en"},
            "components": [
                {
                    "type": "body",
                    "parameters": [
                        {"type": "text", "text": "Sunita"},
                        {"type": "text", "text": "Tuition fee"},
                    ],
                }
            ],
        },
    }


@pytest.mark.parametrize(
    ("code", "outcome", "contact_invalid", "infrastructure"),
    [
        (131026, "failed", True, False),
        (132001, "failed", False, False),
        (130429, "retry", False, False),
        (131000, "retry", False, True),
        (190, "retry", False, True),
        (131042, "retry", False, True),
    ],
)
def test_meta_error_mapping(code, outcome, contact_invalid, infrastructure) -> None:  # type: ignore[no-untyped-def]
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            400,
            json={
                "error": {
                    "message": f"(#{code}) problem",
                    "code": code,
                    "error_data": {"details": "details"},
                }
            },
        )

    result = meta(handler).send_whatsapp(WA)
    assert (result.outcome, result.contact_invalid, result.infrastructure) == (
        outcome,
        contact_invalid,
        infrastructure,
    )
    assert result.error_code == str(code)
    assert "details" in (result.error_message or "")


def test_meta_refuses_a_number_without_country_code() -> None:
    result = meta(lambda r: httpx.Response(500)).send_whatsapp(
        WhatsAppMessage("d", "9812345678", "t", "en")
    )
    assert result.outcome == "failed"
    assert result.contact_invalid


def test_meta_template_list_follows_pages() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if "after=" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "name": "b",
                            "language": "en",
                            "status": "REJECTED",
                            "rejected_reason": "X",
                        }
                    ]
                },
            )
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "name": "a",
                        "language": "en",
                        "status": "APPROVED",
                        "category": "UTILITY",
                        "components": [{"type": "BODY", "text": "Hi {{1}}"}],
                    }
                ],
                "paging": {"next": "https://graph.test/v27.0/9876543210/message_templates?after=x"},
            },
        )

    found = meta(handler).list_templates()
    assert [(t.name, t.status, t.body) for t in found] == [
        ("a", "APPROVED", "Hi {{1}}"),
        ("b", "REJECTED", None),
    ]


# ------------------------------------------------------------------ mocks and providers


def test_mock_providers_cover_every_outcome() -> None:
    mock = MockEmailProvider()

    def email(address: str) -> EmailMessage:
        return EmailMessage("d1", address, "N", "S", "<p>h</p>", "t")

    assert mock.send_email(email("a@x.org")).outcome == "accepted"
    assert mock.send_email(email("a+reject@x.org")).outcome == "failed"
    assert mock.send_email(email("a+down@x.org")).infrastructure
    assert mock.send_email(email("a+timeout@x.org")).outcome == "unknown"
    assert mock.send_email(email("a+flaky@x.org")).outcome == "retry"
    assert mock.send_email(email("a+flaky@x.org")).outcome == "accepted"
    wa = MockWhatsAppProvider()
    assert wa.send_whatsapp(WhatsAppMessage("d", "+919800000001", "t", "en")).outcome == "accepted"
    assert wa.send_whatsapp(WhatsAppMessage("d", "+919800000000", "t", "en")).contact_invalid
    assert wa.send_whatsapp(WhatsAppMessage("d", "+919800009999", "t", "en")).outcome == "retry"


def test_providers_follow_settings_and_never_expose_secrets() -> None:
    settings = load_settings(
        {
            "APP_ENV": "development",
            "NOTIFY_EMAIL_PROVIDER": "brevo",
            "BREVO_API_KEY": "xkeysib-secret-value",
            "BREVO_SENDER_EMAIL": "office@college.example",
            "NOTIFY_WHATSAPP_PROVIDER": "disabled",
        }
    )
    providers = build_providers(settings)
    assert isinstance(providers.email, BrevoEmailProvider)
    assert providers.whatsapp is None
    providers.close()
    text = json.dumps(describe(settings))
    assert "xkeysib-secret-value" not in text
    assert describe(settings)["email"]["api_key_set"] is True


# ------------------------------------------------------------------ webhook authentication


def test_meta_signature() -> None:
    body = b'{"object":"whatsapp_business_account"}'
    good = "sha256=" + hmac.new(b"app-secret", body, hashlib.sha256).hexdigest()
    assert webhooks.meta_signature_valid(body, good, "app-secret")
    assert not webhooks.meta_signature_valid(body + b" ", good, "app-secret")
    assert not webhooks.meta_signature_valid(body, good, "other")
    assert not webhooks.meta_signature_valid(body, None, "app-secret")
    assert not webhooks.meta_signature_valid(body, good, None)


def test_meta_challenge() -> None:
    args = {"hub.mode": "subscribe", "hub.verify_token": "tok", "hub.challenge": "1158201444"}
    assert webhooks.meta_challenge(args, "tok") == "1158201444"
    assert webhooks.meta_challenge({**args, "hub.verify_token": "bad"}, "tok") is None
    assert webhooks.meta_challenge({**args, "hub.challenge": "<script>"}, "tok") is None
    assert webhooks.meta_challenge(args, None) is None


def test_brevo_authentication() -> None:
    assert webhooks.brevo_authorised("Bearer s3cret", "s3cret")
    basic = base64.b64encode(b"brevo:s3cret").decode()
    assert webhooks.brevo_authorised(f"Basic {basic}", "s3cret")
    assert not webhooks.brevo_authorised("Bearer wrong", "s3cret")
    assert not webhooks.brevo_authorised("Basic !!!", "s3cret")
    assert not webhooks.brevo_authorised(None, "s3cret")
    assert not webhooks.brevo_authorised("Bearer s3cret", None)


# ------------------------------------------------------------------ configuration


def test_development_uses_mock_providers() -> None:
    settings = load_settings({"APP_ENV": "development"})
    assert settings.notify_email_provider == "mock"
    assert settings.notify_whatsapp_provider == "mock"


def test_production_disables_unconfigured_providers_and_enables_configured_ones() -> None:
    assert load_settings(PROD_OK).notify_email_provider == "disabled"
    configured = load_settings(
        {
            **PROD_OK,
            "BREVO_API_KEY": "key",
            "BREVO_SENDER_EMAIL": "office@college.example",
            "BREVO_WEBHOOK_SECRET": "hook-secret",
            "WHATSAPP_ACCESS_TOKEN": "token",
            "WHATSAPP_PHONE_NUMBER_ID": "123",
            "WHATSAPP_BUSINESS_ACCOUNT_ID": "456",
            "WHATSAPP_APP_SECRET": "app",
            "WHATSAPP_VERIFY_TOKEN": "verify",
        }
    )
    assert configured.notify_email_provider == "brevo"
    assert configured.notify_whatsapp_provider == "meta"


@pytest.mark.parametrize(
    ("override", "message"),
    [
        ({"NOTIFY_EMAIL_PROVIDER": "mock"}, "mock is for development"),
        ({"NOTIFY_EMAIL_PROVIDER": "brevo"}, "needs BREVO_API_KEY"),
        (
            {"BREVO_API_KEY": "k", "BREVO_SENDER_EMAIL": "office@college.example"},
            "BREVO_WEBHOOK_SECRET is required",
        ),
        ({"NOTIFY_WHATSAPP_PROVIDER": "meta"}, "needs WHATSAPP_APP_SECRET"),
        (
            {
                "WHATSAPP_ACCESS_TOKEN": "t",
                "WHATSAPP_PHONE_NUMBER_ID": "abc",
                "WHATSAPP_BUSINESS_ACCOUNT_ID": "1",
                "WHATSAPP_APP_SECRET": "s",
                "WHATSAPP_VERIFY_TOKEN": "v",
            },
            "WHATSAPP_PHONE_NUMBER_ID must be the numeric id",
        ),
        ({"WHATSAPP_API_VERSION": "27"}, "WHATSAPP_API_VERSION"),
        ({"BREVO_API_URL": "http://api.brevo.com/v3"}, "BREVO_API_URL must use https"),
        ({"NOTIFY_MAX_ATTEMPTS": "11"}, "NOTIFY_MAX_ATTEMPTS"),
        ({"NOTIFY_EMAIL_PROVIDER": "smtp"}, "NOTIFY_EMAIL_PROVIDER must be"),
    ],
)
def test_notification_settings_are_validated(override: dict[str, str], message: str) -> None:
    with pytest.raises(ConfigError, match=message):
        load_settings({**PROD_OK, **override})
