"""Brevo transactional email (ADR-035): POST /v3/smtp/email.

Success is HTTP 201 with {"messageId": "<...>"}: the message is accepted for sending,
not delivered. Delivery, bounces, blocks, spam complaints and opens arrive at the
webhook (services/notifications/webhooks.py), matched by that message id; the delivery
id also travels in the X-Mailin-custom header, which Brevo echoes in every event.

The API key is read from the backend environment only (BREVO_API_KEY) and never sent
to a browser or written to the database.
"""

from __future__ import annotations

import time
from typing import Any

import httpx

from services.notifications.providers.base import EmailMessage, SendResult, clip

# Brevo 4xx codes that mean our account or configuration is wrong, not the message.
_ACCOUNT_CODES = {
    "unauthorized",
    "not_enough_credits",
    "permission_denied",
    "account_under_validation",
}


def _retry_after(response: httpx.Response) -> float | None:
    for header in ("retry-after", "x-sib-ratelimit-reset"):
        value = response.headers.get(header)
        if value:
            try:
                return max(float(value), 1.0)
            except ValueError:
                continue
    return None


class BrevoEmailProvider:
    name = "brevo"

    def __init__(
        self,
        *,
        api_key: str,
        api_url: str,
        sender_email: str,
        sender_name: str,
        reply_to: str | None = None,
        timeout: float = 15.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._url = f"{api_url.rstrip('/')}/smtp/email"
        self._sender = {"email": sender_email, "name": sender_name}
        self._reply_to = reply_to
        self._client = httpx.Client(
            timeout=httpx.Timeout(timeout, connect=min(timeout, 10.0)),
            transport=transport,
            headers={
                "api-key": api_key,
                "accept": "application/json",
                "content-type": "application/json",
                "user-agent": "EduConnect-Notifications/1.0",
            },
        )

    def payload(self, message: EmailMessage) -> dict[str, Any]:
        body: dict[str, Any] = {
            "sender": self._sender,
            "to": [{"email": message.to_email, "name": message.to_name[:70]}],
            "subject": message.subject,
            "htmlContent": message.html,
            "textContent": message.text,
            "headers": {"X-Mailin-custom": f"delivery:{message.delivery_id}"},
        }
        if message.tags:
            body["tags"] = list(message.tags)
        if self._reply_to:
            body["replyTo"] = {"email": self._reply_to}
        return body

    def send_email(self, message: EmailMessage) -> SendResult:
        started = time.monotonic()
        try:
            response = self._client.post(self._url, json=self.payload(message))
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout) as exc:
            # The request never reached Brevo: safe to retry.
            return SendResult(
                "retry",
                error_code="network",
                error_message=clip(f"Could not reach Brevo: {exc}"),
                infrastructure=True,
                duration_ms=int((time.monotonic() - started) * 1000),
            )
        except httpx.HTTPError as exc:
            # Sent, but no answer: Brevo may have accepted it.
            return SendResult(
                "unknown",
                error_code="no_response",
                error_message=clip(f"No answer from Brevo after sending: {exc}"),
                infrastructure=True,
                duration_ms=int((time.monotonic() - started) * 1000),
            )
        duration = int((time.monotonic() - started) * 1000)
        try:
            data: Any = response.json()
        except ValueError:
            data = {"raw": clip(response.text, 1000)}
        status = response.status_code
        if status in (200, 201, 202):
            message_id = data.get("messageId") if isinstance(data, dict) else None
            if not message_id:
                return SendResult(
                    "unknown",
                    http_status=status,
                    error_code="no_message_id",
                    error_message="Brevo answered without a message id.",
                    response=data,
                    duration_ms=duration,
                )
            return SendResult(
                "accepted",
                provider_message_id=str(message_id),
                http_status=status,
                response=data,
                duration_ms=duration,
            )
        code = str(data.get("code") or status) if isinstance(data, dict) else str(status)
        text = clip(data.get("message") if isinstance(data, dict) else response.text)
        if status == 429:
            return SendResult(
                "retry",
                http_status=status,
                error_code="rate_limited",
                error_message=text or "Brevo rate limit reached.",
                response=data,
                retry_after=_retry_after(response),
                duration_ms=duration,
            )
        if status >= 500:
            return SendResult(
                "retry",
                http_status=status,
                error_code=f"http_{status}",
                error_message=text or "Brevo is unavailable.",
                response=data,
                infrastructure=True,
                duration_ms=duration,
            )
        if status in (401, 403) or code in _ACCOUNT_CODES:
            return SendResult(
                "retry",
                http_status=status,
                error_code=code,
                error_message=text or "Brevo refused our credentials or account.",
                response=data,
                infrastructure=True,
                duration_ms=duration,
            )
        if code == "duplicate_request":
            # Brevo saw this exact request already: it was accepted the first time.
            return SendResult(
                "unknown",
                http_status=status,
                error_code=code,
                error_message=text,
                response=data,
                duration_ms=duration,
            )
        return SendResult(
            "failed",
            http_status=status,
            error_code=code,
            error_message=text or f"Brevo refused the message (HTTP {status}).",
            response=data,
            duration_ms=duration,
        )

    def close(self) -> None:
        self._client.close()
