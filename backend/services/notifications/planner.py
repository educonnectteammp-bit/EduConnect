"""Planning: one notification becomes one delivery per external channel (ADR-034).

The modules that produce notifications only write the in-app message. The worker then
plans each new notification once (planned_at), in a short transaction, by:

    1. mapping its template code to a trigger (catalogue)
    2. finding the person and their contacts (recipients.resolve)
    3. for email and WhatsApp in turn, the first reason not to send, if any:
       business rules (rules.channel_rule), no contact, failed contact, preferences and
       WhatsApp consent, the same message already sent to the same address, no
       approved WhatsApp template
    4. rendering the message with the college's template or the built-in one
    5. holding routine messages until quiet hours end (urgent ones go at once)

and writing a notification_deliveries row per channel: `pending` with the rendered
message, or `skipped` with the reason. The idempotency key (notification + channel) and
the unique (notification_id, channel) make planning safe to repeat.

Push (Phase 12, ADR-053) mirrors the in-app inbox rather than the college's channel
settings: a person with an account and at least one signed-in mobile device gets one
`push` delivery with the in-app title and text, held for quiet hours like the others.
Nobody without a device gets a push row (it is not a skipped channel).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from config import Settings
from services import push_devices
from services.fee_calc import institution_zone
from services.institution_service import load_settings
from services.notifications import recipients, rules, templates, variables
from services.notifications.catalogue import CHANNELS, TRIGGERS, TemplateCode, template_for
from services.notifications.providers import Providers
from services.notifications.status import rollup

DUPLICATE_WINDOW_HOURS = 12
logger = logging.getLogger(__name__)


@dataclass
class _College:
    settings: dict[str, Any]
    triggers: dict[str, rules.TriggerSetting]
    zone: Any
    name: str


@dataclass
class PlanResult:
    notifications: int = 0
    deliveries: int = 0
    skipped: int = 0
    errors: int = 0
    reasons: dict[str, int] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "notifications": self.notifications,
            "deliveries": self.deliveries,
            "skipped": self.skipped,
            "errors": self.errors,
            "skip_reasons": dict(sorted(self.reasons.items())),
        }


def _college(conn: psycopg.Connection, institution: str, cache: dict[str, _College]) -> _College:
    if institution not in cache:
        row = conn.execute(
            "select name from public.institutions where id = %s", (institution,)
        ).fetchone()
        cache[institution] = _College(
            load_settings(conn, institution),
            rules.trigger_settings(conn, institution),
            institution_zone(conn, institution),
            row[0] if row else "your college",
        )
    return cache[institution]


def email_template(
    conn: psycopg.Connection, institution: str, code: TemplateCode, language: str
) -> dict[str, Any]:
    """The college's own email template for this code (in the person's language, else
    English), or the built-in one."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, subject, body, version, language
            from public.notification_templates
            where institution_id = %s and code = %s and channel = 'email'
              and language in (%s, 'en') and is_active and deleted_at is null
            order by (language = %s) desc
            limit 1
            """,
            (institution, code.code, language, language),
        )
        row = cur.fetchone()
    if row:
        return row
    return {
        "id": None,
        "subject": code.email_subject,
        "body": code.email_body,
        "version": None,
        "language": "en",
    }


def whatsapp_template(
    conn: psycopg.Connection, institution: str, code: TemplateCode, language: str
) -> dict[str, Any] | None:
    """The college's WhatsApp template for this code approved at Meta, or None."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, provider_template_name, provider_language, variables,
                   body, version
            from public.notification_templates
            where institution_id = %s and code = %s and channel = 'whatsapp'
              and provider_status = 'APPROVED' and is_active and deleted_at is null
              and language in (%s, 'en')
            order by (language = %s) desc
            limit 1
            """,
            (institution, code.code, language, language),
        )
        row = cur.fetchone()
    if row is None:
        return None
    if not row["variables"] and code.whatsapp is not None:
        row["variables"] = list(code.whatsapp.parameters)
    return row


def _duplicate(
    conn: psycopg.Connection,
    institution: str,
    channel: str,
    destination: str,
    code: str,
    notification: dict[str, Any],
    student_id: str | None,
) -> bool:
    row = conn.execute(
        """
        select 1 from public.notification_deliveries
        where institution_id = %s and channel = %s and destination = %s
          and template_code = %s and event_id is not distinct from %s
          and student_id is not distinct from %s
          and status not in ('skipped', 'cancelled', 'failed', 'dead')
          and created_at > now() - make_interval(hours => %s)
        limit 1
        """,
        (
            institution,
            channel,
            destination,
            code,
            notification["source_id"],
            student_id,
            DUPLICATE_WINDOW_HOURS,
        ),
    ).fetchone()
    return row is not None


def _insert(conn: psycopg.Connection, values: dict[str, Any]) -> None:
    columns = list(values)
    conn.execute(
        f"insert into public.notification_deliveries ({', '.join(columns)}) "  # noqa: S608
        f"values ({', '.join(f'%({c})s' for c in columns)}) "
        "on conflict (notification_id, channel) do nothing",
        values,
    )


def plan_notification(
    conn: psycopg.Connection,
    notification: dict[str, Any],
    *,
    app: Settings,
    providers: Providers,
    now: datetime,
    cache: dict[str, _College],
    result: PlanResult,
) -> None:
    institution = notification["institution_id"]
    college = _college(conn, institution, cache)
    code = template_for(notification["template_code"], notification["category"])
    trigger = TRIGGERS[code.trigger]
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, profile_id::text as profile_id, parent_id::text as parent_id, "
            "student_id::text as student_id from public.notification_recipients "
            "where notification_id = %s order by created_at, id limit 1",
            (notification["id"],),
        )
        recipient = cur.fetchone()
    contact = recipients.resolve(conn, recipient) if recipient else None
    if recipient is not None and contact is not None:
        prefs = recipients.preferences(conn, contact)
        portal = app.staff_app_url if contact.kind == "staff" else app.portal_app_url
        values = variables.build(
            conn,
            notification=notification,
            recipient_kind=contact.kind,
            recipient_name=contact.name,
            student_name=contact.student_name,
            college_name=college.name,
            portal_url=portal,
            zone=college.zone,
            today=now.astimezone(college.zone).date(),
        )
        send_at = rules.quiet_until(now, college.zone, college.settings, notification["priority"])
        for channel in CHANNELS:
            _plan_channel(
                conn,
                channel=channel,
                notification=notification,
                recipient=recipient,
                contact=contact,
                prefs=prefs,
                values=values,
                code=code,
                trigger_setting=college.triggers[trigger.code],
                college=college,
                app=app,
                providers=providers,
                send_at=send_at,
                result=result,
            )
        _plan_push(
            conn,
            notification=notification,
            recipient=recipient,
            contact=contact,
            code=code,
            app=app,
            providers=providers,
            send_at=send_at,
            result=result,
        )
    conn.execute(
        "update public.notifications set planned_at = %s, trigger_code = %s where id = %s",
        (now, trigger.code, notification["id"]),
    )
    rollup(conn, notification["id"])
    result.notifications += 1


def _plan_channel(
    conn: psycopg.Connection,
    *,
    channel: str,
    notification: dict[str, Any],
    recipient: dict[str, Any],
    contact: recipients.Contact,
    prefs: dict[tuple[str, str], dict],
    values: dict[str, Any],
    code: TemplateCode,
    trigger_setting: rules.TriggerSetting,
    college: _College,
    app: Settings,
    providers: Providers,
    send_at: datetime,
    result: PlanResult,
) -> None:
    institution = notification["institution_id"]
    trigger = TRIGGERS[code.trigger]
    destination = contact.email if channel == "email" else contact.whatsapp
    reason = rules.channel_rule(
        channel=channel,
        trigger=trigger,
        setting=trigger_setting,
        college=college.settings,
        recipient_kind=contact.kind,
        priority=notification["priority"],
        provider_enabled=providers.for_channel(channel) is not None,
    )
    if reason is None and not destination:
        reason = "no_contact"
    if reason is None and (contact.email_failed if channel == "email" else contact.whatsapp_failed):
        reason = "contact_invalid"
    if reason is None:
        reason = (
            recipients.email_rule(prefs, recipients.preference_category(notification, contact.kind))
            if channel == "email"
            else recipients.whatsapp_rule(
                prefs, recipients.preference_category(notification, contact.kind), destination or ""
            )
        )
    if reason is None and _duplicate(
        conn, institution, channel, destination or "", code.code, notification, contact.student_id
    ):
        reason = "duplicate"
    template: dict[str, Any] | None = None
    if reason is None:
        template = (
            email_template(conn, institution, code, contact.language)
            if channel == "email"
            else whatsapp_template(conn, institution, code, contact.language)
        )
        if template is None:
            reason = "template_not_approved"
    row: dict[str, Any] = {
        "institution_id": institution,
        "notification_id": notification["id"],
        "recipient_id": recipient["id"],
        "channel": channel,
        "trigger_code": trigger.code,
        "template_code": code.code,
        "event_type": notification["source_type"],
        "event_id": notification["source_id"],
        "student_id": contact.student_id,
        "parent_id": contact.parent_id,
        "profile_id": contact.profile_id,
        "recipient_kind": contact.kind,
        "recipient_name": contact.name,
        "destination": destination,
        "priority": notification["priority"],
        "max_attempts": app.notify_max_attempts,
        "idempotency_key": f"notification:{notification['id']}:{channel}",
    }
    if reason is not None:
        row.update(status="skipped", status_reason=reason)
        result.skipped += 1
        result.reasons[reason] = result.reasons.get(reason, 0) + 1
    else:
        assert template is not None
        provider = providers.for_channel(channel)
        row.update(
            status="pending",
            next_attempt_at=send_at,
            provider=provider.name,
            template_id=template["id"],
            template_version=template["version"],
        )
        if channel == "email":
            email = templates.render_email(template["subject"], template["body"], values)
            row.update(subject=email.subject, body=email.text, content=Jsonb({"html": email.html}))
        else:
            message = templates.render_whatsapp(
                template["provider_template_name"],
                template["provider_language"],
                template["variables"],
                values,
            )
            row.update(
                body=templates.whatsapp_preview(template["body"] or "", message["parameters"]),
                content=Jsonb(message),
            )
        result.deliveries += 1
    _insert(conn, row)


PUSH_DESTINATION = "mobile app"


def _plan_push(
    conn: psycopg.Connection,
    *,
    notification: dict[str, Any],
    recipient: dict[str, Any],
    contact: recipients.Contact,
    code: TemplateCode,
    app: Settings,
    providers: Providers,
    send_at: datetime,
    result: PlanResult,
) -> None:
    provider = providers.push
    profile_id = recipient.get("profile_id")
    if provider is None or not profile_id or not push_devices.active_tokens(conn, profile_id):
        return
    title = (notification["title"] or "EduConnect")[:120]
    body = (notification["body"] or "")[:600]
    _insert(
        conn,
        {
            "institution_id": notification["institution_id"],
            "notification_id": notification["id"],
            "recipient_id": recipient["id"],
            "channel": "push",
            "trigger_code": TRIGGERS[code.trigger].code,
            "template_code": code.code,
            "event_type": notification["source_type"],
            "event_id": notification["source_id"],
            "student_id": contact.student_id,
            "parent_id": contact.parent_id,
            "profile_id": profile_id,
            "recipient_kind": contact.kind,
            "recipient_name": contact.name,
            "destination": PUSH_DESTINATION,
            "subject": title,
            "body": body,
            "content": Jsonb(
                {
                    "title": title,
                    "body": body,
                    "data": {
                        "notification_id": notification["id"],
                        "recipient_id": recipient["id"],
                        "category": notification["category"],
                        # Where a tap opens (S-62); the phone falls back to the message.
                        "link": notification.get("link_path"),
                    },
                }
            ),
            "priority": notification["priority"],
            "status": "pending",
            "next_attempt_at": send_at,
            "provider": provider.name,
            "max_attempts": app.notify_max_attempts,
            "idempotency_key": f"notification:{notification['id']}:push",
        },
    )
    result.deliveries += 1


def plan_pending(
    conn: psycopg.Connection,
    *,
    app: Settings,
    providers: Providers,
    limit: int = 100,
    now: datetime | None = None,
) -> PlanResult:
    """Plan up to `limit` new notifications in one transaction. Several workers can run
    at once: rows another worker is planning are skipped (SKIP LOCKED)."""
    now = now or datetime.now(UTC)
    result = PlanResult()
    cache: dict[str, _College] = {}
    with conn.transaction():
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select id::text as id, institution_id::text as institution_id, template_code,
                       category, priority, title, body, data, source_type, link_path,
                       source_id::text as source_id, created_at
                from public.notifications
                where planned_at is null and scheduled_for <= %s
                order by created_at
                limit %s
                for update skip locked
                """,
                (now, limit),
            )
            rows = cur.fetchall()
        for notification in rows:
            try:
                with conn.transaction():  # savepoint: one bad row never blocks the rest
                    plan_notification(
                        conn,
                        notification,
                        app=app,
                        providers=providers,
                        now=now,
                        cache=cache,
                        result=result,
                    )
            except psycopg.Error:
                logger.exception("Could not plan notification %s", notification["id"])
                # Planned with no deliveries: it stays in the in-app inbox only.
                conn.execute(
                    "update public.notifications set planned_at = %s where id = %s",
                    (now, notification["id"]),
                )
                rollup(conn, notification["id"])
                result.errors += 1
    return result
