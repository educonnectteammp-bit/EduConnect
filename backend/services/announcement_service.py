"""Announcements, notices, examination schedules and events (Phase 7, ADR-032).

Kinds
    announcement    general news
    notice          a formal college notice
    exam_schedule   publishes a scheduled examination's timetable; the timetable shown
                    is always read live from the examination (administrators only)
    event           an announcement with a start (and optional end) and a venue; important
                    and urgent events get a reminder before they start (register §8)

Lifecycle: draft -> scheduled (publish_at) -> published -> archived. A scheduled
announcement is published by the reminder job (tasks.communications) at publish_at.
Publication notifies the audience once; expired, archived, deleted and unpublished
announcements are never sent and never shown in feeds. After publication the text,
priority, expiry, event details and attachments may be edited (edits are counted and
dated) but the audience may not, so the notified group and the readers stay the same.

Audience: targets (college / department / course / semester / division / student) times
audiences (students, parents, teachers). Teachers granted announcements.manage may write
only to their own divisions and students, for students and parents.

Readership: opening an announcement records a read (announcement_reads) for the
signed-in person; the author sees how many of the notified people with an account
have read it.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg
from flask import Response, request
from psycopg import sql
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audience, audit_service, notify, storage
from services.admin_common import db, institution_scope, like, page_meta, serialise
from services.document_service import file_response
from services.fee_calc import institution_zone
from services.institution_service import load_settings
from services.permissions import Permission, Role
from utils.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from utils.validation import Errors, choice_field, datetime_field, string_field

KINDS = ("announcement", "notice", "exam_schedule", "event")
KIND_LABELS = {
    "announcement": "Announcement",
    "notice": "College notice",
    "exam_schedule": "Examination schedule",
    "event": "Event",
}
PRIORITIES = ("normal", "important", "urgent")
CATEGORIES = ("general", "academic", "exam", "fee", "event", "holiday", "emergency")
NOTIFY_AUDIENCES = ("students", "parents", "teachers")
TEACHER_AUDIENCES = ("students", "parents")
MAX_ATTACHMENTS = 5
MB = 1024 * 1024
P = Permission

_SQL = """
    select a.id::text as id, a.institution_id::text as institution_id, a.title, a.body, a.kind,
           a.category, a.priority, a.status, a.publish_at, a.published_at, a.expires_at,
           a.event_starts_at, a.event_ends_at, a.event_venue, a.event_organizer,
           a.event_registration,
           a.examination_id::text as examination_id, ex.name as examination_name,
           a.created_by::text as created_by, cp.full_name as created_by_name,
           cp.role as created_by_role, pp.full_name as published_by_name, a.archived_at,
           a.edited_at, a.edit_count, a.notification_count, a.created_at, a.updated_at,
           a.deleted_at
    from public.announcements a
    left join public.profiles cp on cp.id = a.created_by
    left join public.profiles pp on pp.id = a.published_by
    left join public.examinations ex on ex.id = a.examination_id
"""


_LIST_SQL = """
    select a.id::text as id, a.institution_id::text as institution_id, a.title, a.body, a.kind,
           a.category, a.priority, a.status, a.publish_at, a.published_at, a.expires_at,
           a.event_starts_at, a.event_ends_at, a.event_venue, a.event_organizer,
           a.event_registration,
           a.examination_id::text as examination_id, ex.name as examination_name,
           a.created_by::text as created_by, cp.full_name as created_by_name,
           a.archived_at, a.edited_at, a.edit_count, a.notification_count, a.created_at,
           a.deleted_at,
           (select count(*) from public.announcement_reads r where r.announcement_id = a.id)
               as reads,
           count(*) over () as _total
    from public.announcements a
    left join public.profiles cp on cp.id = a.created_by
    left join public.examinations ex on ex.id = a.examination_id
    where a.institution_id = %(i)s and a.deleted_at is null
      and (%(kind)s::text is null or a.kind = %(kind)s)
      and (%(q)s::text is null or a.title ilike %(q)s)
      and (%(status)s::text is null
           or (%(status)s = 'expired' and a.status = 'published' and a.expires_at <= now())
           or (%(status)s = 'published' and a.status = 'published'
               and (a.expires_at is null or a.expires_at > now()))
           or (%(status)s not in ('expired', 'published') and a.status = %(status)s))
      and (%(admin)s or a.created_by = %(me)s)
    order by case a.status when 'scheduled' then 0 when 'draft' then 1
                           when 'published' then 2 else 3 end,
             coalesce(a.published_at, a.publish_at, a.created_at) desc
    limit %(limit)s offset %(offset)s
"""


def _now() -> datetime:
    return datetime.now(UTC)


def _expired(row: dict[str, Any], now: datetime) -> bool:
    return row["expires_at"] is not None and row["expires_at"] <= now


def _display_status(row: dict[str, Any], now: datetime) -> str:
    if row["status"] == "published" and _expired(row, now):
        return "expired"
    return str(row["status"])


def _manageable(user: CurrentUser, row: dict[str, Any]) -> bool:
    if not user.has(P.ANNOUNCEMENTS_MANAGE):
        return False
    if user.is_admin:
        return user.is_super_admin or row["institution_id"] == user.institution_id
    return row["created_by"] == user.profile_id and row["institution_id"] == user.institution_id


def _load(conn: psycopg.Connection, user: CurrentUser, announcement_id: str) -> dict[str, Any]:
    """An announcement the caller manages (404 otherwise)."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SQL + " where a.id = %s and a.deleted_at is null", (announcement_id,))
        row = cur.fetchone()
    if row is None or not _manageable(user, row):
        raise NotFoundError("Announcement not found.")
    if user.is_super_admin and row["institution_id"] != institution_scope(user, conn):
        raise NotFoundError("Announcement not found.")
    return row


def _targets(conn: psycopg.Connection, row: dict[str, Any]) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select target_type, target_id, array_agg(audience order by audience) as audiences "
            "from public.announcement_targets where announcement_id = %s "
            "group by target_type, target_id order by target_type",
            (row["id"],),
        )
        rows = cur.fetchall()
    return audience.describe(conn, row["institution_id"], rows)


def _audiences(conn: psycopg.Connection, announcement_id: str) -> list[str]:
    rows = conn.execute(
        "select distinct audience from public.announcement_targets where announcement_id = %s",
        (announcement_id,),
    ).fetchall()
    found = {r[0] for r in rows}
    if "all" in found:
        found |= {"students", "parents", "teachers"}
    if "staff" in found:
        found.add("teachers")
    return sorted(found & set(NOTIFY_AUDIENCES))


def _attachments(conn: psycopg.Connection, announcement_id: str) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, original_name, mime_type, size_bytes, created_at "
            "from public.announcement_attachments "
            "where announcement_id = %s and deleted_at is null "
            "order by created_at",
            (announcement_id,),
        )
        return cur.fetchall()


def _timetable(conn: psycopg.Connection, examination_id: str | None) -> dict[str, Any] | None:
    if examination_id is None:
        return None
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select e.id::text as id, e.name, e.status, e.starts_on, e.ends_on,
                   s.name as semester_name, c.code as course_code
            from public.examinations e
            join public.semesters s on s.id = e.semester_id
            join public.courses c on c.id = s.course_id
            where e.id = %s
            """,
            (examination_id,),
        )
        exam = cur.fetchone()
        if exam is None:
            return None
        cur.execute(
            """
            select sub.code as subject_code, sub.name as subject_name, es.exam_date,
                   es.start_time, es.end_time, es.venue, es.max_marks
            from public.examination_subjects es
            join public.subjects sub on sub.id = es.subject_id
            where es.examination_id = %s
            order by es.exam_date nulls last, es.start_time nulls last, sub.code
            """,
            (examination_id,),
        )
        exam["papers"] = cur.fetchall() if exam["status"] in ("scheduled", "published") else []
    return exam


# ------------------------------------------------------------------ staff: list and options


def list_announcements(
    user: CurrentUser,
    *,
    status: str | None,
    kind: str | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            _LIST_SQL,
            {
                "i": institution,
                "kind": kind,
                "q": like(q),
                "status": status,
                "admin": user.is_admin,
                "me": user.profile_id,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    now = _now()
    out = []
    for row in rows:
        item = {k: v for k, v in row.items() if k not in ("deleted_at", "institution_id", "body")}
        item["display_status"] = _display_status(row, now)
        item["excerpt"] = row["body"][:200]
        out.append(item)
    return serialise(out), page_meta(page, page_size, rows)


def options(user: CurrentUser) -> dict[str, Any]:
    from services.form_service import target_options

    if not user.has(P.ANNOUNCEMENTS_MANAGE):
        raise ForbiddenError()
    out = target_options(user)
    out["kinds"] = [
        {"value": k, "label": KIND_LABELS[k]}
        for k in KINDS
        if user.is_admin or k != "exam_schedule"
    ]
    out["audiences"] = list(NOTIFY_AUDIENCES if user.is_admin else TEACHER_AUDIENCES)
    out["priorities"] = list(PRIORITIES)
    out["categories"] = list(CATEGORIES)
    exams: list[dict[str, Any]] = []
    if user.is_admin:
        with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select e.id::text as id, e.name, e.status, e.starts_on, e.ends_on,
                       e.semester_id::text as semester_id, c.code as course_code,
                       s.number as semester_number
                from public.examinations e
                join public.semesters s on s.id = e.semester_id
                join public.courses c on c.id = s.course_id
                where e.institution_id = %s and e.deleted_at is null
                  and e.status in ('scheduled', 'published')
                order by e.starts_on desc nulls last
                """,
                (institution_scope(user, conn),),
            )
            exams = cur.fetchall()
    out["examinations"] = serialise(exams)
    return out


# ------------------------------------------------------------------ staff: create and edit


def _parse_targets(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    body: dict[str, Any],
    errors: Errors,
) -> tuple[list[tuple[str, str | None]], list[str]] | None:
    if "targets" not in body and "audiences" not in body:
        return None
    targets = audience.parse_targets(body.get("targets"), errors)
    allowed = NOTIFY_AUDIENCES if user.is_admin else TEACHER_AUDIENCES
    raw = body.get("audiences")
    audiences: list[str] = []
    if not isinstance(raw, list) or not raw or any(a not in allowed for a in raw):
        errors.add("audiences", f"Choose who should read it: {', '.join(allowed)}.")
    else:
        audiences = sorted(set(raw))
    if targets:
        audience.check_targets(conn, user, institution, targets, errors)
    return targets, audiences


def _validate(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    body: dict[str, Any],
    current: dict[str, Any] | None,
) -> tuple[dict[str, Any], tuple[list[tuple[str, str | None]], list[str]] | None]:
    errors = Errors()
    zone = institution_zone(conn, institution)
    partial = current is not None
    published = current is not None and current["status"] in ("published", "archived")
    values: dict[str, Any] = {}

    def wanted(name: str) -> bool:
        return not partial or name in body

    if wanted("title"):
        title = string_field(body, "title", errors, max_length=200)
        if title is not None and len(title) < 2:
            errors.add("title", "Use at least 2 characters.")
        values["title"] = title
    if wanted("body"):
        values["body"] = string_field(body, "body", errors, max_length=20000, strip=False)
        if values["body"] is not None:
            values["body"] = values["body"].strip()
    if wanted("kind"):
        if published and body.get("kind") != current["kind"]:  # type: ignore[index]
            errors.add("kind", "The kind cannot change after publication.")
        kind = body.get("kind") or "announcement"
        if kind not in KINDS or (kind == "exam_schedule" and not user.is_admin):
            errors.add("kind", "Choose a kind of announcement.")
        values["kind"] = kind
    if wanted("priority"):
        values["priority"] = choice_field(body, "priority", PRIORITIES, errors, default="normal")
    if wanted("category"):
        values["category"] = (
            choice_field(body, "category", CATEGORIES, errors) if body.get("category") else None
        )
    if wanted("expires_at"):
        values["expires_at"] = datetime_field(body, "expires_at", errors, required=False, zone=zone)
    for name in ("event_starts_at", "event_ends_at"):
        if wanted(name):
            values[name] = datetime_field(body, name, errors, required=False, zone=zone)
    if wanted("event_venue"):
        values["event_venue"] = string_field(
            body, "event_venue", errors, required=False, max_length=200
        )
    # Spec S-44: organiser and registration details (A-202).
    if wanted("event_organizer"):
        values["event_organizer"] = string_field(
            body, "event_organizer", errors, required=False, max_length=200
        )
    if wanted("event_registration"):
        values["event_registration"] = string_field(
            body, "event_registration", errors, required=False, max_length=500
        )
    if wanted("examination_id"):
        exam_id = body.get("examination_id") or None
        if exam_id is not None:
            if published and exam_id != current["examination_id"]:  # type: ignore[index]
                errors.add("examination_id", "The examination cannot change after publication.")
            row = (
                conn.execute(
                    "select status from public.examinations where id = %s and institution_id = %s "
                    "and deleted_at is null",
                    (str(exam_id), institution),
                ).fetchone()
                if _is_uuid(exam_id)
                else None
            )
            if row is None or row[0] not in ("scheduled", "published"):
                errors.add("examination_id", "Choose a scheduled examination.")
        values["examination_id"] = exam_id
    target_values = None
    if not published:
        target_values = _parse_targets(conn, user, institution, body, errors)
    elif "targets" in body or "audiences" in body:
        errors.add("targets", "The audience cannot change after publication.")
    errors.raise_if_any()

    merged = {**(current or {}), **values}
    kind = merged.get("kind") or "announcement"
    if kind == "event":
        if merged.get("event_starts_at") is None:
            errors.add("event_starts_at", "An event needs a start date and time.")
        ends = merged.get("event_ends_at")
        if ends is not None and merged.get("event_starts_at") and ends <= merged["event_starts_at"]:
            errors.add("event_ends_at", "The end must be after the start.")
    else:
        # Event fields belong to events only.
        for name in EVENT_FIELDS:
            if merged.get(name) is not None:
                values[name] = None
    if kind == "exam_schedule":
        if not merged.get("examination_id"):
            errors.add("examination_id", "Choose the examination whose timetable to publish.")
    elif merged.get("examination_id"):
        values["examination_id"] = None
    if values.get("category") is None and wanted("category"):
        values["category"] = {"event": "event", "exam_schedule": "exam"}.get(kind, "general")
    expires = merged.get("expires_at")
    if expires is not None and "expires_at" in values:
        if expires <= _now():
            errors.add("expires_at", "The expiry must be in the future.")
        elif (
            merged.get("publish_at")
            and merged["status"] == "scheduled"
            and expires <= merged["publish_at"]
        ):
            errors.add("expires_at", "The expiry must be after the publication time.")
    if not partial and target_values is None:
        target_values = ([], [])
    errors.raise_if_any()
    return values, target_values


def _is_uuid(value: Any) -> bool:
    import uuid

    try:
        uuid.UUID(str(value))
    except ValueError:
        return False
    return True


def _write_targets(
    conn: psycopg.Connection,
    institution: str,
    announcement_id: str,
    targets: list[tuple[str, str | None]],
    audiences: list[str],
) -> None:
    conn.execute(
        "delete from public.announcement_targets where announcement_id = %s", (announcement_id,)
    )
    for kind, target_id in targets:
        for who in audiences:
            conn.execute(
                "insert into public.announcement_targets "
                "(institution_id, announcement_id, target_type, target_id, audience) "
                "values (%s, %s, %s, %s, %s)",
                (institution, announcement_id, kind, target_id, who),
            )


def create(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    if not user.has(P.ANNOUNCEMENTS_MANAGE):
        raise ForbiddenError()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        values, targets = _validate(conn, user, institution, body, None)
        row = conn.execute(
            """
            insert into public.announcements
                (institution_id, title, body, kind, category, priority, status, expires_at,
                 event_starts_at, event_ends_at, event_venue, event_organizer,
                 event_registration, examination_id, created_by)
            values (%s, %s, %s, %s, %s, %s, 'draft', %s, %s, %s, %s, %s, %s, %s, %s)
            returning id::text
            """,
            (
                institution,
                values["title"],
                values["body"],
                values["kind"],
                values["category"],
                values["priority"],
                values["expires_at"],
                values.get("event_starts_at"),
                values.get("event_ends_at"),
                values.get("event_venue"),
                values.get("event_organizer"),
                values.get("event_registration"),
                values.get("examination_id"),
                user.profile_id,
            ),
        ).fetchone()
        assert row is not None
        if targets is not None:
            _write_targets(conn, institution, row[0], *targets)
        audit_service.record(
            conn,
            "announcement.created",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="announcement",
            entity_id=row[0],
            metadata={"title": values["title"], "kind": values["kind"]},
        )
    return get(user, row[0])


def get(user: CurrentUser, announcement_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _load(conn, user, announcement_id)
        out = {k: v for k, v in row.items() if k not in ("deleted_at", "institution_id")}
        out["display_status"] = _display_status(row, _now())
        out["targets"] = _targets(conn, row)
        out["audiences"] = _audiences(conn, announcement_id)
        out["attachments"] = _attachments(conn, announcement_id)
        out["timetable"] = _timetable(conn, row["examination_id"])
        out["readership"] = _readership(conn, announcement_id)
    return serialise(out)


def _readership(conn: psycopg.Connection, announcement_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            with notified as (
                select r.profile_id, r.parent_id, n.data ->> 'recipient' as kind
                from public.notifications n
                join public.notification_recipients r on r.notification_id = n.id
                where n.source_type = 'announcement' and n.source_id = %(a)s
                  and n.template_code = 'announcement_published'
            )
            select count(*) as notified,
                   count(*) filter (where profile_id is not null) as with_account,
                   count(*) filter (where profile_id is null) as without_account,
                   count(*) filter (where kind = 'student') as students,
                   count(*) filter (where kind = 'guardian') as guardians,
                   count(*) filter (where kind = 'staff') as staff,
                   (select count(*) from public.announcement_reads rd
                     where rd.announcement_id = %(a)s) as reads,
                   (select count(*) from public.announcement_reads rd
                     where rd.announcement_id = %(a)s
                       and rd.profile_id in (select profile_id from notified)) as reads_notified
            from notified
            """,
            {"a": announcement_id},
        )
        totals = cur.fetchone() or {}
        cur.execute(
            """
            select p.full_name, p.role, rd.created_at as read_at
            from public.announcement_reads rd join public.profiles p on p.id = rd.profile_id
            where rd.announcement_id = %s order by rd.created_at desc limit 50
            """,
            (announcement_id,),
        )
        totals["recent_readers"] = cur.fetchall()
    return totals


def update(user: CurrentUser, announcement_id: str, body: dict[str, Any]) -> dict[str, Any]:
    with db().connection() as conn:
        row = _load(conn, user, announcement_id)
        if row["status"] == "archived":
            raise ConflictError("An archived announcement cannot be changed.", code="archived")
        values, targets = _validate(conn, user, row["institution_id"], body, row)
        if values:
            sets = [
                sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder(k)) for k in values
            ]
            if row["status"] == "published":
                sets.append(sql.SQL("edited_at = now(), edit_count = edit_count + 1"))
            conn.execute(
                sql.SQL("update public.announcements set ")
                + sql.SQL(", ").join(sets)
                + sql.SQL(" where id = %(id)s"),
                {**values, "id": announcement_id},
            )
        if targets is not None:
            _write_targets(conn, row["institution_id"], announcement_id, *targets)
        rescheduled = _schedule_changed(row, values)
        if rescheduled:
            notify_schedule_change(conn, announcement_id, user.profile_id)
        audit_service.record(
            conn,
            "announcement.updated",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=row["institution_id"],
            entity_type="announcement",
            entity_id=announcement_id,
            metadata={
                "fields": sorted(values) + (["targets"] if targets is not None else []),
                "after_publication": row["status"] == "published",
                "audience_told_of_change": rescheduled,
            },
        )
    return get(user, announcement_id)


def delete(user: CurrentUser, announcement_id: str) -> None:
    with db().connection() as conn:
        row = _load(conn, user, announcement_id)
        if row["status"] not in ("draft", "scheduled"):
            raise ConflictError(
                "A published announcement cannot be deleted. Archive it instead.",
                code="announcement_published",
            )
        conn.execute(
            "update public.announcements set deleted_at = now() where id = %s", (announcement_id,)
        )
        audit_service.record(
            conn,
            "announcement.deleted",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=row["institution_id"],
            entity_type="announcement",
            entity_id=announcement_id,
        )


def _ready(conn: psycopg.Connection, row: dict[str, Any], when: datetime) -> None:
    errors = Errors()
    count = conn.execute(
        "select count(*) from public.announcement_targets where announcement_id = %s", (row["id"],)
    ).fetchone()
    if not count or not count[0]:
        errors.add("targets", "Choose who should receive it before publishing.")
    if row["expires_at"] is not None and row["expires_at"] <= when:
        errors.add("expires_at", "It would already have expired. Choose a later expiry.")
    if row["kind"] == "event" and row["event_starts_at"] is None:  # pragma: no cover - checked
        errors.add("event_starts_at", "An event needs a start date and time.")
    errors.raise_if_any()


def publish(user: CurrentUser, announcement_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _load(conn, user, announcement_id)
        if row["status"] not in ("draft", "scheduled"):
            raise ConflictError("This announcement is already published.", code="already_published")
        _ready(conn, row, _now())
        sent = publish_now(conn, announcement_id, user.profile_id)
        audit_service.record(
            conn,
            "announcement.published",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=row["institution_id"],
            entity_type="announcement",
            entity_id=announcement_id,
            metadata={"notifications": sent},
        )
    out = get(user, announcement_id)
    out["notifications_sent"] = sent
    return out


def schedule(user: CurrentUser, announcement_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    with db().connection() as conn:
        row = _load(conn, user, announcement_id)
        if row["status"] not in ("draft", "scheduled"):
            raise ConflictError("This announcement is already published.", code="already_published")
        zone = institution_zone(conn, row["institution_id"])
        when = datetime_field(body, "publish_at", errors, zone=zone)
        errors.raise_if_any()
        assert when is not None
        if when <= _now() + timedelta(minutes=1):
            raise ValidationError(details={"publish_at": ["Choose a time in the future."]})
        if when > _now() + timedelta(days=180):
            raise ValidationError(details={"publish_at": ["Schedule at most 180 days ahead."]})
        _ready(conn, row, when)
        conn.execute(
            "update public.announcements set status = 'scheduled', publish_at = %s where id = %s",
            (when, announcement_id),
        )
        audit_service.record(
            conn,
            "announcement.scheduled",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=row["institution_id"],
            entity_type="announcement",
            entity_id=announcement_id,
            metadata={"publish_at": when.isoformat()},
        )
    return get(user, announcement_id)


def unschedule(user: CurrentUser, announcement_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _load(conn, user, announcement_id)
        if row["status"] != "scheduled":
            raise ConflictError("This announcement is not scheduled.", code="not_scheduled")
        conn.execute(
            "update public.announcements set status = 'draft', publish_at = null where id = %s",
            (announcement_id,),
        )
    return get(user, announcement_id)


def archive(user: CurrentUser, announcement_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _load(conn, user, announcement_id)
        if row["status"] != "published":
            raise ConflictError(
                "Only a published announcement can be archived.", code="not_published"
            )
        conn.execute(
            "update public.announcements set status = 'archived', archived_at = now(), "
            "archived_by = %s where id = %s",
            (user.profile_id, announcement_id),
        )
        audit_service.record(
            conn,
            "announcement.archived",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=row["institution_id"],
            entity_type="announcement",
            entity_id=announcement_id,
        )
    return get(user, announcement_id)


# ------------------------------------------------------------------ publication


def _recipients(conn: psycopg.Connection, row: dict[str, Any]) -> list[notify.Recipient]:
    targets = [
        (r[0], r[1])
        for r in conn.execute(
            "select distinct target_type, target_id::text from public.announcement_targets "
            "where announcement_id = %s",
            (row["id"],),
        ).fetchall()
    ]
    audiences = _audiences(conn, row["id"])
    institution = row["institution_id"]
    out: list[notify.Recipient] = []
    if "students" in audiences or "parents" in audiences:
        students = audience.resolve_students(conn, institution, targets)
        out += notify.students_and_guardians(
            conn, students, students="students" in audiences, guardians="parents" in audiences
        )
    if "teachers" in audiences:
        out += notify.staff(conn, audience.resolve_teachers(conn, institution, targets))
    # One message per person: a parent of two targeted children is told once.
    seen: set[str] = set()
    unique: list[notify.Recipient] = []
    for r in out:
        who = _who(r)
        if who not in seen:
            seen.add(who)
            unique.append(r)
    return unique


def _who(r: notify.Recipient) -> str:
    return f"p:{r.profile_id}" if r.profile_id else f"g:{r.parent_id}"


def _when(value: datetime | None, zone: Any) -> str:
    if value is None:
        return ""
    return value.astimezone(zone).strftime("%d %b %Y, %I:%M %p").replace(" 0", " ")


def _message(
    row: dict[str, Any], college: str, zone: Any, reminder: bool = False
) -> tuple[str, str]:
    label = KIND_LABELS[row["kind"]]
    excerpt = " ".join(row["body"].split())
    if len(excerpt) > 280:
        excerpt = excerpt[:277].rsplit(" ", 1)[0] + "..."
    if row["kind"] == "event":
        when = _when(row["event_starts_at"], zone)
        venue = f" at {row['event_venue']}" if row["event_venue"] else ""
        if reminder:
            return (
                f"Reminder: {row['title']} on {when}",
                f"{row['title']} starts on {when}{venue}. Details are in EduConnect. - {college}",
            )
        return (f"Event: {row['title']}", f"{row['title']}, {when}{venue}. {excerpt} - {college}")
    if row["kind"] == "exam_schedule":
        return (
            f"Examination timetable: {row['title']}",
            f"The timetable for {row.get('examination_name') or row['title']} is published. "
            f"See the dates and times in EduConnect. - {college}",
        )
    return (f"{label}: {row['title']}", f"{excerpt} - {college}")


def publish_now(conn: psycopg.Connection, announcement_id: str, actor: str | None) -> int:
    """Publish and notify the audience once. Used by 'Publish now' and the scheduler.
    Returns the number of notifications created (0 if it was not publishable)."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SQL + " where a.id = %s for update of a", (announcement_id,))
        row = cur.fetchone()
    now = _now()
    if (
        row is None
        or row["deleted_at"] is not None
        or row["status"] not in ("draft", "scheduled")
        or _expired(row, now)
    ):
        return 0
    conn.execute(
        "update public.announcements set status = 'published', published_at = now(), "
        "published_by = %s where id = %s",
        (actor or row["created_by"], announcement_id),
    )
    institution = row["institution_id"]
    zone = institution_zone(conn, institution)
    college = notify.college_name(conn, institution)
    title, body = _message(row, college, zone)
    sent = notify.send(
        conn,
        institution=institution,
        category="announcement",
        # Academic-category announcements are the "academic update" trigger (ADR-034).
        template_code=(
            "academic_update" if row["category"] == "academic" else "announcement_published"
        ),
        recipients=_recipients(conn, row),
        key=lambda r: f"announcement:{announcement_id}:{_who(r)}",
        message=lambda r: (title, f"Dear {r.name}, {body}"),
        data=lambda r: {"announcement_id": announcement_id, "kind": row["kind"]},
        source_type="announcement",
        source_id=announcement_id,
        created_by=actor,
        priority=row["priority"],
    )
    conn.execute(
        "update public.announcements set notification_count = notification_count + %s "
        "where id = %s",
        (sent, announcement_id),
    )
    return sent


_SCHEDULE_FIELDS = ("event_starts_at", "event_ends_at", "event_venue")
EVENT_FIELDS = (*_SCHEDULE_FIELDS, "event_organizer", "event_registration")


def _schedule_changed(row: dict[str, Any], values: dict[str, Any]) -> bool:
    """A published, live event whose date, time or venue was just changed."""
    return (
        row["status"] == "published"
        and row["kind"] == "event"
        and not _expired(row, _now())
        and any(k in values and values[k] != row[k] for k in _SCHEDULE_FIELDS)
    )


def notify_schedule_change(
    conn: psycopg.Connection, announcement_id: str, actor: str | None
) -> int:
    """Tell the audience that a published event moved (once per edit)."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SQL + " where a.id = %s", (announcement_id,))
        row = cur.fetchone()
    if row is None:  # pragma: no cover - the caller just updated it
        return 0
    institution = row["institution_id"]
    zone = institution_zone(conn, institution)
    college = notify.college_name(conn, institution)
    when = _when(row["event_starts_at"], zone)
    venue = f" at {row['event_venue']}" if row["event_venue"] else ""
    title = f"Changed: {row['title']}"
    body = f"{row['title']} has changed: it is now on {when}{venue}. - {college}"
    return notify.send(
        conn,
        institution=institution,
        category="announcement",
        template_code="schedule_updated",
        recipients=_recipients(conn, row),
        key=lambda r: f"schedule_updated:{announcement_id}:{row['edit_count']}:{_who(r)}",
        message=lambda r: (title, f"Dear {r.name}, {body}"),
        data=lambda r: {"announcement_id": announcement_id, "kind": row["kind"]},
        source_type="announcement",
        source_id=announcement_id,
        created_by=actor,
        priority=row["priority"],
    )


def publish_due(conn: psycopg.Connection, institution: str) -> dict[str, int]:
    """Publish this college's scheduled announcements whose time has come. One that
    expired before its publication time is returned to draft, never sent."""
    rows = conn.execute(
        "select id::text, expires_at from public.announcements where institution_id = %s "
        "and status = 'scheduled' and publish_at <= now() and deleted_at is null "
        "order by publish_at",
        (institution,),
    ).fetchall()
    published = notifications = expired = 0
    now = _now()
    for announcement_id, expires_at in rows:
        if expires_at is not None and expires_at <= now:
            conn.execute(
                "update public.announcements set status = 'draft', publish_at = null where id = %s",
                (announcement_id,),
            )
            expired += 1
            continue
        notifications += publish_now(conn, announcement_id, None)
        published += 1
    return {"published": published, "notifications": notifications, "expired_unsent": expired}


def event_reminders(conn: psycopg.Connection, institution: str) -> int:
    """Remind the audience of important and urgent events starting within the college's
    event_reminder_hours. Once per event and person."""
    hours = load_settings(conn, institution)["event_reminder_hours"]
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SQL
            + """
            where a.institution_id = %s and a.kind = 'event' and a.status = 'published'
              and a.deleted_at is null and a.priority in ('important', 'urgent')
              and (a.expires_at is null or a.expires_at > now())
              and a.event_starts_at > now()
              and a.event_starts_at <= now() + make_interval(hours => %s)
            """,
            (institution, hours),
        )
        rows = cur.fetchall()
    if not rows:
        return 0
    zone = institution_zone(conn, institution)
    college = notify.college_name(conn, institution)
    sent = 0
    for row in rows:
        title, body = _message(row, college, zone, reminder=True)
        sent += notify.send(
            conn,
            institution=institution,
            category="announcement",
            template_code="event_reminder",
            recipients=_recipients(conn, row),
            key=lambda r, a=row["id"]: f"event_reminder:{a}:{_who(r)}",
            message=lambda r, t=title, b=body: (t, f"Dear {r.name}, {b}"),
            data=lambda r, a=row["id"]: {"announcement_id": a, "kind": "event"},
            source_type="announcement",
            source_id=row["id"],
            created_by=None,
            priority=row["priority"],
        )
    return sent


# ------------------------------------------------------------------ attachments


def add_attachment(user: CurrentUser, announcement_id: str) -> dict[str, Any]:
    written: list[str] = []
    try:
        with db().connection() as conn:
            row = _load(conn, user, announcement_id)
            if row["status"] == "archived":
                raise ConflictError("An archived announcement cannot be changed.", code="archived")
            count = conn.execute(
                "select count(*) from public.announcement_attachments "
                "where announcement_id = %s and deleted_at is null",
                (announcement_id,),
            ).fetchone()
            if count and count[0] >= MAX_ATTACHMENTS:
                raise ValidationError(
                    details={"file": [f"An announcement can have at most {MAX_ATTACHMENTS} files."]}
                )
            institution = row["institution_id"]
            max_bytes = load_settings(conn, institution)["upload_max_mb"] * MB
            request.max_content_length = max_bytes + MB
            upload = storage.validate_upload(request.files.get("file"), max_bytes)
            path = storage.object_path(
                institution, "announcements", announcement_id, upload.extension
            )
            storage.save(upload, path)
            written.append(path)
            created = conn.execute(
                """
                insert into public.announcement_attachments
                    (institution_id, announcement_id, storage_bucket, storage_path, original_name,
                     mime_type, size_bytes, checksum_sha256, uploaded_by)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning id::text
                """,
                (
                    institution,
                    announcement_id,
                    storage.storage().bucket,
                    path,
                    upload.original_name,
                    upload.mime_type,
                    upload.size,
                    upload.sha256,
                    user.profile_id,
                ),
            ).fetchone()
            assert created is not None
            if row["status"] == "published":
                conn.execute(
                    "update public.announcements "
                    "set edited_at = now(), edit_count = edit_count + 1 "
                    "where id = %s",
                    (announcement_id,),
                )
            audit_service.record(
                conn,
                "announcement.attachment_added",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="announcement",
                entity_id=announcement_id,
                metadata={"attachment_id": created[0], "size": upload.size},
            )
    except BaseException:
        storage.discard(written)
        raise
    return get(user, announcement_id)


def remove_attachment(
    user: CurrentUser, announcement_id: str, attachment_id: str
) -> dict[str, Any]:
    with db().connection() as conn:
        row = _load(conn, user, announcement_id)
        if row["status"] == "archived":
            raise ConflictError("An archived announcement cannot be changed.", code="archived")
        result = conn.execute(
            "update public.announcement_attachments set deleted_at = now() "
            "where id = %s and announcement_id = %s and deleted_at is null",
            (attachment_id, announcement_id),
        )
        if result.rowcount == 0:
            raise NotFoundError("Attachment not found.")
        if row["status"] == "published":
            conn.execute(
                "update public.announcements "
                "set edited_at = now(), edit_count = edit_count + 1 where id = %s",
                (announcement_id,),
            )
        audit_service.record(
            conn,
            "announcement.attachment_removed",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=row["institution_id"],
            entity_type="announcement",
            entity_id=announcement_id,
            metadata={"attachment_id": attachment_id},
        )
    return get(user, announcement_id)


# ------------------------------------------------------------------ readers: feed and events


def _visible_clause(user: CurrentUser, ctx: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Feed visibility: published, not expired, and addressed to the viewer."""
    base = (
        "a.institution_id = %(i)s and a.status = 'published' and a.deleted_at is null "
        "and (a.expires_at is null or a.expires_at > now())"
    )
    if user.is_admin:
        return base, {}
    clause = (
        base  # noqa: S608 - constant SQL, values are bound parameters
        + " and (exists (select 1 from public.announcement_targets t where t.announcement_id = a.id"
        " and t.audience = any(%(audiences)s) and (t.target_type = 'institution'"
        " or t.target_id = any(%(ids)s::uuid[])))"
    )
    if user.role is Role.TEACHER:
        clause += " or a.created_by = %(me)s"
    return clause + ")", {"audiences": ctx["audiences"], "ids": ctx["ids"], "me": user.profile_id}


def _viewer_institution(conn: psycopg.Connection, user: CurrentUser) -> str:
    if user.is_super_admin:
        return institution_scope(user, conn)
    if user.institution_id is None:  # pragma: no cover - only super admins lack one
        raise NotFoundError("Institution not found.")
    return user.institution_id


def feed(
    user: CurrentUser, *, kind: str | None, unread: bool, page: int, page_size: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = _viewer_institution(conn, user)
        ctx = audience.viewer_context(conn, user)
        clause, params = _visible_clause(user, ctx)
        cur.execute(
            f"""
            select a.id::text as id, a.title, a.body, a.kind, a.category, a.priority,
                   a.published_at, a.expires_at, a.event_starts_at, a.event_ends_at,
                   a.event_venue, a.event_organizer, a.event_registration, a.edited_at,
                   ex.name as examination_name,
                   cp.full_name as created_by_name,
                   exists (select 1 from public.announcement_reads r
                           where r.announcement_id = a.id and r.profile_id = %(me)s) as is_read,
                   (select count(*) from public.announcement_attachments att
                     where att.announcement_id = a.id and att.deleted_at is null)
                       as attachment_count,
                   count(*) over () as _total
            from public.announcements a
            left join public.profiles cp on cp.id = a.created_by
            left join public.examinations ex on ex.id = a.examination_id
            where {clause}
              and (%(kind)s::text is null or a.kind = %(kind)s)
              and (not %(unread)s or not exists (select 1 from public.announcement_reads r
                   where r.announcement_id = a.id and r.profile_id = %(me)s))
            order by (a.priority = 'urgent' and a.published_at > now() - interval '3 days') desc,
                     a.published_at desc
            limit %(limit)s offset %(offset)s
            """,  # noqa: S608 - clause is built from constants
            {
                **params,
                "i": institution,
                "me": user.profile_id,
                "kind": kind,
                "unread": unread,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
        unread_row = conn.execute(
            f"""
            select count(*) from public.announcements a
            where {clause} and not exists (select 1 from public.announcement_reads r
                  where r.announcement_id = a.id and r.profile_id = %(me)s)
            """,  # noqa: S608 - clause is built from constants
            {**params, "i": institution, "me": user.profile_id},
        ).fetchone()
    for row in rows:
        body = " ".join(row.pop("body").split())
        row["excerpt"] = body[:240] + ("..." if len(body) > 240 else "")
        row["kind_label"] = KIND_LABELS[row["kind"]]
    meta: dict[str, Any] = page_meta(page, page_size, rows)
    meta["unread"] = int(unread_row[0]) if unread_row else 0
    return serialise(rows), meta


def _visible(conn: psycopg.Connection, user: CurrentUser, announcement_id: str) -> dict[str, Any]:
    institution = _viewer_institution(conn, user)
    ctx = audience.viewer_context(conn, user)
    clause, params = _visible_clause(user, ctx)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SQL + f" where a.id = %(id)s and {clause}",
            {**params, "i": institution, "id": announcement_id, "me": user.profile_id},
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Announcement not found.")
    return row


def read(user: CurrentUser, announcement_id: str) -> dict[str, Any]:
    """One announcement for its reader. Opening it records the read."""
    with db().connection() as conn:
        row = _visible(conn, user, announcement_id)
        conn.execute(
            "insert into public.announcement_reads (institution_id, announcement_id, profile_id) "
            "values (%s, %s, %s) on conflict (announcement_id, profile_id) do nothing",
            (row["institution_id"], announcement_id, user.profile_id),
        )
        # The matching notification is read too, so the bell agrees with the feed.
        conn.execute(
            """
            update public.notification_recipients r set read_at = now()
            from public.notifications n
            where n.id = r.notification_id and n.source_type = 'announcement'
              and n.source_id = %s and r.profile_id = %s and r.read_at is null
            """,
            (announcement_id, user.profile_id),
        )
        out = {
            k: v
            for k, v in row.items()
            if k
            not in (
                "deleted_at",
                "institution_id",
                "notification_count",
                "status",
                "publish_at",
                "created_by",
                "created_by_role",
                "archived_at",
                "edit_count",
                "created_at",
                "updated_at",
            )
        }
        out["kind_label"] = KIND_LABELS[row["kind"]]
        out["attachments"] = _attachments(conn, announcement_id)
        out["timetable"] = _timetable(conn, row["examination_id"])
        out["can_manage"] = _manageable(user, row)
    return serialise(out)


def events(
    user: CurrentUser, *, include_past: bool, q: str | None = None, category: str | None = None
) -> list[dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = _viewer_institution(conn, user)
        ctx = audience.viewer_context(conn, user)
        clause, params = _visible_clause(user, ctx)
        cur.execute(
            f"""
            select a.id::text as id, a.title, a.priority, a.category, a.event_starts_at,
                   a.event_ends_at, a.event_venue, a.event_organizer, a.event_registration,
                   a.published_at, left(a.body, 300) as summary,
                   (select count(*) from public.announcement_attachments att
                     where att.announcement_id = a.id and att.deleted_at is null)
                       as attachment_count,
                   exists (select 1 from public.announcement_reads r
                           where r.announcement_id = a.id and r.profile_id = %(me)s) as is_read
            from public.announcements a
            where {clause} and a.kind = 'event'
              and (%(past)s or coalesce(a.event_ends_at, a.event_starts_at) >= now())
              and (%(q)s::text is null or a.title ilike %(q)s or a.body ilike %(q)s
                   or a.event_venue ilike %(q)s)
              and (%(category)s::text is null or a.category = %(category)s)
            order by a.event_starts_at {"desc" if include_past else "asc"}
            limit 100
            """,  # noqa: S608 - constant clause
            {
                **params,
                "i": institution,
                "me": user.profile_id,
                "past": include_past,
                "q": like(q.strip()) if q and q.strip() else None,
                "category": category,
            },
        )
        return serialise(cur.fetchall())


def attachment_file(user: CurrentUser, attachment_id: str) -> Response:
    with db().connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "select att.id::text as id, att.announcement_id::text as announcement_id, "
                "att.institution_id::text as institution_id, att.storage_path, att.mime_type, "
                "att.original_name from public.announcement_attachments att "
                "where att.id = %s and att.deleted_at is null",
                (attachment_id,),
            )
            att = cur.fetchone()
        if att is None:
            raise NotFoundError("Attachment not found.")
        allowed = True
        try:
            _visible(conn, user, att["announcement_id"])
        except NotFoundError:
            try:
                _load(conn, user, att["announcement_id"])
            except NotFoundError:
                allowed = False
        conn.execute(
            """
            insert into public.document_access_logs
                (institution_id, announcement_attachment_id, profile_id, actor_role, action,
                 outcome, ip_address)
            values (%s, %s, %s, %s, 'download', %s, %s::inet)
            """,
            (
                att["institution_id"],
                attachment_id,
                user.profile_id,
                user.role.value,
                "allowed" if allowed else "denied",
                request.remote_addr,
            ),
        )
    if not allowed:
        raise NotFoundError("Attachment not found.")
    try:
        data = storage.load(att["storage_path"])
    except FileNotFoundError as exc:
        raise NotFoundError("The file is missing from storage.") from exc
    return file_response(data, att["mime_type"], att["original_name"])
