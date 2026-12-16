"""Recipients: contacts, contact health, preferences and consent (ADR-036).

Who: every notification has one recipient row. A guardian (parent_id set) is reached
at the guardian record's email (or their login's email) and WhatsApp number
(whatsapp_phone, else phone). A student is reached at the student record's email (or
their login's). Staff at their login's email.

Preferences live in notification_preferences, owned by the guardian record for
guardians and by the login for students and staff:

    email      on unless switched off for a category (or for 'all'); a Brevo
               unsubscribe or spam complaint switches 'all' off
    whatsapp   off unless there is a recorded opt-in (channel whatsapp, category all)
               for the number on record now: consent_given_at set, consent_destination
               equal to the current number, not opted out. Changing the number needs a
               new opt-in. A category can still be switched off after opting in.

Contact health: a hard bounce or "not a WhatsApp number" marks the guardian's contact
as failed; nothing more is sent to it until the office corrects it (the database
clears the mark when the email or phone changes).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg.rows import dict_row

CONSENT_SOURCES = ("admission_form", "portal", "whatsapp_reply", "admin")
OPT_OUT_SOURCES = ("portal", "admin", "whatsapp_reply", "email_unsubscribe", "spam_complaint")
PREFERENCE_CATEGORIES = ("attendance", "fee", "exam", "form", "announcement", "event")


def preference_category(notification: dict[str, Any], kind: str) -> str:
    """The message-settings category a notification falls under (S-58, A-205).

    Events are announcements whose kind is "event"; the inbox sorts them the same way.
    Staff have no separate events choice, so theirs stay under announcements.
    """
    if kind == "staff":
        return str(notification["category"])
    data = notification.get("data") or {}
    if notification["category"] == "announcement" and (
        data.get("kind") == "event" or notification.get("template_code") == "event_reminder"
    ):
        return "event"
    return str(notification["category"])


@dataclass(frozen=True)
class Contact:
    kind: str  # guardian | student | staff
    name: str
    email: str | None
    whatsapp: str | None
    email_failed: str | None
    whatsapp_failed: str | None
    parent_id: str | None
    profile_id: str | None
    student_id: str | None
    student_name: str | None
    language: str

    @property
    def owner(self) -> tuple[str, str]:
        """(column, id) that owns this person's preferences."""
        if self.kind == "guardian" and self.parent_id:
            return ("parent_id", self.parent_id)
        return ("profile_id", self.profile_id or "")


def resolve(conn: psycopg.Connection, recipient: dict[str, Any]) -> Contact | None:
    """The person behind a notification_recipients row, or None if they are gone."""
    with conn.cursor(row_factory=dict_row) as cur:
        student_name = None
        if recipient.get("student_id"):
            cur.execute(
                "select full_name, profile_id::text as profile_id, email from public.students "
                "where id = %s",
                (recipient["student_id"],),
            )
            student = cur.fetchone()
            student_name = student["full_name"] if student else None
        else:
            student = None
        if recipient.get("parent_id"):
            cur.execute(
                """
                select pa.full_name, coalesce(pa.email, pr.email) as email,
                       coalesce(pa.whatsapp_phone, pa.phone) as whatsapp,
                       pa.email_failure_reason, pa.email_failed_at,
                       pa.whatsapp_failure_reason, pa.whatsapp_failed_at,
                       pa.preferred_language
                from public.parents pa
                left join public.profiles pr on pr.id = pa.profile_id and pr.deleted_at is null
                where pa.id = %s and pa.deleted_at is null
                """,
                (recipient["parent_id"],),
            )
            row = cur.fetchone()
            if row is None:
                return None
            return Contact(
                "guardian",
                row["full_name"],
                row["email"],
                row["whatsapp"],
                (row["email_failure_reason"] or "failed") if row["email_failed_at"] else None,
                (row["whatsapp_failure_reason"] or "failed") if row["whatsapp_failed_at"] else None,
                recipient["parent_id"],
                recipient.get("profile_id"),
                recipient.get("student_id"),
                student_name,
                row["preferred_language"] or "en",
            )
        if not recipient.get("profile_id"):
            return None
        cur.execute(
            "select full_name, email, status from public.profiles "
            "where id = %s and deleted_at is null",
            (recipient["profile_id"],),
        )
        profile = cur.fetchone()
        if profile is None or profile["status"] == "disabled":
            return None
        is_student = student is not None and student["profile_id"] == recipient["profile_id"]
        return Contact(
            "student" if is_student else "staff",
            profile["full_name"],
            (student["email"] if is_student and student["email"] else None) or profile["email"],
            None,
            None,
            None,
            None,
            recipient["profile_id"],
            recipient.get("student_id"),
            student_name,
            "en",
        )


def preferences(conn: psycopg.Connection, contact: Contact) -> dict[tuple[str, str], dict]:
    column, owner = contact.owner
    if not owner:
        return {}
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"select channel, category, enabled, consent_given_at, consent_source, "  # noqa: S608
            f"consent_destination, opted_out_at, opt_out_source "
            f"from public.notification_preferences where {column} = %s",
            (owner,),
        )
        return {(r["channel"], r["category"]): r for r in cur.fetchall()}


def _off(row: dict[str, Any] | None) -> bool:
    return row is not None and (not row["enabled"] or row["opted_out_at"] is not None)


def email_rule(prefs: dict[tuple[str, str], dict], category: str) -> str | None:
    if _off(prefs.get(("email", "all"))) or _off(prefs.get(("email", category))):
        return "opted_out"
    return None


def whatsapp_rule(
    prefs: dict[tuple[str, str], dict], category: str, destination: str
) -> str | None:
    consent = prefs.get(("whatsapp", "all"))
    if consent is not None and consent["opted_out_at"] is not None:
        return "opted_out"
    if (
        consent is None
        or not consent["enabled"]
        or consent["consent_given_at"] is None
        or consent["consent_destination"] != destination
    ):
        return "no_consent"
    if _off(prefs.get(("whatsapp", category))):
        return "opted_out"
    return None


# ------------------------------------------------------------------ recording choices


def _upsert(
    conn: psycopg.Connection,
    institution: str,
    column: str,
    owner: str,
    channel: str,
    category: str,
    values: dict[str, Any],
) -> None:
    assert column in ("parent_id", "profile_id")
    sets = ", ".join(f"{k} = %({k})s" for k in values)
    params = {"i": institution, "o": owner, "ch": channel, "cat": category, **values}
    updated = conn.execute(
        f"update public.notification_preferences set {sets} "  # noqa: S608
        f"where {column} = %(o)s and channel = %(ch)s and category = %(cat)s",
        params,
    ).rowcount
    if not updated:
        cols = ", ".join(values)
        vals = ", ".join(f"%({k})s" for k in values)
        conn.execute(
            f"insert into public.notification_preferences "  # noqa: S608
            f"(institution_id, {column}, channel, category, {cols}) "
            f"values (%(i)s, %(o)s, %(ch)s, %(cat)s, {vals})",
            params,
        )


def record_whatsapp_consent(
    conn: psycopg.Connection,
    *,
    institution: str,
    column: str,
    owner: str,
    destination: str,
    source: str,
    recorded_by: str | None,
) -> None:
    assert source in CONSENT_SOURCES
    _upsert(
        conn,
        institution,
        column,
        owner,
        "whatsapp",
        "all",
        {
            "enabled": True,
            "consent_given_at": _now_sql(conn),
            "consent_source": source,
            "consent_destination": destination,
            "recorded_by": recorded_by,
            "opted_out_at": None,
            "opt_out_source": None,
        },
    )


def withdraw_whatsapp_consent(
    conn: psycopg.Connection,
    *,
    institution: str,
    column: str,
    owner: str,
    source: str,
    recorded_by: str | None,
) -> None:
    assert source in OPT_OUT_SOURCES
    _upsert(
        conn,
        institution,
        column,
        owner,
        "whatsapp",
        "all",
        {
            "enabled": False,
            "opted_out_at": _now_sql(conn),
            "opt_out_source": source,
            "recorded_by": recorded_by,
        },
    )


def set_category(
    conn: psycopg.Connection,
    *,
    institution: str,
    column: str,
    owner: str,
    channel: str,
    category: str,
    enabled: bool,
    source: str,
) -> None:
    """Switch one channel on or off for a category ('all' for every category)."""
    _upsert(
        conn,
        institution,
        column,
        owner,
        channel,
        category,
        {
            "enabled": enabled,
            "opted_out_at": None if enabled else _now_sql(conn),
            "opt_out_source": None if enabled else source,
        },
    )


def _now_sql(conn: psycopg.Connection) -> Any:
    row = conn.execute("select now()").fetchone()
    return row[0] if row else None
