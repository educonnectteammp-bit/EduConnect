"""Delivery providers: Brevo email, Meta WhatsApp Cloud API, Expo push, mocks (ADR-035,
ADR-053).

build_providers() picks them from the server settings: the real provider when it is
configured (NOTIFY_EMAIL_PROVIDER=brevo / NOTIFY_WHATSAPP_PROVIDER=meta, with their
credentials), the mock in development and tests, or none ("disabled"), in which case
deliveries for that channel are skipped with the reason provider_disabled.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from config import Settings
from services.notifications.providers.base import (
    EmailMessage,
    EmailProvider,
    ProviderError,
    PushMessage,
    PushProvider,
    RemoteTemplate,
    SendResult,
    WhatsAppMessage,
    WhatsAppProvider,
)
from services.notifications.providers.brevo import BrevoEmailProvider
from services.notifications.providers.expo import ExpoPushProvider
from services.notifications.providers.meta import MetaWhatsAppProvider
from services.notifications.providers.mock import (
    MockEmailProvider,
    MockPushProvider,
    MockWhatsAppProvider,
)

__all__ = [
    "EmailMessage",
    "EmailProvider",
    "ProviderError",
    "Providers",
    "PushMessage",
    "PushProvider",
    "RemoteTemplate",
    "SendResult",
    "WhatsAppMessage",
    "WhatsAppProvider",
    "build_providers",
    "describe",
]


@dataclass
class Providers:
    email: Any = None  # EmailProvider | None
    whatsapp: Any = None  # WhatsAppProvider | None
    push: Any = None  # PushProvider | None

    def for_channel(self, channel: str) -> Any:
        if channel == "push":
            return self.push
        return self.email if channel == "email" else self.whatsapp

    def close(self) -> None:
        for provider in (self.email, self.whatsapp, self.push):
            close = getattr(provider, "close", None)
            if close is not None:
                close()


def build_providers(settings: Settings) -> Providers:
    email: Any = None
    if settings.notify_email_provider == "brevo":
        email = BrevoEmailProvider(
            api_key=settings.brevo_api_key or "",
            api_url=settings.brevo_api_url,
            sender_email=settings.brevo_sender_email or "",
            sender_name=settings.brevo_sender_name,
            reply_to=settings.brevo_reply_to,
            timeout=settings.notify_http_timeout_seconds,
        )
    elif settings.notify_email_provider == "mock":
        email = MockEmailProvider()
    whatsapp: Any = None
    if settings.notify_whatsapp_provider == "meta":
        whatsapp = MetaWhatsAppProvider(
            access_token=settings.whatsapp_access_token or "",
            phone_number_id=settings.whatsapp_phone_number_id or "",
            business_account_id=settings.whatsapp_business_account_id or "",
            api_url=settings.whatsapp_api_url,
            api_version=settings.whatsapp_api_version,
            timeout=settings.notify_http_timeout_seconds,
        )
    elif settings.notify_whatsapp_provider == "mock":
        whatsapp = MockWhatsAppProvider()
    push: Any = None
    if settings.notify_push_provider == "expo":
        push = ExpoPushProvider(
            url=settings.expo_push_url,
            access_token=settings.expo_access_token,
            timeout=settings.notify_http_timeout_seconds,
        )
    elif settings.notify_push_provider == "mock":
        push = MockPushProvider()
    return Providers(email, whatsapp, push)


def _mask(value: str | None, keep: int = 4) -> str | None:
    if not value:
        return None
    return ("*" * max(len(value) - keep, 0)) + value[-keep:]


def describe(settings: Settings) -> dict[str, Any]:
    """Provider configuration for the admin dashboard. Never includes a secret."""
    return {
        "email": {
            "provider": settings.notify_email_provider,
            "sender_email": settings.brevo_sender_email
            if settings.notify_email_provider == "brevo"
            else None,
            "sender_name": settings.brevo_sender_name,
            "reply_to": settings.brevo_reply_to,
            "api_key_set": bool(settings.brevo_api_key),
            "webhook_secret_set": bool(settings.brevo_webhook_secret),
        },
        "whatsapp": {
            "provider": settings.notify_whatsapp_provider,
            "phone_number_id": _mask(settings.whatsapp_phone_number_id),
            "business_account_id": _mask(settings.whatsapp_business_account_id),
            "api_version": settings.whatsapp_api_version,
            "access_token_set": bool(settings.whatsapp_access_token),
            "app_secret_set": bool(settings.whatsapp_app_secret),
            "verify_token_set": bool(settings.whatsapp_verify_token),
        },
        "push": {
            "provider": settings.notify_push_provider,
            "access_token_set": bool(settings.expo_access_token),
        },
    }
