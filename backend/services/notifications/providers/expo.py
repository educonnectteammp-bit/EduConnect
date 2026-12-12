"""Expo push service: notifications to the EduConnect mobile app (ADR-053).

One request carries the same message to every registered device of one person (at most
100 tokens per request, far more than one person has). Expo answers with one "ticket"
per token:

    {"data": [{"status": "ok", "id": "..."}, {"status": "error", "details":
              {"error": "DeviceNotRegistered"}, "message": "..."}]}

Outcomes follow providers/base.py:

    accepted   at least one ticket is ok; tokens reported DeviceNotRegistered are
               returned in invalid_tokens so the worker stops using them
    failed     every ticket failed (all devices unregistered, message too big ...)
    retry      HTTP 429 / 5xx, MessageRateExceeded, or the request never reached Expo
    unknown    sent, but no answer (timeout after sending)

A ticket only means Expo accepted the message for Apple / Google; final delivery
receipts are not polled (register A-131), so "accepted" is never shown as delivered.
"""

from __future__ import annotations

import time
from typing import Any

import httpx

from services.notifications.providers.base import PushMessage, SendResult, clip

MAX_TOKENS = 100
RETRYABLE_TICKET_ERRORS = {"MessageRateExceeded"}
INFRASTRUCTURE_TICKET_ERRORS = {"InvalidCredentials", "MismatchSenderId"}


def payload(message: PushMessage) -> list[dict[str, Any]]:
    return [
        {
            "to": token,
            "title": message.title[:120],
            "body": message.body[:600],
            "data": message.data,
            "sound": "default",
            "priority": "high" if message.urgent else "default",
            "channelId": "default",
        }
        for token in message.tokens[:MAX_TOKENS]
    ]


def interpret(message: PushMessage, status: int, data: Any, duration: int) -> SendResult:
    """Turn Expo's answer into a SendResult (shared with tests)."""
    if status == 429 or status >= 500:
        return SendResult(
            "retry",
            http_status=status,
            error_code=f"http_{status}",
            error_message=f"Expo push service answered {status}.",
            response=data,
            infrastructure=status >= 500,
            duration_ms=duration,
        )
    errors = data.get("errors") if isinstance(data, dict) else None
    if status != 200 or errors:
        first = (errors or [{}])[0] if isinstance(errors, list) else {}
        code = str(first.get("code") or f"http_{status}")
        return SendResult(
            "failed",
            http_status=status,
            error_code=code,
            error_message=clip(first.get("message") or "Expo refused the request."),
            response=data,
            infrastructure=status in (401, 403),
            duration_ms=duration,
        )
    tickets = data.get("data") if isinstance(data, dict) else None
    if isinstance(tickets, dict):  # a single message gets a single ticket object
        tickets = [tickets]
    if not isinstance(tickets, list) or len(tickets) != len(message.tokens[:MAX_TOKENS]):
        return SendResult(
            "unknown",
            http_status=status,
            error_code="no_tickets",
            error_message="Expo answered without a ticket for every device.",
            response=data,
            duration_ms=duration,
        )
    ok_ids: list[str] = []
    invalid: list[str] = []
    codes: list[str] = []
    messages: list[str] = []
    for token, ticket in zip(message.tokens, tickets, strict=False):
        if ticket.get("status") == "ok" and ticket.get("id"):
            ok_ids.append(str(ticket["id"]))
            continue
        code = str((ticket.get("details") or {}).get("error") or "ticket_error")
        codes.append(code)
        messages.append(str(ticket.get("message") or code))
        if code == "DeviceNotRegistered":
            invalid.append(token)
    if ok_ids:
        return SendResult(
            "accepted",
            provider_message_id=ok_ids[0],
            http_status=status,
            response=data,
            duration_ms=duration,
            invalid_tokens=tuple(invalid),
        )
    if codes and all(c in RETRYABLE_TICKET_ERRORS for c in codes):
        return SendResult(
            "retry",
            http_status=status,
            error_code=codes[0],
            error_message=clip(messages[0]),
            response=data,
            retry_after=30,
            duration_ms=duration,
        )
    return SendResult(
        "failed",
        http_status=status,
        error_code=codes[0] if codes else "ticket_error",
        error_message=clip("; ".join(dict.fromkeys(messages)) or "Expo refused every device."),
        response=data,
        contact_invalid=bool(invalid) and len(invalid) == len(codes),
        infrastructure=any(c in INFRASTRUCTURE_TICKET_ERRORS for c in codes),
        duration_ms=duration,
        invalid_tokens=tuple(invalid),
    )


class ExpoPushProvider:
    name = "expo"

    def __init__(
        self,
        *,
        url: str,
        access_token: str | None = None,
        timeout: float = 15.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._url = url
        headers = {
            "accept": "application/json",
            "content-type": "application/json",
            "user-agent": "EduConnect-Notifications/1.0",
        }
        if access_token:
            headers["authorization"] = f"Bearer {access_token}"
        self._client = httpx.Client(
            timeout=httpx.Timeout(timeout, connect=min(timeout, 10.0)),
            transport=transport,
            headers=headers,
        )

    def send_push(self, message: PushMessage) -> SendResult:
        started = time.monotonic()
        try:
            response = self._client.post(self._url, json=payload(message))
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout) as exc:
            return SendResult(
                "retry",
                error_code="network",
                error_message=clip(f"Could not reach the Expo push service: {exc}"),
                infrastructure=True,
                duration_ms=int((time.monotonic() - started) * 1000),
            )
        except httpx.HTTPError as exc:
            return SendResult(
                "unknown",
                error_code="no_response",
                error_message=clip(f"No answer from the Expo push service after sending: {exc}"),
                infrastructure=True,
                duration_ms=int((time.monotonic() - started) * 1000),
            )
        duration = int((time.monotonic() - started) * 1000)
        try:
            data: Any = response.json()
        except ValueError:
            data = {"raw": clip(response.text, 1000)}
        return interpret(message, response.status_code, data, duration)

    def close(self) -> None:
        self._client.close()
