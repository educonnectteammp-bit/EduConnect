"""Communication preferences and WhatsApp consent (ADR-036).

    portal   GET/PUT /me/notification-preferences: a guardian chooses email categories,
             opts in to WhatsApp for the number on record (source "portal") or opts out;
             a student chooses email for results, forms and announcements; staff for
             announcements. Nobody can opt in for a number other than their own.
    admin    GET/PUT /admin/notifications/parents/<id>/preferences: the office records a
             guardian's opt-in from the signed admission form (source "admission_form") or
             another written request ("admin"), records an opt-out, and switches email
             categories on a guardian's request. Every change is audited.

In-app notifications cannot be switched off: they are the record of what the college
told the family.
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, institution_scope, serialise
from services.institution_service import load_settings
from services.notifications import recipients
from services.notifications.catalogue import CATEGORY_LABELS
from services.permissions import Role
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.validation import Errors

CATEGORIES_BY_KIND = {
    "guardian": ("attendance", "fee", "exam", "form", "announcement", "event"),
    "student": ("exam", "form", "announcement", "event"),
    "staff": ("announcement",),
}
# In message settings events are their own choice (S-58, A-205).
PREFERENCE_LABELS = {**CATEGORY_LABELS, "announcement": "Announcements", "event": "Events"}


def _view(
    conn: psycopg.Connection,
    contact: recipients.Contact,
    institution: str,
    whatsapp_provider: bool,
) -> dict[str, Any]:
    prefs = recipients.preferences(conn, contact)
    college = load_settings(conn, institution)
    categories = CATEGORIES_BY_KIND[contact.kind]

    def enabled(channel: str, category: str) -> bool:
        row = prefs.get((channel, category))
        return row is None or (row["enabled"] and row["opted_out_at"] is None)

    consent = prefs.get(("whatsapp", "all"))
    consent_rule = (
        recipients.whatsapp_rule(prefs, "all", contact.whatsapp or "") if contact.whatsapp else None
    )
    return serialise(
        {
            "kind": contact.kind,
            "name": contact.name,
            "categories": [{"code": c, "label": PREFERENCE_LABELS[c]} for c in categories],
            "email": {
                "address": contact.email,
                "available": bool(college.get("channel_email", True)),
                "problem": contact.email_failed,
                "all": enabled("email", "all"),
                "categories": {c: enabled("email", c) for c in categories},
                "opt_out_source": (prefs.get(("email", "all")) or {}).get("opt_out_source"),
            },
            "whatsapp": (
                {
                    "number": contact.whatsapp,
                    "available": bool(college.get("channel_whatsapp")) and whatsapp_provider,
                    "problem": contact.whatsapp_failed,
                    "consent": {
                        "given": consent_rule is None,
                        "status": consent_rule or "given",
                        "given_at": consent["consent_given_at"] if consent else None,
                        "source": consent["consent_source"] if consent else None,
                        "for_number": consent["consent_destination"] if consent else None,
                        "opted_out_at": consent["opted_out_at"] if consent else None,
                        "opt_out_source": consent["opt_out_source"] if consent else None,
                    },
                    "categories": {c: enabled("whatsapp", c) for c in categories},
                }
                if contact.kind == "guardian"
                else None
            ),
            "in_app": {"always_on": True},
        }
    )


def _apply(
    conn: psycopg.Connection,
    contact: recipients.Contact,
    institution: str,
    body: dict[str, Any],
    *,
    source: str,
    consent_source: str,
    recorded_by: str | None,
) -> dict[str, Any]:
    errors = Errors()
    allowed = {"email", "whatsapp", "whatsapp_consent", "consent_source"}
    for key in body:
        if key not in allowed:
            errors.add(key, "Unknown field.")
    categories = CATEGORIES_BY_KIND[contact.kind]
    changes: dict[str, Any] = {}
    for channel in ("email", "whatsapp"):
        value = body.get(channel)
        if value is None:
            continue
        if channel == "whatsapp" and contact.kind != "guardian":
            errors.add("whatsapp", "WhatsApp messages are only sent to guardians.")
            continue
        if not isinstance(value, dict) or any(
            (k not in categories and k != "all") or not isinstance(v, bool)
            for k, v in value.items()
        ):
            errors.add(channel, f"Map {', '.join(('all', *categories))} to true or false.")
            continue
        if channel == "whatsapp" and "all" in value:
            errors.add("whatsapp", "Use whatsapp_consent to opt in or out of WhatsApp.")
            continue
        changes[channel] = value
    consent = body.get("whatsapp_consent")
    if consent is not None:
        if contact.kind != "guardian":
            errors.add("whatsapp_consent", "WhatsApp messages are only sent to guardians.")
        elif not isinstance(consent, bool):
            errors.add("whatsapp_consent", "Must be true or false.")
        elif consent and not contact.whatsapp:
            errors.add("whatsapp_consent", "There is no mobile number on record.")
    errors.raise_if_any()
    column, owner = contact.owner
    for channel, values in changes.items():
        for category, on in values.items():
            recipients.set_category(
                conn,
                institution=institution,
                column=column,
                owner=owner,
                channel=channel,
                category=category,
                enabled=on,
                source=source,
            )
    if consent is True:
        recipients.record_whatsapp_consent(
            conn,
            institution=institution,
            column=column,
            owner=owner,
            destination=contact.whatsapp or "",
            source=consent_source,
            recorded_by=recorded_by,
        )
    elif consent is False:
        recipients.withdraw_whatsapp_consent(
            conn,
            institution=institution,
            column=column,
            owner=owner,
            source=source,
            recorded_by=recorded_by,
        )
    return {
        "email": changes.get("email"),
        "whatsapp": changes.get("whatsapp"),
        "whatsapp_consent": consent,
        "consent_source": consent_source if consent else None,
        "whatsapp_number": contact.whatsapp if consent is not None else None,
    }


def _whatsapp_provider() -> bool:
    from flask import current_app

    return current_app.extensions["settings"].notify_whatsapp_provider != "disabled"


# ------------------------------------------------------------------ portal (own)


def _own_contact(conn: psycopg.Connection, user: CurrentUser) -> tuple[recipients.Contact, str]:
    if user.institution_id is None:
        raise NotFoundError("No preferences for this account.")
    if user.role == Role.PARENT:
        row = conn.execute(
            "select id::text from public.parents where profile_id = %s and deleted_at is null",
            (user.profile_id,),
        ).fetchone()
        if row is None:
            raise NotFoundError("No guardian record is linked to this account.")
        contact = recipients.resolve(conn, {"parent_id": row[0], "profile_id": user.profile_id})
    else:
        student = None
        if user.role == Role.STUDENT:
            found = conn.execute(
                "select id::text from public.students where profile_id = %s and deleted_at is null",
                (user.profile_id,),
            ).fetchone()
            student = found[0] if found else None
        contact = recipients.resolve(conn, {"profile_id": user.profile_id, "student_id": student})
    if contact is None:
        raise NotFoundError("No preferences for this account.")
    return contact, user.institution_id


def my_preferences(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        contact, institution = _own_contact(conn, user)
        return _view(conn, contact, institution, _whatsapp_provider())


def update_my_preferences(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    if "consent_source" in body:
        raise ValidationError(details={"consent_source": ["Unknown field."]})
    with db().connection() as conn:
        contact, institution = _own_contact(conn, user)
        applied = _apply(
            conn,
            contact,
            institution,
            body,
            source="portal",
            consent_source="portal",
            recorded_by=user.profile_id,
        )
        audit_service.record(
            conn,
            "notification.preferences_updated",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="parent" if contact.kind == "guardian" else "profile",
            entity_id=contact.parent_id or contact.profile_id,
            metadata={"by": "self", **{k: v for k, v in applied.items() if v is not None}},
        )
        return _view(conn, contact, institution, _whatsapp_provider())


# ------------------------------------------------------------------ admin (a guardian)


def _parent_contact(
    conn: psycopg.Connection, institution: str, parent_id: str
) -> recipients.Contact:
    row = conn.execute(
        "select profile_id::text from public.parents where id = %s and institution_id = %s "
        "and deleted_at is null",
        (parent_id, institution),
    ).fetchone()
    if row is None:
        raise NotFoundError("Guardian not found.")
    contact = recipients.resolve(conn, {"parent_id": parent_id, "profile_id": row[0]})
    if contact is None:  # pragma: no cover - just found
        raise NotFoundError("Guardian not found.")
    return contact


def parent_preferences(user: CurrentUser, parent_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        contact = _parent_contact(conn, institution, parent_id)
        view = _view(conn, contact, institution, _whatsapp_provider())
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select a.action, a.metadata, a.occurred_at, p.full_name as actor_name
                from public.audit_logs a
                left join public.profiles p on p.id = a.actor_profile_id
                where a.entity_type = 'parent' and a.entity_id = %s
                  and a.action = 'notification.preferences_updated'
                order by a.occurred_at desc limit 20
                """,
                (parent_id,),
            )
            view["history"] = serialise(cur.fetchall())
        return view


def update_parent_preferences(
    user: CurrentUser, parent_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    consent_source = body.get("consent_source") or "admin"
    if body.get("whatsapp_consent") is True and consent_source not in ("admission_form", "admin"):
        raise ValidationError(
            details={"consent_source": ["Use admission_form or admin (a written request)."]}
        )
    if body.get("whatsapp_consent") is True and "consent_source" not in body:
        raise ConflictError(
            "Say where the guardian's consent was given (admission_form or admin).",
            code="consent_source_required",
        )
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        contact = _parent_contact(conn, institution, parent_id)
        applied = _apply(
            conn,
            contact,
            institution,
            body,
            source="admin",
            consent_source=str(consent_source),
            recorded_by=user.profile_id,
        )
        audit_service.record(
            conn,
            "notification.preferences_updated",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="parent",
            entity_id=parent_id,
            metadata={"by": "college", **{k: v for k, v in applied.items() if v is not None}},
        )
    return parent_preferences(user, parent_id)
