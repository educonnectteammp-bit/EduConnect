"""Business rules: which channels a notification may use (ADR-034, ADR-036).

Evaluated in this order for every notification and external channel; the first rule
that says no is recorded as the delivery's skip reason:

    1. the college has the channel switched on (settings channel_email / channel_whatsapp)
    2. the trigger is switched on, and the channel is chosen for it
    3. the recipient may get this channel for this trigger (students: email only, and
       only for their own results, forms, announcements and events; staff: email for
       announcements and schedule changes)
    4. WhatsApp for announcement-type triggers only when the message is important or
       urgent
    5. the provider for the channel is configured on the server

Contact, consent and template checks follow in the planner (recipients, templates).
Quiet hours only delay a delivery, they never skip it.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg
from psycopg.rows import dict_row

from services.notifications.catalogue import CHANNELS, TRIGGERS, Trigger


@dataclass(frozen=True)
class TriggerSetting:
    code: str
    enabled: bool
    channels: tuple[str, ...]
    customised: bool
    updated_at: datetime | None = None
    updated_by_name: str | None = None


def trigger_settings(conn: psycopg.Connection, institution: str) -> dict[str, TriggerSetting]:
    """Every trigger with this college's choice, or the default when it has none."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select t.trigger_code, t.enabled, t.channels, t.updated_at, p.full_name
            from public.notification_trigger_settings t
            left join public.profiles p on p.id = t.updated_by
            where t.institution_id = %s
            """,
            (institution,),
        )
        stored = {r["trigger_code"]: r for r in cur.fetchall()}
    out: dict[str, TriggerSetting] = {}
    for code, trigger in TRIGGERS.items():
        row = stored.get(code)
        if row is None:
            out[code] = TriggerSetting(code, True, trigger.default_channels, False)
        else:
            out[code] = TriggerSetting(
                code,
                bool(row["enabled"]),
                tuple(c for c in CHANNELS if c in (row["channels"] or [])),
                True,
                row["updated_at"],
                row["full_name"],
            )
    return out


def channel_rule(
    *,
    channel: str,
    trigger: Trigger,
    setting: TriggerSetting,
    college: dict[str, Any],
    recipient_kind: str,
    priority: str,
    provider_enabled: bool,
) -> str | None:
    """The skip reason for this channel, or None when the rules allow it."""
    if not college.get(f"channel_{channel}", channel == "email"):
        return "college_channel_off"
    if not setting.enabled:
        return "trigger_off"
    if channel not in setting.channels:
        return "channel_off"
    if recipient_kind == "student" and (channel != "email" or not trigger.student_email):
        return "not_for_students"
    if recipient_kind == "staff" and (channel != "email" or not trigger.staff_email):
        return "not_for_staff"
    if channel == "whatsapp" and trigger.whatsapp_needs_priority and priority == "normal":
        return "routine_priority"
    if not provider_enabled:
        return "provider_disabled"
    return None


def quiet_until(now: datetime, zone: Any, college: dict[str, Any], priority: str) -> datetime:
    """When a delivery may be sent: now, or the end of quiet hours for routine messages.

    Quiet hours run from quiet_hours_start to quiet_hours_end in the college's time zone
    and may wrap past midnight (21 to 7). Equal hours mean no quiet period. Urgent
    messages are never held.
    """
    if priority == "urgent" or not college.get("quiet_hours_enabled", True):
        return now
    start = int(college.get("quiet_hours_start", 21))
    end = int(college.get("quiet_hours_end", 7))
    if start == end:
        return now
    local = now.astimezone(zone)
    hour = local.hour
    quiet = (start <= hour < end) if start < end else (hour >= start or hour < end)
    if not quiet:
        return now
    resume = local.replace(hour=end, minute=0, second=0, microsecond=0)
    if resume <= local:
        resume += timedelta(days=1)
    return resume.astimezone(UTC)
