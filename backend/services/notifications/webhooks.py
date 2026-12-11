"""Provider callbacks: verification, idempotent storage, status updates (ADR-035).

Every event is first stored in webhook_events under a key made of the provider's
message id, the event and its time, so a callback the provider sends twice is applied
once. It is then matched to its delivery by the provider message id and applied:

    Brevo          request -> accepted, delivered -> delivered,
                   opened / unique_opened / click / proxy_open -> read,
                   hard_bounce / invalid_email / blocked / error -> failed,
                   soft_bounce / deferred -> noted (Brevo keeps trying),
                   unsubscribed / spam -> email switched off for that person
    Meta WhatsApp  sent -> accepted, delivered -> delivered, read / played -> read,
                   failed -> failed (with Meta's error code)
                   an incoming "STOP" turns WhatsApp off for the guardians with that
                   number; "START" records their opt-in

States only move forward (accepted < delivered < read); an event older than the
delivery's state is kept as `stale`. A failure is applied only before delivery. An
event that arrives before EduConnect has stored the provider's message id (the
provider can be faster than our database commit) is kept as `unmatched` and replayed
as soon as the id is stored.

Brevo requests are authenticated with the shared secret (Bearer token, or the password
of HTTP Basic auth, as configured in Brevo's webhook settings); Meta requests by the
X-Hub-Signature-256 HMAC of the raw body with the app secret.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
from datetime import UTC, datetime
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from services.notifications import recipients
from services.notifications.providers.base import clip
from services.notifications.queue import flag_contact
from services.notifications.status import RANK, rollup

BREVO_STATES = {
    "request": "accepted",
    "sent": "accepted",
    "delivered": "delivered",
    "opened": "read",
    "unique_opened": "read",
    "click": "read",
    "proxy_open": "read",
    "hard_bounce": "failed",
    "invalid_email": "failed",
    "blocked": "failed",
    "error": "failed",
    "soft_bounce": "note",
    "deferred": "note",
    "unsubscribed": "unsubscribe",
    "spam": "spam",
}
BREVO_BAD_CONTACT = {"hard_bounce", "invalid_email"}
META_STATES = {
    "sent": "accepted",
    "delivered": "delivered",
    "read": "read",
    "played": "read",
    "failed": "failed",
}
META_BAD_CONTACT = {"131026"}
STOP_WORDS = {"STOP", "STOP ALL", "UNSUBSCRIBE", "OPT OUT", "OPTOUT", "CANCEL"}
START_WORDS = {"START", "UNSTOP", "SUBSCRIBE", "OPT IN", "OPTIN"}
_CUSTOM = re.compile(r"^delivery:([0-9a-fA-F-]{36})$")


# ------------------------------------------------------------------ authentication


def meta_signature_valid(raw_body: bytes, header: str | None, app_secret: str | None) -> bool:
    if not app_secret or not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header[len("sha256=") :].strip().lower())


def meta_challenge(args: dict[str, Any], verify_token: str | None) -> str | None:
    """The challenge to echo when Meta verifies the webhook URL, else None."""
    if (
        verify_token
        and args.get("hub.mode") == "subscribe"
        and hmac.compare_digest(str(args.get("hub.verify_token") or ""), verify_token)
    ):
        challenge = str(args.get("hub.challenge") or "")
        return challenge if re.fullmatch(r"[A-Za-z0-9_-]{1,200}", challenge) else None
    return None


def brevo_authorised(authorization: str | None, secret: str | None) -> bool:
    if not secret or not authorization:
        return False
    scheme, _, value = authorization.partition(" ")
    value = value.strip()
    if scheme.lower() == "bearer":
        return hmac.compare_digest(value, secret)
    if scheme.lower() == "basic":
        try:
            decoded = base64.b64decode(value, validate=True).decode()
        except (ValueError, UnicodeDecodeError):
            return False
        return hmac.compare_digest(decoded.partition(":")[2], secret)
    return False


# ------------------------------------------------------------------ storage and matching


def _store(
    conn: psycopg.Connection,
    provider: str,
    key: str,
    event_type: str,
    message_id: str | None,
    payload: dict[str, Any],
) -> str | None:
    """Store the event once. Returns its id, or None when it was already received."""
    row = conn.execute(
        """
        insert into public.webhook_events
            (provider, event_key, event_type, provider_message_id, payload)
        values (%s, %s, %s, %s, %s)
        on conflict (provider, event_key) do nothing
        returning id::text
        """,
        (provider, key[:500], event_type[:100] or "unknown", message_id, Jsonb(payload)),
    ).fetchone()
    return row[0] if row else None


def _finish(
    conn: psycopg.Connection,
    event_id: str,
    outcome: str,
    detail: str | None,
    delivery: dict[str, Any] | None,
    institution: str | None = None,
) -> None:
    conn.execute(
        """
        update public.webhook_events
           set outcome = %s, detail = %s, processed_at = now(),
               delivery_id = coalesce(%s, delivery_id),
               institution_id = coalesce(%s, institution_id)
         where id = %s
        """,
        (
            outcome,
            clip(detail, 1000),
            delivery["id"] if delivery else None,
            delivery["institution_id"] if delivery else institution,
            event_id,
        ),
    )


def _delivery(
    conn: psycopg.Connection, channel: str, message_id: str | None, delivery_id: str | None = None
) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        if message_id:
            cur.execute(
                """
                select id::text as id, institution_id::text as institution_id,
                       notification_id::text as notification_id, channel, status,
                       failure_code, provider_message_id, parent_id::text as parent_id,
                       profile_id::text as profile_id, recipient_kind
                from public.notification_deliveries
                where channel = %s and provider_message_id = %s
                for update
                """,
                (channel, message_id),
            )
            row = cur.fetchone()
            if row:
                return row
        if delivery_id:
            cur.execute(
                """
                select id::text as id, institution_id::text as institution_id,
                       notification_id::text as notification_id, channel, status,
                       failure_code, provider_message_id, parent_id::text as parent_id,
                       profile_id::text as profile_id, recipient_kind
                from public.notification_deliveries
                where id = %s and channel = %s
                for update
                """,
                (delivery_id, channel),
            )
            return cur.fetchone()
    return None


def apply(
    conn: psycopg.Connection,
    delivery: dict[str, Any],
    state: str,
    at: datetime,
    *,
    provider_status: str,
    message_id: str | None,
    error_code: str | None = None,
    error_reason: str | None = None,
    bad_contact: bool = False,
) -> tuple[str, str | None]:
    """Move a delivery forward. Returns (outcome, detail)."""
    current = delivery["status"]
    if current == "sending":
        return "unmatched", "The send is still being recorded; replayed afterwards."
    if (
        current == "failed"
        and delivery["failure_code"] == "outcome_unknown"
        and not delivery["provider_message_id"]
        and message_id
    ):
        # The worker lost the provider's answer; the provider confirms it was accepted.
        conn.execute(
            "update public.notification_deliveries set status = 'accepted', "
            "provider_message_id = %s, accepted_at = %s, failed_at = null, failure_code = null, "
            "failure_reason = null where id = %s",
            (message_id, at, delivery["id"]),
        )
        current = "accepted"
    if state == "note":
        conn.execute(
            "update public.notification_deliveries set provider_status = %s where id = %s",
            (provider_status, delivery["id"]),
        )
        return "applied", f"Provider reports {provider_status}; it keeps trying."
    if state == "failed":
        if current not in ("accepted",):
            return "stale", f"Failure after {current} not applied."
        conn.execute(
            """
            update public.notification_deliveries
               set status = 'failed', provider_status = %s, failed_at = %s,
                   failure_code = %s, failure_reason = %s
             where id = %s
            """,
            (
                provider_status,
                at,
                error_code or provider_status,
                clip(error_reason) or f"The provider reported {provider_status}.",
                delivery["id"],
            ),
        )
        if bad_contact:
            flag_contact(conn, delivery, error_reason or provider_status)
        rollup(conn, delivery["notification_id"])
        return "applied", None
    rank = RANK.get(state, 0)
    if current not in RANK or RANK[current] >= rank:
        if state in ("delivered", "read") and current in RANK:
            conn.execute(
                "update public.notification_deliveries "
                "set delivered_at = coalesce(delivered_at, %s) where id = %s",
                (at, delivery["id"]),
            )
        return "stale", f"Already {current}."
    conn.execute(
        f"""
        update public.notification_deliveries
           set status = %s, provider_status = %s,
               delivered_at = {"coalesce(delivered_at, %s)" if rank >= 2 else "delivered_at"},
               read_at = {"coalesce(read_at, %s)" if rank >= 3 else "read_at"}
         where id = %s
        """,  # noqa: S608 - fragments are constants
        (
            state,
            provider_status,
            *([at] if rank >= 2 else []),
            *([at] if rank >= 3 else []),
            delivery["id"],
        ),
    )
    rollup(conn, delivery["notification_id"])
    return "applied", None


def _email_opt_out(conn: psycopg.Connection, delivery: dict[str, Any], source: str) -> str:
    if delivery["parent_id"]:
        column, owner = "parent_id", delivery["parent_id"]
    elif delivery["profile_id"]:
        column, owner = "profile_id", delivery["profile_id"]
    else:  # pragma: no cover - every delivery has an owner
        return "No owner to update."
    recipients.set_category(
        conn,
        institution=delivery["institution_id"],
        column=column,
        owner=owner,
        channel="email",
        category="all",
        enabled=False,
        source=source,
    )
    return "Email switched off for this person (" + source.replace("_", " ") + ")."


# ------------------------------------------------------------------ Brevo


def _brevo_time(event: dict[str, Any]) -> datetime:
    for key, scale in (("ts_epoch", 1000), ("ts_event", 1), ("ts", 1)):
        value = event.get(key)
        if value:
            try:
                return datetime.fromtimestamp(float(value) / scale, UTC)
            except (TypeError, ValueError, OverflowError):
                continue
    return datetime.now(UTC)


def _brevo_event(conn: psycopg.Connection, event: dict[str, Any], counts: dict[str, int]) -> None:
    name = str(event.get("event") or "").strip().lower()
    message_id = event.get("message-id") or event.get("message_id") or event.get("messageId")
    message_id = str(message_id) if message_id else None
    stamp = event.get("ts_epoch") or event.get("ts_event") or event.get("ts") or ""
    key = f"{message_id or event.get('email') or 'none'}:{name}:{stamp}"
    event_id = _store(conn, "brevo", key, name or "unknown", message_id, event)
    if event_id is None:
        counts["duplicates"] += 1
        return
    counts["received"] += 1
    outcome, detail, delivery = _apply_brevo(conn, event, name, message_id)
    _finish(conn, event_id, outcome, detail, delivery)
    counts[outcome] = counts.get(outcome, 0) + 1


def _apply_brevo(
    conn: psycopg.Connection, event: dict[str, Any], name: str, message_id: str | None
) -> tuple[str, str | None, dict[str, Any] | None]:
    state = BREVO_STATES.get(name)
    if state is None:
        return "ignored", f"Event {name or '(none)'} is not used.", None
    custom = _CUSTOM.match(str(event.get("X-Mailin-custom") or event.get("x-mailin-custom") or ""))
    delivery = _delivery(conn, "email", message_id, custom.group(1) if custom else None)
    if delivery is None:
        return "unmatched", "No delivery has this message id yet.", None
    if state == "unsubscribe":
        return "consent_updated", _email_opt_out(conn, delivery, "email_unsubscribe"), delivery
    if state == "spam":
        return "consent_updated", _email_opt_out(conn, delivery, "spam_complaint"), delivery
    outcome, detail = apply(
        conn,
        delivery,
        state,
        _brevo_time(event),
        provider_status=name,
        message_id=message_id,
        error_code=name if state == "failed" else None,
        error_reason=str(event.get("reason") or "") or None,
        bad_contact=name in BREVO_BAD_CONTACT,
    )
    return outcome, detail, delivery


def handle_brevo(conn: psycopg.Connection, payload: Any) -> dict[str, int]:
    """Brevo posts one event per request, or a list when batching is switched on."""
    events = payload if isinstance(payload, list) else [payload]
    counts = {"received": 0, "duplicates": 0}
    for event in events[:500]:
        if isinstance(event, dict):
            _brevo_event(conn, event, counts)
    return counts


# ------------------------------------------------------------------ Meta WhatsApp


def _meta_time(value: Any) -> datetime:
    try:
        return datetime.fromtimestamp(int(value), UTC)
    except (TypeError, ValueError, OverflowError):
        return datetime.now(UTC)


def _meta_status(conn: psycopg.Connection, status: dict[str, Any], counts: dict[str, int]) -> None:
    message_id = str(status.get("id") or "") or None
    name = str(status.get("status") or "").lower()
    key = f"{message_id}:{name}:{status.get('timestamp')}"
    event_id = _store(conn, "meta_whatsapp", key, f"status.{name}", message_id, status)
    if event_id is None:
        counts["duplicates"] += 1
        return
    counts["received"] += 1
    outcome, detail, delivery = _apply_meta_status(conn, status, name, message_id)
    _finish(conn, event_id, outcome, detail, delivery)
    counts[outcome] = counts.get(outcome, 0) + 1


def _apply_meta_status(
    conn: psycopg.Connection, status: dict[str, Any], name: str, message_id: str | None
) -> tuple[str, str | None, dict[str, Any] | None]:
    state = META_STATES.get(name)
    if state is None:
        return "ignored", f"Status {name or '(none)'} is not used.", None
    delivery = _delivery(conn, "whatsapp", message_id)
    if delivery is None:
        return "unmatched", "No delivery has this message id yet.", None
    errors = status.get("errors") or []
    first = errors[0] if errors and isinstance(errors[0], dict) else {}
    code = str(first.get("code")) if first.get("code") is not None else None
    reason = " - ".join(
        str(x)
        for x in (
            first.get("title"),
            first.get("message"),
            (first.get("error_data") or {}).get("details"),
        )
        if x
    )
    outcome, detail = apply(
        conn,
        delivery,
        state,
        _meta_time(status.get("timestamp")),
        provider_status=name,
        message_id=message_id,
        error_code=code,
        error_reason=reason or None,
        bad_contact=code in META_BAD_CONTACT,
    )
    return outcome, detail, delivery


def _meta_message(
    conn: psycopg.Connection, message: dict[str, Any], counts: dict[str, int]
) -> None:
    """An incoming message: only STOP / START words change anything."""
    key = f"in:{message.get('id')}"
    text = ""
    if message.get("type") == "text":
        text = str((message.get("text") or {}).get("body") or "")
    elif message.get("type") == "button":
        text = str((message.get("button") or {}).get("text") or "")
    word = " ".join(text.upper().split())
    sender = str(message.get("from") or "")
    # Store only what is needed: never the content of other incoming messages.
    stored = {
        "from": sender,
        "id": message.get("id"),
        "type": message.get("type"),
        "timestamp": message.get("timestamp"),
        "keyword": word if word in STOP_WORDS | START_WORDS else None,
    }
    event_id = _store(conn, "meta_whatsapp", key, "message", None, stored)
    if event_id is None:
        counts["duplicates"] += 1
        return
    counts["received"] += 1
    if word not in STOP_WORDS | START_WORDS or not re.fullmatch(r"[1-9]\d{7,14}", sender):
        _finish(conn, event_id, "ignored", "Not an opt-in or opt-out keyword.", None)
        counts["ignored"] = counts.get("ignored", 0) + 1
        return
    number = f"+{sender}"
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, institution_id::text as institution_id from public.parents "
            "where coalesce(whatsapp_phone, phone) = %s and deleted_at is null",
            (number,),
        )
        parents = cur.fetchall()
    for parent in parents:
        if word in STOP_WORDS:
            recipients.withdraw_whatsapp_consent(
                conn,
                institution=parent["institution_id"],
                column="parent_id",
                owner=parent["id"],
                source="whatsapp_reply",
                recorded_by=None,
            )
        else:
            recipients.record_whatsapp_consent(
                conn,
                institution=parent["institution_id"],
                column="parent_id",
                owner=parent["id"],
                destination=number,
                source="whatsapp_reply",
                recorded_by=None,
            )
    action = "opted out" if word in STOP_WORDS else "opted in"
    outcome = "consent_updated" if parents else "ignored"
    _finish(
        conn,
        event_id,
        outcome,
        f"{len(parents)} guardian record(s) {action} by WhatsApp reply."
        if parents
        else "No guardian has this number.",
        None,
        parents[0]["institution_id"] if parents else None,
    )
    counts[outcome] = counts.get(outcome, 0) + 1


def handle_meta(conn: psycopg.Connection, payload: Any) -> dict[str, int]:
    counts = {"received": 0, "duplicates": 0}
    if not isinstance(payload, dict) or payload.get("object") != "whatsapp_business_account":
        counts["ignored"] = 1
        return counts
    for entry in (payload.get("entry") or [])[:100]:
        for change in (entry or {}).get("changes") or []:
            if not isinstance(change, dict) or change.get("field") != "messages":
                continue
            value = change.get("value") or {}
            for status in (value.get("statuses") or [])[:500]:
                if isinstance(status, dict):
                    _meta_status(conn, status, counts)
            for message in (value.get("messages") or [])[:100]:
                if isinstance(message, dict):
                    _meta_message(conn, message, counts)
    return counts


# ------------------------------------------------------------------ replay


def replay(conn: psycopg.Connection, provider: str, channel: str, message_id: str) -> int:
    """Apply events that arrived before the provider's message id was stored."""
    webhook_provider = "brevo" if channel == "email" else "meta_whatsapp"
    del provider
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, event_type, payload from public.webhook_events "
            "where provider = %s and provider_message_id = %s and outcome = 'unmatched' "
            "order by received_at, id for update",
            (webhook_provider, message_id),
        )
        events = cur.fetchall()
    for event in events:
        if channel == "email":
            name = event["event_type"]
            outcome, detail, delivery = _apply_brevo(conn, event["payload"], name, message_id)
        else:
            name = event["event_type"].removeprefix("status.")
            outcome, detail, delivery = _apply_meta_status(conn, event["payload"], name, message_id)
        _finish(conn, event["id"], outcome, detail, delivery)
    return len(events)
