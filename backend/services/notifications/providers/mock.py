"""Mock providers for development and automated tests (refused in production).

They never contact anyone. Behaviour is decided by the address, so every path of the
delivery lifecycle can be tested without real accounts:

    email local part contains   +reject   permanent failure, address invalid
                                +flaky    temporary failure on the first attempt only
                                +down     provider unavailable every time (503)
                                +timeout  no answer after sending (outcome unknown)
                                anything else is accepted
    WhatsApp number ends in     0000      not a WhatsApp number (131026), permanent
                                9999      rate limited (130429), temporary
                                8888      Meta unavailable (code 2), every time
                                anything else is accepted

Accepted messages get ids like "mock-email-<uuid>" / "wamid.MOCK<hex>"; tests then post
webhooks for those ids to simulate delivery, reads, bounces and failures.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from services.notifications.providers.base import (
    EmailMessage,
    RemoteTemplate,
    SendResult,
    WhatsAppMessage,
)


@dataclass
class MockEmailProvider:
    name: str = "mock"
    sent: list[EmailMessage] = field(default_factory=list)
    _flaky_seen: set[str] = field(default_factory=set)

    def send_email(self, message: EmailMessage) -> SendResult:
        local = message.to_email.split("@", 1)[0].lower()
        if "+reject" in local:
            return SendResult(
                "failed",
                http_status=400,
                error_code="invalid_parameter",
                error_message="email is not valid in to",
                response={"code": "invalid_parameter", "message": "email is not valid in to"},
                contact_invalid=True,
            )
        if "+down" in local:
            return SendResult(
                "retry",
                http_status=503,
                error_code="http_503",
                error_message="Service unavailable (mock)",
                infrastructure=True,
            )
        if "+timeout" in local:
            return SendResult("unknown", error_code="no_response", error_message="No answer (mock)")
        if "+flaky" in local and message.delivery_id not in self._flaky_seen:
            self._flaky_seen.add(message.delivery_id)
            return SendResult(
                "retry",
                http_status=429,
                error_code="rate_limited",
                error_message="Too many requests (mock)",
                retry_after=1,
            )
        self.sent.append(message)
        message_id = f"<mock-email-{uuid.uuid4()}@mock.educonnect>"
        return SendResult(
            "accepted",
            provider_message_id=message_id,
            http_status=201,
            response={"messageId": message_id},
            duration_ms=1,
        )


@dataclass
class MockWhatsAppProvider:
    name: str = "mock"
    sent: list[WhatsAppMessage] = field(default_factory=list)
    approved: tuple[tuple[str, str], ...] | None = None
    statuses: dict[tuple[str, str], str] = field(default_factory=dict)

    def send_whatsapp(self, message: WhatsAppMessage) -> SendResult:
        if message.to_phone.endswith("0000"):
            return SendResult(
                "failed",
                http_status=400,
                error_code="131026",
                error_message="Message undeliverable (mock)",
                contact_invalid=True,
            )
        if message.to_phone.endswith("9999"):
            return SendResult(
                "retry",
                http_status=400,
                error_code="130429",
                error_message="Rate limit hit (mock)",
                retry_after=1,
            )
        if message.to_phone.endswith("8888"):
            return SendResult(
                "retry",
                http_status=503,
                error_code="2",
                error_message="Service temporarily unavailable (mock)",
                infrastructure=True,
            )
        self.sent.append(message)
        message_id = f"wamid.MOCK{uuid.uuid4().hex.upper()}"
        return SendResult(
            "accepted",
            provider_message_id=message_id,
            http_status=200,
            response={
                "messaging_product": "whatsapp",
                "contacts": [{"input": message.to_phone, "wa_id": message.to_phone.lstrip("+")}],
                "messages": [{"id": message_id}],
            },
            duration_ms=1,
        )

    def list_templates(self) -> list[RemoteTemplate]:
        from services.notifications.catalogue import TEMPLATES

        out = []
        for template in TEMPLATES.values():
            if template.whatsapp is None:
                continue
            key = (template.whatsapp.name, "en")
            status = self.statuses.get(key, "APPROVED")
            out.append(
                RemoteTemplate(
                    template.whatsapp.name,
                    "en",
                    status,
                    "UTILITY",
                    "INVALID_FORMAT" if status == "REJECTED" else None,
                    template.whatsapp.body,
                )
            )
        return out
