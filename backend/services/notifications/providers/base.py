"""What every provider takes and returns (ADR-035).

A provider call has exactly one of these outcomes:

    accepted   the provider took the message and gave its message id. This is not
               delivery: delivery, reads and later failures arrive by webhook.
    retry      a temporary problem (rate limit, provider down, network before the
               request was sent): try again later with backoff
    failed     a permanent problem with this message or recipient (invalid number,
               template mismatch, rejected address): do not retry
    unknown    the request may or may not have reached the provider (timeout while
               waiting for the answer). Not retried automatically, so the person is never
               sent the same message twice; an administrator can retry it.

`infrastructure` marks problems with the provider or our account rather than the
message (outage, bad credentials, no credit): several in a row pause the channel for
the rest of the worker run.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol


@dataclass(frozen=True)
class SendResult:
    outcome: str  # accepted | retry | failed | unknown
    provider_message_id: str | None = None
    http_status: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    response: Any = None
    retry_after: float | None = None
    contact_invalid: bool = False
    infrastructure: bool = False
    duration_ms: int | None = None
    # Push only: device tokens the push service says are no longer registered.
    invalid_tokens: tuple[str, ...] = ()


@dataclass(frozen=True)
class EmailMessage:
    delivery_id: str
    to_email: str
    to_name: str
    subject: str
    html: str
    text: str
    tags: tuple[str, ...] = ()


@dataclass(frozen=True)
class WhatsAppMessage:
    delivery_id: str
    to_phone: str  # E.164, e.g. +919812345678
    template: str
    language: str
    parameters: tuple[str, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class PushMessage:
    """One notification for every registered device of one person (ADR-053)."""

    delivery_id: str
    tokens: tuple[str, ...]
    title: str
    body: str
    data: dict[str, Any] = field(default_factory=dict)
    urgent: bool = False


@dataclass(frozen=True)
class RemoteTemplate:
    name: str
    language: str
    status: str
    category: str | None
    rejected_reason: str | None
    body: str | None


class EmailProvider(Protocol):
    name: str

    def send_email(self, message: EmailMessage) -> SendResult: ...


class WhatsAppProvider(Protocol):
    name: str

    def send_whatsapp(self, message: WhatsAppMessage) -> SendResult: ...

    def list_templates(self) -> list[RemoteTemplate]: ...


class PushProvider(Protocol):
    name: str

    def send_push(self, message: PushMessage) -> SendResult: ...


class ProviderError(RuntimeError):
    """A provider could not answer a management call (template list)."""


def clip(value: Any, limit: int = 2000) -> str | None:
    if value is None:
        return None
    text = str(value)
    return text if len(text) <= limit else text[: limit - 3] + "..."
