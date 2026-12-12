"""The delivery queue: claiming, sending, retries and dead letters (ADR-035).

claim        due deliveries (pending / retry_scheduled with next_attempt_at <= now)
             are taken with FOR UPDATE SKIP LOCKED, set to `sending` with a lease
             (locked_until) and their attempt counted, then committed, so several
             workers never send the same delivery
relevance    just before sending, a delivery that is no longer useful is cancelled:
             the announcement was archived or expired, the form was submitted, the
             fee was paid, consent was withdrawn, the contact failed meanwhile
send         the provider is called outside any transaction, at most N per second
             per channel (token bucket); a channel whose provider keeps failing for
             infrastructure reasons is paused for the rest of the run
record       every call is stored in notification_attempts (HTTP status, provider
             response, duration); the delivery becomes accepted, retry_scheduled
             (backoff 1 min, 5 min, 30 min, 2 h, 6 h, +/-10 % jitter, never sooner
             than the provider's Retry-After), failed (permanent) or dead (attempts
             used up)
leases       a delivery still `sending` after its lease expired (worker crashed
             mid-call) becomes failed with outcome_unknown: the provider may have
             accepted it, so it is not retried automatically (no double messages);
             an administrator can retry it
"""

from __future__ import annotations

import random
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from services.notifications import recipients
from services.notifications.providers.base import SendResult, clip
from services.notifications.status import rollup

BACKOFF_SECONDS = (60, 300, 1800, 7200, 21600)
BREAKER_THRESHOLD = 3
BREAKER_PAUSE_SECONDS = 60
INCOMPLETE_FORM_CODES = {
    "form_assigned",
    "form_incomplete",
    "form_reminder",
    "form_overdue",
    "form_due",
    "form_resubmission_requested",
    "form_reopened",
}
UNPAID_FEE_CODES = {"fee_upcoming", "fee_due_today", "fee_overdue"}


def backoff(
    attempt: int, retry_after: float | None = None, rand: Callable[[], float] = random.random
) -> float:
    base = BACKOFF_SECONDS[min(max(attempt, 1), len(BACKOFF_SECONDS)) - 1]
    wait = base * (1 + 0.1 * (2 * rand() - 1))
    if retry_after:
        wait = max(wait, float(retry_after))
    return wait


class RateLimiter:
    """Token bucket: at most `rate` sends per second per channel, in this worker."""

    def __init__(
        self,
        rates: dict[str, float],
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._rates = rates
        self._clock = clock
        self._sleep = sleep
        self._tokens = {k: float(max(v, 1)) for k, v in rates.items()}
        self._stamp = {k: clock() for k in rates}
        self._lock = threading.Lock()

    def acquire(self, channel: str) -> float:
        """Wait for a token; returns the seconds waited."""
        rate = float(max(self._rates.get(channel, 1), 1))
        waited = 0.0
        while True:
            with self._lock:
                now = self._clock()
                elapsed = now - self._stamp[channel]
                self._stamp[channel] = now
                self._tokens[channel] = min(rate, self._tokens[channel] + elapsed * rate)
                if self._tokens[channel] >= 1:
                    self._tokens[channel] -= 1
                    return waited
                wait = (1 - self._tokens[channel]) / rate
            self._sleep(wait)
            waited += wait


@dataclass
class Breaker:
    """Pauses a channel after repeated infrastructure failures in one run."""

    threshold: int = BREAKER_THRESHOLD
    failures: dict[str, int] = field(default_factory=dict)

    def open(self, channel: str) -> bool:
        return self.failures.get(channel, 0) >= self.threshold

    def record(self, channel: str, result: SendResult) -> None:
        if result.infrastructure:
            self.failures[channel] = self.failures.get(channel, 0) + 1
        else:
            self.failures[channel] = 0


_DELIVERY_COLUMNS = """
    d.id::text as id, d.institution_id::text as institution_id,
    d.notification_id::text as notification_id, d.recipient_id::text as recipient_id,
    d.channel, d.trigger_code, d.template_code, d.student_id::text as student_id,
    d.parent_id::text as parent_id, d.profile_id::text as profile_id, d.recipient_kind,
    d.recipient_name, d.destination, d.subject, d.body, d.content, d.priority, d.status,
    d.attempt_count, d.max_attempts, d.provider, d.locked_by
"""


def claim(
    conn: psycopg.Connection,
    *,
    now: datetime,
    worker: str,
    limit: int,
    lease_seconds: int,
    channels: tuple[str, ...],
) -> list[dict[str, Any]]:
    if not channels:
        return []
    with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            with due as (
                select id from public.notification_deliveries
                where status in ('pending', 'retry_scheduled') and next_attempt_at <= %(now)s
                  and channel = any(%(channels)s)
                order by (priority = 'urgent') desc, next_attempt_at, created_at
                limit %(limit)s
                for update skip locked
            )
            update public.notification_deliveries d
               set status = 'sending', locked_until = %(lease)s, locked_by = %(worker)s,
                   attempt_count = d.attempt_count + 1
              from due
             where d.id = due.id
            returning {_DELIVERY_COLUMNS}
            """,  # noqa: S608 - column list is a constant
            {
                "now": now,
                "channels": list(channels),
                "limit": limit,
                "lease": now + timedelta(seconds=lease_seconds),
                "worker": worker,
            },
        )
        return cur.fetchall()


def _release(
    conn: psycopg.Connection,
    delivery: dict[str, Any],
    *,
    status: str,
    reason: str | None,
    next_at: datetime | None,
    message: str | None = None,
) -> None:
    """Hand a claimed delivery back without counting the attempt."""
    conn.execute(
        """
        update public.notification_deliveries
           set status = %s, status_reason = %s, next_attempt_at = %s,
               attempt_count = greatest(attempt_count - 1, 0), locked_until = null,
               locked_by = null, failure_reason = coalesce(%s, failure_reason)
         where id = %s and status = 'sending'
        """,
        (status, reason, next_at, message, delivery["id"]),
    )
    rollup(conn, delivery["notification_id"])


def pause(conn: psycopg.Connection, delivery: dict[str, Any], now: datetime) -> None:
    with conn.transaction():
        _release(
            conn,
            delivery,
            status="retry_scheduled",
            reason=None,
            next_at=now + timedelta(seconds=BREAKER_PAUSE_SECONDS),
            message="Paused: the provider failed several times in a row.",
        )


def relevance(conn: psycopg.Connection, delivery: dict[str, Any], now: datetime) -> str | None:
    """The reason this delivery should no longer be sent, or None."""
    row = conn.execute(
        "select category, data from public.notifications where id = %s",
        (delivery["notification_id"],),
    ).fetchone()
    if row is None:  # pragma: no cover - cascades with its notification
        return "no_longer_needed"
    category, data = row[0], row[1] or {}
    code = delivery["template_code"]
    if category == "announcement" and data.get("announcement_id"):
        live = conn.execute(
            "select 1 from public.announcements where id = %s and status = 'published' "
            "and deleted_at is null and (expires_at is null or expires_at > %s)",
            (data["announcement_id"], now),
        ).fetchone()
        if live is None:
            return "announcement_withdrawn"
    if code in INCOMPLETE_FORM_CODES and data.get("assignment_id"):
        open_ = conn.execute(
            "select 1 from public.student_form_assignments a "
            "join public.forms f on f.id = a.form_id "
            "where a.id = %s and a.status in ('pending', 'resubmission_requested') "
            "and f.status = 'published' and f.deleted_at is null",
            (data["assignment_id"],),
        ).fetchone()
        if open_ is None:
            return "no_longer_needed"
    if code in UNPAID_FEE_CODES and data.get("student_fee_id"):
        unpaid = conn.execute(
            "select 1 from public.student_fees where id = %s and status in ('unpaid', 'partial') "
            "and deleted_at is null",
            (data["student_fee_id"],),
        ).fetchone()
        if unpaid is None:
            return "no_longer_needed"
    contact = recipients.resolve(
        conn,
        {
            "profile_id": delivery["profile_id"],
            "parent_id": delivery["parent_id"],
            "student_id": delivery["student_id"],
        },
    )
    if contact is None:
        return "no_contact"
    if delivery["channel"] == "push":  # devices are checked by the worker at send time
        return None
    current = contact.email if delivery["channel"] == "email" else contact.whatsapp
    if current != delivery["destination"]:
        return "contact_changed"
    if contact.email_failed if delivery["channel"] == "email" else contact.whatsapp_failed:
        return "contact_invalid"
    prefs = recipients.preferences(conn, contact)
    if delivery["channel"] == "email":
        return recipients.email_rule(prefs, category)
    return recipients.whatsapp_rule(prefs, category, delivery["destination"] or "")


def cancel(conn: psycopg.Connection, delivery: dict[str, Any], reason: str) -> None:
    with conn.transaction():
        _release(conn, delivery, status="cancelled", reason=reason, next_at=None)


def flag_contact(conn: psycopg.Connection, delivery: dict[str, Any], reason: str) -> None:
    """Stop using a guardian's email or WhatsApp number until the office corrects it."""
    if not delivery.get("parent_id") or delivery["channel"] == "push":
        return  # push tokens are revoked by the worker instead
    column = "email" if delivery["channel"] == "email" else "whatsapp"
    conn.execute(
        f"update public.parents set {column}_failed_at = now(), "  # noqa: S608
        f"{column}_failure_reason = %s where id = %s and {column}_failed_at is null",
        (clip(reason, 500), delivery["parent_id"]),
    )


def record(
    conn: psycopg.Connection,
    delivery: dict[str, Any],
    result: SendResult,
    *,
    now: datetime,
    rand: Callable[[], float] = random.random,
) -> str:
    """Store the attempt and move the delivery on. Returns the new status."""
    attempt = int(delivery["attempt_count"])
    if result.outcome == "accepted":
        status = "accepted"
    elif result.outcome == "retry":
        status = "dead" if attempt >= int(delivery["max_attempts"]) else "retry_scheduled"
    else:
        status = "failed"
    retryable = result.outcome == "retry"
    with conn.transaction():
        conn.execute(
            """
            insert into public.notification_attempts
                (institution_id, recipient_id, channel, destination, attempt_no, status,
                 provider, provider_message_id, error_code, error_message, sent_at, failed_at,
                 delivery_id, http_status, provider_response, duration_ms, retryable)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            on conflict (recipient_id, channel, attempt_no) do nothing
            """,
            (
                delivery["institution_id"],
                delivery["recipient_id"],
                delivery["channel"],
                delivery["destination"] or "",
                min(attempt, 20),
                "sent" if status == "accepted" else "failed",
                delivery["provider"],
                result.provider_message_id,
                result.error_code,
                clip(result.error_message),
                now if status == "accepted" else None,
                None if status == "accepted" else now,
                delivery["id"],
                result.http_status,
                Jsonb(result.response) if result.response is not None else None,
                result.duration_ms,
                retryable,
            ),
        )
        if status == "accepted":
            conn.execute(
                """
                update public.notification_deliveries
                   set status = 'accepted', provider_message_id = %s, provider_status = 'accepted',
                       accepted_at = %s, locked_until = null, locked_by = null,
                       failure_code = null, failure_reason = null, status_reason = null
                 where id = %s
                """,
                (result.provider_message_id, now, delivery["id"]),
            )
        elif status == "retry_scheduled":
            conn.execute(
                """
                update public.notification_deliveries
                   set status = 'retry_scheduled', next_attempt_at = %s, locked_until = null,
                       locked_by = null, failure_code = %s, failure_reason = %s
                 where id = %s
                """,
                (
                    now + timedelta(seconds=backoff(attempt, result.retry_after, rand)),
                    result.error_code,
                    clip(result.error_message),
                    delivery["id"],
                ),
            )
        else:
            reason = clip(result.error_message) or "The provider refused the message."
            if result.outcome == "unknown":
                reason = (
                    f"{reason} The provider may have accepted it, so it is not retried "
                    "automatically; retry it only if the person did not receive it."
                )
            elif status == "dead":
                reason = f"Gave up after {attempt} attempts. Last error: {reason}"
            conn.execute(
                """
                update public.notification_deliveries
                   set status = %s, failure_code = %s, failure_reason = %s, failed_at = %s,
                       next_attempt_at = null, locked_until = null, locked_by = null
                 where id = %s
                """,
                (
                    status,
                    result.error_code
                    or ("outcome_unknown" if result.outcome == "unknown" else "error"),
                    clip(reason),
                    now,
                    delivery["id"],
                ),
            )
            if result.contact_invalid:
                flag_contact(conn, delivery, result.error_message or result.error_code or "invalid")
        rollup(conn, delivery["notification_id"])
    return status


def recover_leases(conn: psycopg.Connection, now: datetime) -> int:
    """Deliveries left `sending` by a worker that stopped mid-call."""
    with conn.transaction():
        rows = conn.execute(
            """
            update public.notification_deliveries
               set status = 'failed', failure_code = 'outcome_unknown',
                   failure_reason = 'The worker stopped while sending. The provider may have '
                       'accepted it, so it is not retried automatically; retry it only if the '
                       'person did not receive it.',
                   failed_at = %s, locked_until = null, locked_by = null
             where status = 'sending' and locked_until < %s
            returning notification_id::text
            """,
            (now, now),
        ).fetchall()
        for (notification_id,) in rows:
            rollup(conn, notification_id)
    return len(rows)
