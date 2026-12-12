"""Notification dashboard and settings for college administrators (ADR-034 to ADR-038).

Everything here is scoped to the administrator's college (institution_scope) and
needs notifications.manage. Counting follows ADR-035: "sent" means the provider
accepted the message (accepted, delivered or read); "delivered" only what the provider
confirmed by webhook (delivered or read).
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import psycopg
from flask import Response, current_app
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service, institution_service
from services.admin_common import db, institution_scope, like, page_meta, serialise
from services.fee_calc import institution_zone
from services.notifications import rules, templates, variables
from services.notifications.catalogue import (
    CATEGORY_LABELS,
    REASONS,
    TEMPLATES,
    TRIGGERS,
    VARIABLE_LABELS,
)
from services.notifications.providers import ProviderError, build_providers, describe
from services.notifications.status import rollup
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.exports import download
from utils.validation import Errors, string_field

DELIVERY_STATUSES = (
    "pending",
    "sending",
    "retry_scheduled",
    "accepted",
    "delivered",
    "read",
    "failed",
    "dead",
    "skipped",
    "cancelled",
)
STATUS_GROUPS = {
    "sent": ("accepted", "delivered", "read"),
    "delivered": ("delivered", "read"),
    "failed": ("failed", "dead"),
    "pending": ("pending", "sending", "retry_scheduled"),
}
RETRYABLE = ("failed", "dead")
MAX_RANGE_DAYS = 366
COLLEGE_KEYS = (
    "channel_email",
    "channel_whatsapp",
    "quiet_hours_enabled",
    "quiet_hours_start",
    "quiet_hours_end",
)
LANGUAGES = ("en", "mr", "hi")


def _settings() -> Any:
    return current_app.extensions["settings"]


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    action: str,
    entity_type: str,
    entity_id: str | None,
    metadata: dict[str, Any] | None = None,
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution,
        entity_type=entity_type,
        entity_id=entity_id,
        metadata=metadata or {},
    )


# ------------------------------------------------------------------ date ranges


def date_range(args: dict[str, Any], today: date) -> tuple[date, date]:
    errors = Errors()
    values: dict[str, date] = {}
    for key, default in (("from", today - timedelta(days=29)), ("to", today)):
        raw = args.get(key)
        if not raw:
            values[key] = default
            continue
        try:
            values[key] = date.fromisoformat(str(raw))
        except ValueError:
            errors.add(key, "Enter a date as YYYY-MM-DD.")
    errors.raise_if_any()
    start, end = values["from"], values["to"]
    if end < start:
        raise ValidationError(details={"to": ["Must be on or after the start date."]})
    if (end - start).days >= MAX_RANGE_DAYS:
        raise ValidationError(details={"from": ["Choose at most one year."]})
    return start, end


def _bounds(start: date, end: date, zone: Any) -> tuple[datetime, datetime]:
    lower = datetime.combine(start, time.min, zone).astimezone(UTC)
    upper = datetime.combine(end + timedelta(days=1), time.min, zone).astimezone(UTC)
    return lower, upper


def _today(conn: psycopg.Connection, institution: str) -> tuple[date, Any]:
    zone = institution_zone(conn, institution)
    return datetime.now(zone).date(), zone


# ------------------------------------------------------------------ statistics


def _group(counts: dict[str, int]) -> dict[str, int]:
    return {
        "total": sum(counts.values()),
        "sent": sum(counts.get(s, 0) for s in STATUS_GROUPS["sent"]),
        "delivered": sum(counts.get(s, 0) for s in STATUS_GROUPS["delivered"]),
        "read": counts.get("read", 0),
        "failed": sum(counts.get(s, 0) for s in STATUS_GROUPS["failed"]),
        "dead": counts.get("dead", 0),
        "pending": sum(counts.get(s, 0) for s in STATUS_GROUPS["pending"]),
        "skipped": counts.get("skipped", 0),
        "cancelled": counts.get("cancelled", 0),
    }


def stats(user: CurrentUser, args: dict[str, Any]) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        today, zone = _today(conn, institution)
        start, end = date_range(args, today)
        lower, upper = _bounds(start, end, zone)
        params = {"i": institution, "lo": lower, "hi": upper}
        notifications = conn.execute(
            """
            select count(*),
                   count(*) filter (where planned_at is null),
                   count(*) filter (where status = 'failed')
            from public.notifications
            where institution_id = %(i)s and created_at >= %(lo)s and created_at < %(hi)s
            """,
            params,
        ).fetchone()
        rows = conn.execute(
            """
            select channel, trigger_code, status, date_trunc('hour', created_at) as hour, count(*)
            from public.notification_deliveries
            where institution_id = %(i)s and created_at >= %(lo)s and created_at < %(hi)s
            group by 1, 2, 3, 4
            """,
            params,
        ).fetchall()
        skips = conn.execute(
            """
            select channel, status_reason, count(*) from public.notification_deliveries
            where institution_id = %(i)s and created_at >= %(lo)s and created_at < %(hi)s
              and status in ('skipped', 'cancelled')
            group by 1, 2 order by 3 desc
            """,
            params,
        ).fetchall()
        oldest = conn.execute(
            """
            select min(next_attempt_at) from public.notification_deliveries
            where institution_id = %s and status in ('pending', 'retry_scheduled')
              and next_attempt_at <= now()
            """,
            (institution,),
        ).fetchone()
        unplanned = conn.execute(
            "select min(created_at) from public.notifications "
            "where institution_id = %s and planned_at is null",
            (institution,),
        ).fetchone()
        contact_issues = conn.execute(
            "select count(*) from public.parents where institution_id = %s and deleted_at is null "
            "and (email_failed_at is not null or whatsapp_failed_at is not null)",
            (institution,),
        ).fetchone()
    overall: dict[str, int] = {}
    by_channel: dict[str, dict[str, int]] = {"email": {}, "whatsapp": {}, "push": {}}
    by_trigger: dict[str, dict[str, int]] = {}
    daily: dict[str, dict[str, dict[str, int]]] = {}
    for channel, trigger, status, hour, count in rows:
        overall[status] = overall.get(status, 0) + count
        by_channel[channel][status] = by_channel[channel].get(status, 0) + count
        by_trigger.setdefault(trigger, {})
        by_trigger[trigger][status] = by_trigger[trigger].get(status, 0) + count
        day = hour.astimezone(zone).date().isoformat()
        bucket = daily.setdefault(day, {"email": {}, "whatsapp": {}, "push": {}})
        bucket[channel][status] = bucket[channel].get(status, 0) + count
    days = []
    cursor = start
    while cursor <= end:
        bucket = daily.get(cursor.isoformat(), {"email": {}, "whatsapp": {}, "push": {}})
        days.append(
            {
                "date": cursor.isoformat(),
                "email": _group(bucket["email"]),
                "whatsapp": _group(bucket["whatsapp"]),
                "push": _group(bucket["push"]),
            }
        )
        cursor += timedelta(days=1)
    now = datetime.now(UTC)
    waiting = [x for x in ((oldest or [None])[0], (unplanned or [None])[0]) if x is not None]
    return {
        "range": {"from": start.isoformat(), "to": end.isoformat()},
        "notifications": {
            "total": int(notifications[0]) if notifications else 0,
            "awaiting_planning": int(notifications[1]) if notifications else 0,
            "reached_nobody": int(notifications[2]) if notifications else 0,
        },
        "deliveries": _group(overall),
        "by_channel": {k: _group(v) for k, v in by_channel.items()},
        "by_trigger": [
            {"trigger": code, "label": TRIGGERS[code].label, **_group(by_trigger.get(code, {}))}
            for code in TRIGGERS
            if code in by_trigger
        ],
        "skip_reasons": [
            {
                "channel": channel,
                "reason": reason,
                "label": REASONS.get(reason or "", reason or ""),
                "count": count,
            }
            for channel, reason, count in skips
        ],
        "daily": days,
        "queue": {
            # A due message waiting for minutes means the worker is not running.
            "oldest_due_seconds": int((now - min(waiting)).total_seconds()) if waiting else 0,
        },
        "contact_issues": int(contact_issues[0]) if contact_issues else 0,
        "providers": describe(_settings()),
    }


# ------------------------------------------------------------------ delivery log

_LOG_SQL = """
    select d.id::text as id, d.channel, d.trigger_code, d.template_code, d.status,
           d.status_reason, d.failure_code, d.failure_reason, d.recipient_kind,
           d.recipient_name, d.destination, d.subject, d.priority, d.attempt_count,
           d.max_attempts, d.next_attempt_at, d.provider, d.provider_message_id,
           d.provider_status, d.accepted_at, d.delivered_at, d.read_at, d.failed_at,
           d.created_at, d.updated_at, d.student_id::text as student_id,
           s.full_name as student_name, s.enrollment_no, d.parent_id::text as parent_id,
           n.title as notification_title, n.category, d.event_type, d.event_id::text as event_id,
           count(*) over () as _total
    from public.notification_deliveries d
    join public.notifications n on n.id = d.notification_id
    left join public.students s on s.id = d.student_id
    where d.institution_id = %(i)s
      and (%(status)s::text[] is null or d.status = any(%(status)s))
      and (%(channel)s::text is null or d.channel = %(channel)s)
      and (%(trigger)s::text is null or d.trigger_code = %(trigger)s)
      and (%(student)s::uuid is null or d.student_id = %(student)s)
      and (%(parent)s::uuid is null or d.parent_id = %(parent)s)
      and (%(lo)s::timestamptz is null or d.created_at >= %(lo)s)
      and (%(hi)s::timestamptz is null or d.created_at < %(hi)s)
      and (%(q)s::text is null or d.recipient_name ilike %(q)s or d.destination ilike %(q)s
           or s.full_name ilike %(q)s or s.enrollment_no ilike %(q)s
           or n.title ilike %(q)s)
    order by d.created_at desc, d.id
    limit %(limit)s offset %(offset)s
"""


def _uuid_arg(value: Any, name: str) -> str | None:
    import uuid

    if not value:
        return None
    try:
        return str(uuid.UUID(str(value)))
    except ValueError as exc:
        raise ValidationError(details={name: ["Not a valid id."]}) from exc


def deliveries(
    user: CurrentUser, args: dict[str, Any], page: int, page_size: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    status_arg = args.get("status") or None
    if status_arg is None:
        statuses = None
    elif status_arg in STATUS_GROUPS:
        statuses = list(STATUS_GROUPS[status_arg])
    elif status_arg in DELIVERY_STATUSES:
        statuses = [status_arg]
    else:
        raise ValidationError(details={"status": ["Unknown status."]})
    channel = args.get("channel") or None
    if channel is not None and channel not in ("email", "whatsapp", "push"):
        raise ValidationError(details={"channel": ["Use email, whatsapp or push."]})
    trigger = args.get("trigger") or None
    if trigger is not None and trigger not in TRIGGERS:
        raise ValidationError(details={"trigger": ["Unknown trigger."]})
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        lower = upper = None
        if args.get("from") or args.get("to"):
            today, zone = _today(conn, institution)
            lower, upper = _bounds(*date_range(args, today), zone)
        cur.execute(
            _LOG_SQL,
            {
                "i": institution,
                "status": statuses,
                "channel": channel,
                "trigger": trigger,
                "student": _uuid_arg(args.get("student_id"), "student_id"),
                "parent": _uuid_arg(args.get("parent_id"), "parent_id"),
                "lo": lower,
                "hi": upper,
                "q": like((args.get("q") or "").strip() or None),
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    for row in rows:
        row["reason_label"] = REASONS.get(row["status_reason"] or "")
        row["trigger_label"] = (
            TRIGGERS[row["trigger_code"]].label if row["trigger_code"] in TRIGGERS else None
        )
        row["can_retry"] = row["status"] in RETRYABLE
    return serialise(rows), page_meta(page, page_size, rows)


def delivery(user: CurrentUser, delivery_id: str) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            """
            select d.*, d.id::text as id, n.title as notification_title,
                   n.body as notification_body, n.category, n.status as notification_status,
                   n.created_at as notification_created_at, s.full_name as student_name,
                   s.enrollment_no, pa.full_name as parent_name
            from public.notification_deliveries d
            join public.notifications n on n.id = d.notification_id
            left join public.students s on s.id = d.student_id
            left join public.parents pa on pa.id = d.parent_id
            where d.id = %s and d.institution_id = %s
            """,
            (delivery_id, institution),
        )
        row = cur.fetchone()
        if row is None:
            raise NotFoundError("Delivery not found.")
        cur.execute(
            """
            select attempt_no, status, provider, provider_message_id, error_code, error_message,
                   http_status, provider_response, duration_ms, retryable, created_at
            from public.notification_attempts where delivery_id = %s
            order by attempt_no, created_at
            """,
            (delivery_id,),
        )
        attempts = cur.fetchall()
        cur.execute(
            """
            select id::text as id, provider, event_type, outcome, detail, payload, received_at
            from public.webhook_events where delivery_id = %s order by received_at, id
            """,
            (delivery_id,),
        )
        events = cur.fetchall()
    for key in ("institution_id", "notification_id", "recipient_id", "template_id"):
        row[key] = str(row[key]) if row.get(key) else None
    for key in ("student_id", "parent_id", "profile_id", "event_id"):
        row[key] = str(row[key]) if row.get(key) else None
    row["reason_label"] = REASONS.get(row["status_reason"] or "")
    row["trigger_label"] = (
        TRIGGERS[row["trigger_code"]].label if row["trigger_code"] in TRIGGERS else None
    )
    row["can_retry"] = row["status"] in RETRYABLE
    row["locked_by"] = None  # internal
    return serialise({**row, "attempts": attempts, "webhook_events": events})


def _retry_one(
    conn: psycopg.Connection, institution: str, delivery_id: str
) -> tuple[dict[str, Any] | None, str | None]:
    """Queue a failed or dead delivery again. Returns (row, refusal reason)."""
    from services.notifications import recipients

    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, notification_id::text as notification_id, channel, status,
                   attempt_count, destination, profile_id::text as profile_id,
                   parent_id::text as parent_id, student_id::text as student_id
            from public.notification_deliveries
            where id = %s and institution_id = %s for update
            """,
            (delivery_id, institution),
        )
        row = cur.fetchone()
    if row is None:
        return None, "not_found"
    if row["status"] not in RETRYABLE:
        return row, "Only failed or undeliverable messages can be retried."
    if row["attempt_count"] >= 20:
        return row, "This message has been tried 20 times; it cannot be retried again."
    contact = recipients.resolve(
        conn,
        {
            "profile_id": row["profile_id"],
            "parent_id": row["parent_id"],
            "student_id": row["student_id"],
        },
    )
    if contact is None:
        return row, "The recipient no longer exists."
    destination = contact.email if row["channel"] == "email" else contact.whatsapp
    if not destination:
        return row, "The recipient has no address for this channel."
    if contact.email_failed if row["channel"] == "email" else contact.whatsapp_failed:
        return row, (
            "This contact failed before (bounce or unknown number). Correct the guardian's "
            "email or phone first; that clears the mark."
        )
    conn.execute(
        """
        update public.notification_deliveries
           set status = 'pending', next_attempt_at = now(), destination = %s,
               max_attempts = least(attempt_count + 3, 20), failure_code = null,
               failure_reason = null, failed_at = null, provider_message_id = null,
               provider_status = null, accepted_at = null, delivered_at = null, read_at = null,
               status_reason = null, locked_until = null, locked_by = null
         where id = %s
        """,
        (destination, delivery_id),
    )
    rollup(conn, row["notification_id"])
    return row, None


def retry(user: CurrentUser, delivery_ids: list[str]) -> dict[str, Any]:
    if not delivery_ids:
        raise ValidationError(details={"ids": ["Choose at least one message."]})
    if len(delivery_ids) > 100:
        raise ValidationError(details={"ids": ["Retry at most 100 messages at a time."]})
    queued: list[str] = []
    refused: list[dict[str, str]] = []
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        for delivery_id in delivery_ids:
            _row, problem = _retry_one(conn, institution, delivery_id)
            if problem == "not_found":
                if len(delivery_ids) == 1:
                    raise NotFoundError("Delivery not found.")
                refused.append({"id": delivery_id, "reason": "Not found."})
            elif problem:
                if len(delivery_ids) == 1:
                    raise ConflictError(problem, code="retry_refused")
                refused.append({"id": delivery_id, "reason": problem})
            else:
                queued.append(delivery_id)
        if queued:
            _audit(
                conn,
                user,
                institution,
                "notification.delivery_retried",
                "notification_delivery",
                queued[0] if len(queued) == 1 else None,
                {"delivery_ids": queued, "count": len(queued)},
            )
    return {"queued": queued, "refused": refused}


def report(user: CurrentUser, args: dict[str, Any], fmt: str) -> Response:
    data = stats(user, args)
    columns = [
        "Date",
        "Email sent",
        "Email delivered",
        "Email failed",
        "Email pending",
        "Email skipped",
        "WhatsApp sent",
        "WhatsApp delivered",
        "WhatsApp read",
        "WhatsApp failed",
        "WhatsApp pending",
        "WhatsApp skipped",
        "Push sent",
        "Push failed",
        "Push pending",
        "Push skipped",
    ]
    rows = [
        [
            d["date"],
            d["email"]["sent"],
            d["email"]["delivered"],
            d["email"]["failed"],
            d["email"]["pending"],
            d["email"]["skipped"],
            d["whatsapp"]["sent"],
            d["whatsapp"]["delivered"],
            d["whatsapp"]["read"],
            d["whatsapp"]["failed"],
            d["whatsapp"]["pending"],
            d["whatsapp"]["skipped"],
            d["push"]["sent"],
            d["push"]["failed"],
            d["push"]["pending"],
            d["push"]["skipped"],
        ]
        for d in data["daily"]
    ]
    total = data["deliveries"]
    table = {
        "title": "Notification delivery report",
        "subtitle": [
            f"{data['range']['from']} to {data['range']['to']}",
            f"Notifications: {data['notifications']['total']}. Messages sent: {total['sent']}, "
            f"delivered: {total['delivered']}, failed: {total['failed']}, "
            f"pending: {total['pending']}.",
            "Sent = accepted by the provider; delivered = confirmed by the provider.",
        ],
        "columns": columns,
        "rows": rows,
    }
    stem = f"notifications-{data['range']['from']}-to-{data['range']['to']}"
    return download(table, fmt, stem)


def contact_issues(user: CurrentUser) -> list[dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            """
            select pa.id::text as parent_id, pa.full_name, pa.email, pa.phone, pa.whatsapp_phone,
                   pa.email_failed_at, pa.email_failure_reason, pa.whatsapp_failed_at,
                   pa.whatsapp_failure_reason,
                   coalesce((select string_agg(s.full_name, ', ' order by s.full_name)
                             from public.student_parents sp
                             join public.students s on s.id = sp.student_id
                             where sp.parent_id = pa.id and s.deleted_at is null), '') as students
            from public.parents pa
            where pa.institution_id = %s and pa.deleted_at is null
              and (pa.email_failed_at is not null or pa.whatsapp_failed_at is not null)
            order by greatest(pa.email_failed_at, pa.whatsapp_failed_at) desc nulls last
            limit 500
            """,
            (institution,),
        )
        return serialise(cur.fetchall())


# ------------------------------------------------------------------ trigger settings


def trigger_view(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        current = rules.trigger_settings(conn, institution)
        college = institution_service.load_settings(conn, institution)
    settings = _settings()
    return serialise(
        {
            "triggers": [
                {
                    "code": code,
                    "label": trigger.label,
                    "description": trigger.description,
                    "category": trigger.category,
                    "category_label": CATEGORY_LABELS.get(trigger.category, trigger.category),
                    "default_channels": list(trigger.default_channels),
                    "students_email": trigger.student_email,
                    "staff_email": trigger.staff_email,
                    "whatsapp_needs_priority": trigger.whatsapp_needs_priority,
                    "enabled": current[code].enabled,
                    "channels": list(current[code].channels),
                    "customised": current[code].customised,
                    "updated_at": current[code].updated_at,
                    "updated_by_name": current[code].updated_by_name,
                }
                for code, trigger in TRIGGERS.items()
            ],
            "college": {key: college[key] for key in COLLEGE_KEYS},
            "providers": describe(settings),
        }
    )


def save_triggers(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    for key in body:
        if key not in ("triggers", "college"):
            errors.add(key, "Unknown field.")
    triggers = body.get("triggers") or {}
    if not isinstance(triggers, dict):
        errors.add("triggers", "Must map trigger codes to settings.")
        triggers = {}
    clean: dict[str, tuple[bool, list[str]]] = {}
    for code, value in triggers.items():
        if code not in TRIGGERS:
            errors.add(f"triggers.{code}", "Unknown trigger.")
            continue
        if not isinstance(value, dict) or not isinstance(value.get("enabled"), bool):
            errors.add(f"triggers.{code}", "Give enabled (true or false) and channels.")
            continue
        channels = value.get("channels")
        if not isinstance(channels, list) or any(c not in ("email", "whatsapp") for c in channels):
            errors.add(f"triggers.{code}.channels", "Use a list of email and whatsapp.")
            continue
        clean[code] = (value["enabled"], sorted(set(channels)))
    college = body.get("college") or {}
    if not isinstance(college, dict) or any(k not in COLLEGE_KEYS for k in college):
        errors.add("college", f"Only {', '.join(COLLEGE_KEYS)} can be changed here.")
        college = {}
    errors.raise_if_any()
    if college:
        institution_service.update_settings(user, college)
    if clean:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            before = rules.trigger_settings(conn, institution)
            changes = {}
            for code, (enabled, channels) in clean.items():
                old = before[code]
                if old.enabled == enabled and list(old.channels) == channels and old.customised:
                    continue
                conn.execute(
                    """
                    insert into public.notification_trigger_settings
                        (institution_id, trigger_code, enabled, channels, updated_by)
                    values (%s, %s, %s, %s, %s)
                    on conflict (institution_id, trigger_code) do update
                       set enabled = excluded.enabled, channels = excluded.channels,
                           updated_by = excluded.updated_by
                    """,
                    (institution, code, enabled, channels, user.profile_id),
                )
                changes[code] = {
                    "from": {"enabled": old.enabled, "channels": list(old.channels)},
                    "to": {"enabled": enabled, "channels": channels},
                }
            if changes:
                _audit(
                    conn,
                    user,
                    institution,
                    "notification.triggers_updated",
                    "institution",
                    institution,
                    {"changes": changes},
                )
    return trigger_view(user)


# ------------------------------------------------------------------ templates


def _variables(code: str) -> list[dict[str, str]]:
    return [
        {"name": name, "label": VARIABLE_LABELS.get(name, name)}
        for name in TEMPLATES[code].all_variables
    ]


def _template_rows(conn: psycopg.Connection, institution: str) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select t.id::text as id, t.code, t.channel, t.language, t.subject, t.body,
                   t.provider_template_name, t.provider_language, t.variables, t.is_active,
                   t.provider_status, t.provider_category, t.provider_rejection_reason,
                   t.provider_checked_at, t.version, t.updated_at, p.full_name as updated_by_name
            from public.notification_templates t
            left join public.profiles p on p.id = t.updated_by
            where t.institution_id = %s and t.deleted_at is null
              and t.channel in ('email', 'whatsapp')
            order by t.code, t.channel, t.language
            """,
            (institution,),
        )
        return cur.fetchall()


def template_list(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        rows = _template_rows(conn, institution)
    by_code: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for row in rows:
        by_code.setdefault(row["code"], {"email": [], "whatsapp": []})[row["channel"]].append(row)
    out = []
    for code, template in TEMPLATES.items():
        stored = by_code.get(code, {"email": [], "whatsapp": []})
        out.append(
            {
                "code": code,
                "label": template.label,
                "trigger": template.trigger,
                "trigger_label": TRIGGERS[template.trigger].label,
                "featured": template.featured,
                "variables": _variables(code),
                "default": {"subject": template.email_subject, "body": template.email_body},
                "email": stored["email"],
                "whatsapp": stored["whatsapp"],
                "whatsapp_suggestion": (
                    {
                        "name": template.whatsapp.name,
                        "body": template.whatsapp.body,
                        "parameters": list(template.whatsapp.parameters),
                    }
                    if template.whatsapp
                    else None
                ),
            }
        )
    return serialise({"templates": out, "languages": list(LANGUAGES)})


def _code(code: str) -> Any:
    if code not in TEMPLATES:
        raise NotFoundError("Template not found.")
    return TEMPLATES[code]


def _validate_email(code: str, body: dict[str, Any], errors: Errors) -> tuple[str, str]:
    subject = string_field(body, "subject", errors, max_length=templates.MAX_SUBJECT) or ""
    text = string_field(body, "body", errors, max_length=templates.MAX_BODY, strip=False) or ""
    allowed = TEMPLATES[code].all_variables
    for field, value in (("subject", subject), ("body", text)):
        unknown = templates.unknown_placeholders(value, allowed)
        if unknown:
            errors.add(
                field, "Unknown placeholder(s): " + ", ".join("{{" + u + "}}" for u in unknown)
            )
        if templates.malformed(value):
            errors.add(field, "Placeholders are written {{name}}; a brace is left unmatched.")
    if "\n" in subject or "\r" in subject:
        errors.add("subject", "The subject must be one line.")
    return subject, text.strip()


def _language(body: dict[str, Any], errors: Errors) -> str:
    language = body.get("language") or "en"
    if language not in LANGUAGES:
        errors.add("language", f"Use one of: {', '.join(LANGUAGES)}.")
        return "en"
    return str(language)


def _upsert_template(
    conn: psycopg.Connection,
    institution: str,
    code: str,
    channel: str,
    language: str,
    values: dict[str, Any],
    user: CurrentUser,
) -> str:
    existing = conn.execute(
        "select id::text from public.notification_templates where institution_id = %s "
        "and code = %s and channel = %s and language = %s and deleted_at is null for update",
        (institution, code, channel, language),
    ).fetchone()
    params = {**values, "updated_by": user.profile_id}
    if existing:
        sets = ", ".join(f"{k} = %({k})s" for k in params)
        conn.execute(
            f"update public.notification_templates set {sets}, version = version + 1 "  # noqa: S608
            "where id = %(id)s",
            {**params, "id": existing[0]},
        )
        return existing[0]
    columns = ["institution_id", "code", "channel", "language", *params]
    row = conn.execute(
        f"insert into public.notification_templates ({', '.join(columns)}) "  # noqa: S608
        f"values ({', '.join('%(' + c + ')s' for c in columns)}) returning id::text",
        {
            "institution_id": institution,
            "code": code,
            "channel": channel,
            "language": language,
            **params,
        },
    ).fetchone()
    assert row is not None
    return row[0]


def save_email_template(user: CurrentUser, code: str, body: dict[str, Any]) -> dict[str, Any]:
    _code(code)
    errors = Errors()
    for key in body:
        if key not in ("subject", "body", "language", "is_active"):
            errors.add(key, "Unknown field.")
    subject, text = _validate_email(code, body, errors)
    language = _language(body, errors)
    active = body.get("is_active", True)
    if not isinstance(active, bool):
        errors.add("is_active", "Must be true or false.")
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        template_id = _upsert_template(
            conn,
            institution,
            code,
            "email",
            language,
            {
                "subject": subject,
                "body": text,
                "variables": templates.placeholders(subject + "\n" + text),
                "is_active": active,
            },
            user,
        )
        _audit(
            conn,
            user,
            institution,
            "notification.template_saved",
            "notification_template",
            template_id,
            {"code": code, "channel": "email", "language": language},
        )
    return template_list(user)


def reset_template(user: CurrentUser, code: str, channel: str, language: str) -> dict[str, Any]:
    _code(code)
    if channel not in ("email", "whatsapp") or language not in LANGUAGES:
        raise NotFoundError("Template not found.")
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        row = conn.execute(
            "update public.notification_templates set deleted_at = now(), is_active = false, "
            "updated_by = %s where institution_id = %s and code = %s and channel = %s "
            "and language = %s and deleted_at is null returning id::text",
            (user.profile_id, institution, code, channel, language),
        ).fetchone()
        if row is None:
            raise NotFoundError("The college has no template of its own here.")
        _audit(
            conn,
            user,
            institution,
            "notification.template_reset",
            "notification_template",
            row[0],
            {"code": code, "channel": channel, "language": language},
        )
    return template_list(user)


def save_whatsapp_template(user: CurrentUser, code: str, body: dict[str, Any]) -> dict[str, Any]:
    import re

    template = _code(code)
    errors = Errors()
    for key in body:
        if key not in (
            "template_name",
            "provider_language",
            "language",
            "parameters",
            "body",
            "is_active",
        ):
            errors.add(key, "Unknown field.")
    name = string_field(body, "template_name", errors, max_length=512)
    if name and not re.fullmatch(r"[a-z0-9_]{1,512}", name):
        errors.add(
            "template_name", "Use the template's name at Meta: lower-case letters, digits and _."
        )
    provider_language = string_field(body, "provider_language", errors, max_length=10)
    if provider_language and not re.fullmatch(r"[a-z]{2,3}(_[A-Z]{2})?", provider_language):
        errors.add("provider_language", "Use Meta's language code, e.g. en, en_US, mr or hi.")
    language = _language(body, errors)
    parameters = body.get("parameters")
    if not isinstance(parameters, list) or any(not isinstance(p, str) for p in parameters):
        errors.add("parameters", "List the variable for {{1}}, {{2}} ... in order.")
        parameters = []
    elif len(parameters) > 20:
        errors.add("parameters", "At most 20 parameters.")
    else:
        unknown = [p for p in parameters if p not in template.all_variables]
        if unknown:
            errors.add("parameters", "Unknown variable(s): " + ", ".join(unknown))
    text = string_field(body, "body", errors, required=False, max_length=1024, strip=False)
    if text:
        numbers = sorted({int(n) for n in re.findall(r"\{\{\s*(\d+)\s*\}\}", text)})
        if numbers != list(range(1, len(parameters) + 1)):
            errors.add(
                "body",
                f"The text has placeholders {{{{1}}}} to {{{{{len(numbers)}}}}} but "
                f"{len(parameters)} parameter(s) are listed; they must match.",
            )
    active = body.get("is_active", True)
    if not isinstance(active, bool):
        errors.add("is_active", "Must be true or false.")
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        previous = conn.execute(
            "select provider_template_name, provider_language, provider_status "
            "from public.notification_templates where institution_id = %s and code = %s "
            "and channel = 'whatsapp' and language = %s and deleted_at is null",
            (institution, code, language),
        ).fetchone()
        same = previous is not None and previous[0] == name and previous[1] == provider_language
        template_id = _upsert_template(
            conn,
            institution,
            code,
            "whatsapp",
            language,
            {
                "provider_template_name": name,
                "provider_language": provider_language,
                "variables": parameters,
                "body": (text or "").strip()
                or (template.whatsapp.body if template.whatsapp else f"WhatsApp template {name}"),
                "is_active": active,
                # A different template must be checked at Meta again before it is used.
                "provider_status": previous[2] if same and previous else None,
            },
            user,
        )
        _audit(
            conn,
            user,
            institution,
            "notification.template_saved",
            "notification_template",
            template_id,
            {"code": code, "channel": "whatsapp", "template": name, "language": provider_language},
        )
    return template_list(user)


def sync_whatsapp(user: CurrentUser) -> dict[str, Any]:
    """Read approval status of this college's WhatsApp templates from Meta."""
    settings = _settings()
    providers = build_providers(settings)
    try:
        if providers.whatsapp is None:
            raise ConflictError(
                "WhatsApp is not configured on the server (WHATSAPP_* settings).",
                code="provider_disabled",
            )
        try:
            remote = providers.whatsapp.list_templates()
        except ProviderError as exc:
            raise ConflictError(f"Meta did not answer: {exc}", code="provider_error") from exc
    finally:
        providers.close()
    found = {(t.name, t.language): t for t in remote}
    import re

    with db().connection() as conn:
        institution = institution_scope(user, conn)
        rows = conn.execute(
            "select id::text, provider_template_name, provider_language, variables "
            "from public.notification_templates where institution_id = %s "
            "and channel = 'whatsapp' and deleted_at is null",
            (institution,),
        ).fetchall()
        summary = {"checked": 0, "approved": 0, "not_approved": 0, "missing": 0, "warnings": []}
        for template_id, name, language, params in rows:
            item = found.get((name, language))
            summary["checked"] += 1
            if item is None:
                status, category, reason, text = "NOT_FOUND", None, None, None
                summary["missing"] += 1
            else:
                status = item.status if item.status in _META_STATUSES else "PENDING"
                category, reason, text = item.category, item.rejected_reason, item.body
                summary["approved" if status == "APPROVED" else "not_approved"] += 1
                if text:
                    count = len(set(re.findall(r"\{\{\s*(\d+)\s*\}\}", text)))
                    if count != len(params or []):
                        summary["warnings"].append(
                            f"{name} ({language}) has {count} placeholder(s) at Meta but "
                            f"{len(params or [])} parameter(s) here."
                        )
            conn.execute(
                """
                update public.notification_templates
                   set provider_status = %s, provider_category = %s,
                       provider_rejection_reason = %s, provider_checked_at = now(),
                       body = coalesce(%s, body)
                 where id = %s
                """,
                (status, category, reason, text, template_id),
            )
        _audit(
            conn,
            user,
            institution,
            "notification.whatsapp_templates_synced",
            "institution",
            institution,
            {k: v for k, v in summary.items() if k != "warnings"},
        )
    return {"summary": summary, **template_list(user)}


_META_STATUSES = (
    "APPROVED",
    "PENDING",
    "REJECTED",
    "PAUSED",
    "DISABLED",
    "IN_APPEAL",
    "LIMIT_EXCEEDED",
    "ARCHIVED",
    "DELETED",
    "PENDING_DELETION",
)


def preview(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    del user
    code = body.get("code")
    if code not in TEMPLATES:
        raise ValidationError(details={"code": ["Unknown template."]})
    template = TEMPLATES[code]
    sample = variables.sample(template.all_variables)
    channel = body.get("channel") or "email"
    if channel == "whatsapp":
        parameters = body.get("parameters") or (
            list(template.whatsapp.parameters) if template.whatsapp else []
        )
        if not isinstance(parameters, list) or any(
            p not in template.all_variables for p in parameters
        ):
            raise ValidationError(details={"parameters": ["Unknown variable."]})
        message = templates.render_whatsapp("preview", "en", parameters, sample)
        text = body.get("body") or (template.whatsapp.body if template.whatsapp else "")
        return {
            "channel": "whatsapp",
            "parameters": message["parameters"],
            "text": templates.whatsapp_preview(str(text), message["parameters"]),
        }
    errors = Errors()
    subject, text = _validate_email(
        code,
        {
            "subject": body.get("subject") or template.email_subject,
            "body": body.get("body") or template.email_body,
        },
        errors,
    )
    errors.raise_if_any()
    email = templates.render_email(subject, text, sample)
    return {"channel": "email", "subject": email.subject, "text": email.text, "html": email.html}
