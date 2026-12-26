"""College information and institution-wide settings.

Settings live in institutions.settings (jsonb) but are only ever read and written
through SETTINGS below: every key has a type, limits and a default, unknown keys are
refused, and readers always get a complete, typed dictionary.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from zoneinfo import available_timezones

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, institution_scope, integrity_error, serialise
from utils.errors import ConflictError, NotFoundError
from utils.validation import (
    Errors,
    code_field,
    optional_email_field,
    phone_field,
    string_field,
)


@dataclass(frozen=True)
class Setting:
    kind: str  # int | bool | choice
    default: Any
    label: str
    minimum: int | None = None
    maximum: int | None = None
    choices: tuple[str, ...] = ()
    # Plain-language label per choice, in the same order (shown in the settings form).
    choice_labels: tuple[str, ...] = ()


SETTINGS: dict[str, Setting] = {
    "attendance_threshold": Setting(
        "int", 75, "Minimum attendance percentage", minimum=50, maximum=100
    ),
    "fee_reminder_days": Setting(
        "int", 7, "Days before a fee due date to remind", minimum=0, maximum=60
    ),
    # Fee reminders and portal visibility (ADR-025, register §6).
    "fee_reminders_enabled": Setting(
        "bool", True, "Send fee reminders and payment confirmations to guardians"
    ),
    "fee_overdue_reminder_days": Setting(
        "int", 7, "Days between reminders while a fee stays overdue", minimum=1, maximum=60
    ),
    "fee_student_visibility": Setting(
        "choice",
        "full",
        "What students see about their own fees",
        choices=("full", "status", "hidden"),
        choice_labels=(
            "Full details: amounts, payments and receipts",
            "Status only: paid, pending or overdue",
            "Nothing: fees are shown to parents only",
        ),
    ),
    # Spec S-33: printing a published result only if the college allows it (A-200).
    "results_print_enabled": Setting(
        "bool", False, "Students and parents may print their published results"
    ),
    "exam_lookahead_days": Setting(
        "int", 30, "Days ahead shown as upcoming examinations", minimum=1, maximum=120
    ),
    # Attendance policy (ADR-019, register A-10). Read only through attendance_policy.
    "attendance_leave_policy": Setting(
        "choice",
        "exclude",
        "Approved leave in the attendance percentage",
        choices=("exclude", "present", "absent"),
        choice_labels=(
            "Not counted (left out of the total)",
            "Counted as attended",
            "Counted as absent",
        ),
    ),
    "attendance_min_sessions": Setting(
        "int", 10, "Lectures held before shortage alerts start", minimum=1, maximum=100
    ),
    "attendance_edit_window_hours": Setting(
        "int", 48, "Hours a teacher may correct saved attendance", minimum=0, maximum=168
    ),
    "attendance_alert_scope": Setting(
        "choice",
        "overall_and_subject",
        "Which percentage triggers shortage alerts",
        choices=("overall_and_subject", "overall"),
        choice_labels=("Overall and each subject", "Overall only"),
    ),
    "attendance_alert_cooldown_days": Setting(
        "int", 7, "Days between reminders while a student stays short", minimum=1, maximum=60
    ),
    "attendance_notify_on_recovery": Setting(
        "bool", False, "Tell guardians when attendance recovers above the threshold"
    ),
    # Forms, documents and announcements (ADR-030 to ADR-033, register §8).
    "form_reminders_enabled": Setting(
        "bool", True, "Send form reminders to students and guardians"
    ),
    "form_deadline_reminder_days": Setting(
        "int",
        3,
        "Days before a form's closing date to remind (and again the day before)",
        minimum=1,
        maximum=14,
    ),
    "form_incomplete_reminder_days": Setting(
        "int", 7, "Days between reminders while a form is not filled in", minimum=1, maximum=30
    ),
    "form_overdue_reminder_days": Setting(
        "int", 7, "Days between reminders while a form is overdue", minimum=1, maximum=30
    ),
    "form_overdue_reminder_max": Setting(
        "int", 3, "Overdue reminders per form and student", minimum=0, maximum=10
    ),
    "upload_max_mb": Setting(
        "int", 5, "Largest file students and staff may upload (MB)", minimum=1, maximum=10
    ),
    "event_reminder_hours": Setting(
        "int", 24, "Hours before an important event to remind", minimum=1, maximum=168
    ),
    "periods_per_day": Setting("int", 8, "Teaching periods per day", minimum=1, maximum=12),
    "default_language": Setting(
        "choice",
        "en",
        "Default language for messages",
        choices=("en", "mr", "hi"),
        choice_labels=("English", "Marathi", "Hindi"),
    ),
    "notify_parents_on_absence": Setting("bool", True, "Tell parents when a student is absent"),
    "low_attendance_alerts": Setting("bool", True, "Send low-attendance alerts"),
    "channel_email": Setting("bool", True, "Email notifications"),
    "channel_whatsapp": Setting("bool", False, "WhatsApp notifications"),
    # Quiet hours (ADR-036): routine email and WhatsApp wait until the morning; urgent
    # messages are sent at once. Hours are in the college's time zone (0-23).
    "quiet_hours_enabled": Setting(
        "bool", True, "Hold routine email and WhatsApp messages during quiet hours"
    ),
    "quiet_hours_start": Setting(
        "int", 21, "Quiet hours start (hour of the day, 0-23)", minimum=0, maximum=23
    ),
    "quiet_hours_end": Setting(
        "int", 7, "Quiet hours end (hour of the day, 0-23)", minimum=0, maximum=23
    ),
    "channel_push": Setting("bool", True, "Mobile push notifications"),
    "channel_in_app": Setting("bool", True, "In-app notifications"),
}


def load_settings(conn: psycopg.Connection, institution_id: str) -> dict[str, Any]:
    row = conn.execute(
        "select settings from public.institutions where id = %s", (institution_id,)
    ).fetchone()
    stored = row[0] if row and isinstance(row[0], dict) else {}
    return {key: stored.get(key, spec.default) for key, spec in SETTINGS.items()}


def settings_schema() -> list[dict[str, Any]]:
    return [
        {
            "key": key,
            "kind": spec.kind,
            "label": spec.label,
            "default": spec.default,
            "minimum": spec.minimum,
            "maximum": spec.maximum,
            "choices": list(spec.choices),
            "choice_labels": dict(zip(spec.choices, spec.choice_labels, strict=False)),
        }
        for key, spec in SETTINGS.items()
    ]


_SELECT = """
select id::text as id, name, code, address, city, state, phone, email, website, timezone,
       status, created_at, updated_at,
       (select count(*) from public.students s
         where s.institution_id = i.id and s.deleted_at is null) as student_count,
       (select count(*) from public.teachers t
         where t.institution_id = i.id and t.deleted_at is null) as teacher_count,
       (select count(*) from public.profiles p
         where p.institution_id = i.id and p.role = 'COLLEGE_ADMIN' and p.deleted_at is null
           and p.status in ('active', 'invited')) as admin_count
from public.institutions i
where deleted_at is null
"""


def _fetch(conn: psycopg.Connection, institution_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SELECT + " and id = %s", (institution_id,))
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Institution not found.")
    row["settings"] = load_settings(conn, institution_id)
    return row


def get_institution(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        result = serialise(_fetch(conn, institution))
    result["settings_schema"] = settings_schema()
    return result


def list_institutions(user: CurrentUser) -> list[dict[str, Any]]:
    """Super admin: every institution (for the switcher and platform overview)."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SELECT + " order by name")
        return [serialise(r) for r in cur.fetchall()]


def _clean_info(body: dict[str, Any], *, partial: bool, errors: Errors) -> dict[str, Any]:
    values: dict[str, Any] = {}

    def want(name: str) -> bool:
        return not partial or name in body

    if want("name"):
        values["name"] = string_field(body, "name", errors, max_length=200)
        if values["name"] is not None and len(values["name"]) < 2:
            errors.add("name", "Use at least 2 characters.")
    for name, length in (("address", 500), ("city", 100), ("state", 100), ("website", 200)):
        if want(name):
            values[name] = string_field(body, name, errors, required=False, max_length=length)
    if want("phone"):
        values["phone"] = phone_field(body, "phone", errors, required=False)
    if want("email"):
        values["email"] = optional_email_field(body, "email", errors)
    if want("timezone"):
        tz = string_field(body, "timezone", errors, max_length=64)
        if tz is not None and tz not in available_timezones():
            errors.add("timezone", "Choose a valid time zone, e.g. Asia/Kolkata.")
        values["timezone"] = tz
    if values.get("website") and not str(values["website"]).startswith(("https://", "http://")):
        errors.add("website", "Start the address with https://")
    return values


def update_institution(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    values = _clean_info(body, partial=True, errors=errors)
    if "code" in body:
        if user.is_super_admin:
            values["code"] = code_field(body, "code", errors)
        else:
            errors.add("code", "Only a platform administrator can change the institution code.")
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            existing = _fetch(conn, institution)
            changes = {k: v for k, v in values.items() if existing.get(k) != v}
            if changes:
                sets = ", ".join(f"{k} = %({k})s" for k in changes)
                conn.execute(
                    f"update public.institutions set {sets} where id = %(id)s",  # noqa: S608
                    {**changes, "id": institution},
                )
                audit_service.record(
                    conn,
                    "institution.updated",
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                    entity_type="institution",
                    entity_id=institution,
                    metadata={
                        "changes": {
                            k: {"from": existing.get(k), "to": v} for k, v in changes.items()
                        }
                    },
                )
    except psycopg.errors.UniqueViolation as exc:
        raise ConflictError(
            "Another institution already uses this code.",
            code="duplicate",
            details={"code": ["Another institution already uses this code."]},
        ) from exc
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return get_institution(user)


def update_settings(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    clean: dict[str, Any] = {}
    for key, value in body.items():
        spec = SETTINGS.get(key)
        if spec is None:
            errors.add(key, "Unknown setting.")
            continue
        if spec.kind == "bool":
            if not isinstance(value, bool):
                errors.add(key, "Must be true or false.")
                continue
        elif spec.kind == "int":
            if isinstance(value, bool) or not isinstance(value, int):
                errors.add(key, "Must be a whole number.")
                continue
            if spec.minimum is not None and value < spec.minimum:
                errors.add(key, f"Must be {spec.minimum} or more.")
                continue
            if spec.maximum is not None and value > spec.maximum:
                errors.add(key, f"Must be {spec.maximum} or less.")
                continue
        elif value not in spec.choices:
            errors.add(key, f"Must be one of: {', '.join(spec.choices)}.")
            continue
        clean[key] = value
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        current = load_settings(conn, institution)
        changes = {k: v for k, v in clean.items() if current.get(k) != v}
        if changes:
            conn.execute(
                "update public.institutions set settings = settings || %s where id = %s",
                (Jsonb(changes), institution),
            )
            audit_service.record(
                conn,
                "institution.settings_updated",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="institution",
                entity_id=institution,
                metadata={
                    "changes": {k: {"from": current.get(k), "to": v} for k, v in changes.items()}
                },
            )
    return get_institution(user)


def create_institution(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    """Super admin only (institutions.manage)."""
    errors = Errors()
    values = _clean_info(body, partial=False, errors=errors)
    values["code"] = code_field(body, "code", errors)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            row = conn.execute(
                """
                insert into public.institutions
                    (name, code, address, city, state, phone, email, website, timezone)
                values (%(name)s, %(code)s, %(address)s, %(city)s, %(state)s, %(phone)s,
                        %(email)s, %(website)s, %(timezone)s)
                returning id::text
                """,
                values,
            ).fetchone()
            assert row is not None
            audit_service.record(
                conn,
                "institution.created",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=row[0],
                entity_type="institution",
                entity_id=row[0],
                metadata={"code": values["code"], "name": values["name"]},
            )
            return serialise(_fetch(conn, row[0]))
    except psycopg.errors.UniqueViolation as exc:
        raise ConflictError(
            "Another institution already uses this code.",
            code="duplicate",
            details={"code": ["Another institution already uses this code."]},
        ) from exc
