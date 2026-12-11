"""Meta WhatsApp Business Cloud API (ADR-035).

Business-initiated WhatsApp messages must use a template approved by Meta for the
business account; free text is only allowed inside a 24-hour window the person opened
by writing to the business, which EduConnect never relies on. So every message here is
a template message: the approved template's name and language, and the body
parameters in order ({{1}}, {{2}} ...).

    send        POST /{version}/{phone_number_id}/messages
                200 {"messages": [{"id": "wamid..."}]} = accepted by Meta, not delivered;
                sent / delivered / read / failed arrive at the webhook
    templates   GET /{version}/{business_account_id}/message_templates (approval status)

The access token and app secret are read from the backend environment only.
"""

from __future__ import annotations

import re
import time
from typing import Any

import httpx

from services.notifications.providers.base import (
    ProviderError,
    RemoteTemplate,
    SendResult,
    WhatsAppMessage,
    clip,
)

# https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
RETRYABLE = {1, 2, 4, 80007, 130429, 131000, 131016, 131056, 131057, 133004}
ACCOUNT = {0, 3, 10, 190, 200, 368, 131031, 131042, 131048, 131064}
NOT_ON_WHATSAPP = {131026}
E164 = re.compile(r"^\+[1-9]\d{7,14}$")


class MetaWhatsAppProvider:
    name = "meta_whatsapp"

    def __init__(
        self,
        *,
        access_token: str,
        phone_number_id: str,
        business_account_id: str,
        api_url: str,
        api_version: str,
        timeout: float = 15.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        base = f"{api_url.rstrip('/')}/{api_version}"
        self._messages_url = f"{base}/{phone_number_id}/messages"
        self._templates_url = f"{base}/{business_account_id}/message_templates"
        self._client = httpx.Client(
            timeout=httpx.Timeout(timeout, connect=min(timeout, 10.0)),
            transport=transport,
            headers={
                "authorization": f"Bearer {access_token}",
                "content-type": "application/json",
                "user-agent": "EduConnect-Notifications/1.0",
            },
        )

    @staticmethod
    def payload(message: WhatsAppMessage) -> dict[str, Any]:
        template: dict[str, Any] = {
            "name": message.template,
            "language": {"code": message.language},
        }
        if message.parameters:
            template["components"] = [
                {
                    "type": "body",
                    "parameters": [{"type": "text", "text": p} for p in message.parameters],
                }
            ]
        return {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": message.to_phone.lstrip("+"),
            "type": "template",
            "template": template,
        }

    def send_whatsapp(self, message: WhatsAppMessage) -> SendResult:
        if not E164.fullmatch(message.to_phone):
            return SendResult(
                "failed",
                error_code="invalid_number",
                error_message="The number is not in international format (+country code).",
                contact_invalid=True,
            )
        started = time.monotonic()
        try:
            response = self._client.post(self._messages_url, json=self.payload(message))
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout) as exc:
            return SendResult(
                "retry",
                error_code="network",
                error_message=clip(f"Could not reach Meta: {exc}"),
                infrastructure=True,
                duration_ms=int((time.monotonic() - started) * 1000),
            )
        except httpx.HTTPError as exc:
            return SendResult(
                "unknown",
                error_code="no_response",
                error_message=clip(f"No answer from Meta after sending: {exc}"),
                infrastructure=True,
                duration_ms=int((time.monotonic() - started) * 1000),
            )
        return self._result(response, int((time.monotonic() - started) * 1000))

    def _result(self, response: httpx.Response, duration: int) -> SendResult:
        try:
            data: Any = response.json()
        except ValueError:
            data = {"raw": clip(response.text, 1000)}
        status = response.status_code
        if status == 200 and isinstance(data, dict):
            messages = data.get("messages") or []
            message_id = (
                messages[0].get("id") if messages and isinstance(messages[0], dict) else None
            )
            if message_id:
                return SendResult(
                    "accepted",
                    provider_message_id=str(message_id),
                    http_status=status,
                    response=data,
                    duration_ms=duration,
                )
            return SendResult(
                "unknown",
                http_status=status,
                error_code="no_message_id",
                error_message="Meta answered without a message id.",
                response=data,
                duration_ms=duration,
            )
        error = data.get("error") if isinstance(data, dict) else None
        error = error if isinstance(error, dict) else {}
        try:
            code = int(error.get("code"))
        except (TypeError, ValueError):
            code = None
        details = (error.get("error_data") or {}).get("details") if error else None
        text = clip(" - ".join(str(x) for x in (error.get("message"), details) if x)) or (
            f"Meta refused the message (HTTP {status})."
        )
        code_text = str(code) if code is not None else f"http_{status}"
        retry_after = None
        if response.headers.get("retry-after"):
            try:
                retry_after = max(float(response.headers["retry-after"]), 1.0)
            except ValueError:
                retry_after = None
        if code in NOT_ON_WHATSAPP:
            return SendResult(
                "failed",
                http_status=status,
                error_code=code_text,
                error_message=text,
                response=data,
                contact_invalid=True,
                duration_ms=duration,
            )
        if code in RETRYABLE or status == 429:
            return SendResult(
                "retry",
                http_status=status,
                error_code=code_text,
                error_message=text,
                response=data,
                retry_after=retry_after,
                infrastructure=code in (1, 2, 131000) or status >= 500,
                duration_ms=duration,
            )
        if code in ACCOUNT or status in (401, 403):
            return SendResult(
                "retry",
                http_status=status,
                error_code=code_text,
                error_message=text,
                response=data,
                infrastructure=True,
                duration_ms=duration,
            )
        if code is None and status >= 500:
            return SendResult(
                "retry",
                http_status=status,
                error_code=code_text,
                error_message=text,
                response=data,
                infrastructure=True,
                duration_ms=duration,
            )
        return SendResult(
            "failed",
            http_status=status,
            error_code=code_text,
            error_message=text,
            response=data,
            duration_ms=duration,
        )

    def list_templates(self) -> list[RemoteTemplate]:
        url: str | None = self._templates_url
        params: dict[str, Any] | None = {
            "fields": "name,language,status,category,rejected_reason,components",
            "limit": 100,
        }
        out: list[RemoteTemplate] = []
        pages = 0
        while url and pages < 20:
            try:
                response = self._client.get(url, params=params)
            except httpx.HTTPError as exc:
                raise ProviderError(f"Could not reach Meta: {exc}") from exc
            if response.status_code != 200:
                try:
                    message = response.json().get("error", {}).get("message")
                except ValueError:
                    message = None
                raise ProviderError(message or f"Meta answered HTTP {response.status_code}.")
            data = response.json()
            for item in data.get("data") or []:
                body = next(
                    (
                        c.get("text")
                        for c in item.get("components") or []
                        if isinstance(c, dict) and c.get("type") == "BODY"
                    ),
                    None,
                )
                out.append(
                    RemoteTemplate(
                        str(item.get("name")),
                        str(item.get("language")),
                        str(item.get("status") or "").upper(),
                        item.get("category"),
                        item.get("rejected_reason"),
                        body,
                    )
                )
            url = (data.get("paging") or {}).get("next")
            params = None  # the next link carries its own query
            pages += 1
        return out

    def close(self) -> None:
        self._client.close()
