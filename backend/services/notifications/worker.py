"""The notification worker (ADR-035): runs apart from the web API.

Attendance, fee, result, form and announcement requests only write the in-app
notification and return; nothing waits for email or WhatsApp. This worker, started
with `python -m tasks.notification_worker`, repeats:

    1. recover deliveries whose worker stopped mid-send (lease expired)
    2. plan new notifications into deliveries (planner)
    3. claim due deliveries, check they are still relevant, send them through the
       provider at the configured rate, record the outcome (queue)
    4. replay webhooks that arrived before the provider's message id was stored

Several workers may run at once (SKIP LOCKED claims). A provider outage only delays
messages: they wait with exponential backoff and end as `dead` after the last attempt,
where an administrator can retry them from the dashboard.
"""

from __future__ import annotations

import logging
import os
import socket
import time
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import psycopg

from config import Settings
from services import push_devices
from services.notifications import planner, queue, webhooks
from services.notifications.providers import Providers
from services.notifications.providers.base import (
    EmailMessage,
    PushMessage,
    SendResult,
    WhatsAppMessage,
)

logger = logging.getLogger(__name__)


def worker_name() -> str:
    return f"{socket.gethostname()[:40]}:{os.getpid()}"


def _send(
    providers: Providers, delivery: dict[str, Any], tokens: list[str] | None = None
) -> SendResult:
    content = delivery["content"] or {}
    if delivery["channel"] == "push":
        return providers.push.send_push(
            PushMessage(
                delivery_id=delivery["id"],
                tokens=tuple(tokens or ()),
                title=content.get("title") or delivery["subject"] or "EduConnect",
                body=content.get("body") or delivery["body"] or "",
                data=dict(content.get("data") or {}),
                urgent=delivery["priority"] == "urgent",
            )
        )
    if delivery["channel"] == "email":
        return providers.email.send_email(
            EmailMessage(
                delivery_id=delivery["id"],
                to_email=delivery["destination"],
                to_name=delivery["recipient_name"] or "",
                subject=delivery["subject"] or "",
                html=content.get("html") or "",
                text=delivery["body"] or "",
                tags=(delivery["trigger_code"],),
            )
        )
    return providers.whatsapp.send_whatsapp(
        WhatsAppMessage(
            delivery_id=delivery["id"],
            to_phone=delivery["destination"],
            template=content.get("template") or "",
            language=content.get("language") or "en",
            parameters=tuple(content.get("parameters") or ()),
        )
    )


class Worker:
    def __init__(
        self,
        conn: psycopg.Connection,
        *,
        settings: Settings,
        providers: Providers,
        name: str | None = None,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
        limiter: queue.RateLimiter | None = None,
    ) -> None:
        self.conn = conn
        self.settings = settings
        self.providers = providers
        self.name = name or worker_name()
        self.clock = clock
        self.limiter = limiter or queue.RateLimiter(
            {
                "email": settings.notify_email_rate_per_second,
                "whatsapp": settings.notify_whatsapp_rate_per_second,
                "push": settings.notify_push_rate_per_second,
            }
        )

    def _channels(self, breaker: queue.Breaker) -> tuple[str, ...]:
        return tuple(
            c
            for c in ("email", "whatsapp", "push")
            if self.providers.for_channel(c) is not None and not breaker.open(c)
        )

    def run_once(self, *, drain: bool = True, max_batches: int = 50) -> dict[str, Any]:
        """One pass. With drain, keeps claiming until nothing is due (or max_batches)."""
        now = self.clock()
        stats: dict[str, Any] = {
            "recovered": queue.recover_leases(self.conn, now),
            "planned": {},
            "sent": 0,
            "accepted": 0,
            "retry_scheduled": 0,
            "failed": 0,
            "dead": 0,
            "cancelled": 0,
            "paused": 0,
        }
        plan = planner.plan_pending(
            self.conn,
            app=self.settings,
            providers=self.providers,
            limit=max(self.settings.notify_batch_size * 2, 100),
            now=now,
        )
        stats["planned"] = plan.as_dict()
        breaker = queue.Breaker()
        for _ in range(max_batches):
            channels = self._channels(breaker)
            batch = queue.claim(
                self.conn,
                now=self.clock(),
                worker=self.name,
                limit=self.settings.notify_batch_size,
                lease_seconds=self.settings.notify_lease_seconds,
                channels=channels,
            )
            if not batch:
                break
            for delivery in batch:
                self._process(delivery, breaker, stats)
            if not drain:
                break
        return stats

    def _process(self, delivery: dict[str, Any], breaker: queue.Breaker, stats: dict) -> None:
        channel = delivery["channel"]
        if breaker.open(channel):
            queue.pause(self.conn, delivery, self.clock())
            stats["paused"] += 1
            return
        with self.conn.transaction():
            reason = queue.relevance(self.conn, delivery, self.clock())
        tokens: list[str] | None = None
        if reason is None and channel == "push":
            tokens = push_devices.active_tokens(self.conn, delivery["profile_id"])
            if not tokens:
                reason = "no_device"  # signed out of every phone since planning
        if reason is not None:
            queue.cancel(self.conn, delivery, reason)
            stats["cancelled"] += 1
            return
        self.limiter.acquire(channel)
        try:
            result = _send(self.providers, delivery, tokens)
        except Exception as exc:  # a provider bug must not stop the worker
            logger.exception("Provider error for delivery %s", delivery["id"])
            result = SendResult(
                "unknown", error_code="provider_exception", error_message=str(exc)[:500]
            )
        breaker.record(channel, result)
        status = queue.record(self.conn, delivery, result, now=self.clock())
        if result.invalid_tokens:
            with self.conn.transaction():
                push_devices.revoke_tokens(
                    self.conn, result.invalid_tokens, "device_not_registered"
                )
        stats["sent"] += 1
        stats[status] = stats.get(status, 0) + 1
        if status == "accepted" and result.provider_message_id and channel != "push":
            with self.conn.transaction():
                webhooks.replay(
                    self.conn, delivery["provider"], channel, result.provider_message_id
                )

    def run_forever(self, *, stop: Callable[[], bool] = lambda: False) -> None:
        logger.info("Notification worker %s started", self.name)
        while not stop():
            started = time.monotonic()
            try:
                stats = self.run_once()
                if stats["sent"] or stats["planned"].get("notifications") or stats["recovered"]:
                    logger.info("Notification run: %s", stats)
            except psycopg.OperationalError:
                logger.exception("Database unavailable; retrying")
                time.sleep(min(self.settings.notify_poll_seconds * 4, 60))
                continue
            elapsed = time.monotonic() - started
            time.sleep(max(self.settings.notify_poll_seconds - elapsed, 0.2))
