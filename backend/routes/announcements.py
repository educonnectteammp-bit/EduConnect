"""Announcements, notices, examination schedules and events (Phase 7).

Authors (announcements.manage: administrators, and teachers granted it for their own
divisions):
GET    /announcements                       ?status=(draft|scheduled|published|expired|
                                              archived)&kind=&q=&page=
POST   /announcements                       create a draft
GET    /announcements/options               targets, kinds, audiences, examinations
GET    /announcements/<id>                  targets, attachments, timetable, readership
PATCH  /announcements/<id>                  audience locked after publication
DELETE /announcements/<id>                  drafts and scheduled only
POST   /announcements/<id>/publish          publish now and notify
POST   /announcements/<id>/schedule         {publish_at}
POST   /announcements/<id>/unschedule
POST   /announcements/<id>/archive
POST   /announcements/<id>/attachments      multipart: file (PDF, JPG, PNG)
DELETE /announcements/<id>/attachments/<attachment>

Readers (everyone signed in; only what is addressed to them, published and unexpired):
GET    /announcements/feed                  ?kind=&unread=true&page=   (meta.unread)
GET    /announcements/feed/<id>             records the read
GET    /announcements/events                ?past=true&q=&category=
GET    /announcements/attachments/<id>/file

Administrators:
POST   /admin/reminders/run                 run the reminder job for the college now
GET    /admin/reminders/runs                recent runs with their counts
"""

from __future__ import annotations

from typing import Any

from flask import Blueprint, request
from psycopg.rows import dict_row

from middleware.auth import current_user, require_auth
from services import announcement_service, communication_jobs
from services.admin_common import db, institution_scope, serialise
from services.permissions import ADMIN_ROLES, STAFF_ROLES, Permission
from utils.errors import ValidationError
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

bp = Blueprint("announcements", __name__, url_prefix="/announcements")
admin_bp = Blueprint("admin_reminders", __name__, url_prefix="/admin/reminders")

MANAGE = Permission.ANNOUNCEMENTS_MANAGE
READ = Permission.ANNOUNCEMENTS_READ
STATUSES = ("draft", "scheduled", "published", "expired", "archived")


def _kind() -> str | None:
    kind = request.args.get("kind") or None
    if kind is not None and kind not in announcement_service.KINDS:
        raise ValidationError(
            details={"kind": [f"Use one of: {', '.join(announcement_service.KINDS)}."]}
        )
    return kind


# ------------------------------------------------------------------ readers


@bp.get("/feed")
@require_auth(READ)
def feed():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = announcement_service.feed(
        current_user(),
        kind=_kind(),
        unread=(request.args.get("unread") or "").lower() in ("true", "1"),
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.get("/feed/<announcement_id>")
@require_auth(READ)
def read(announcement_id: str):  # type: ignore[no-untyped-def]
    return success_response(announcement_service.read(current_user(), uuid_param(announcement_id)))


@bp.get("/events")
@require_auth(READ)
def events():  # type: ignore[no-untyped-def]
    past = (request.args.get("past") or "").lower() in ("true", "1")
    category = request.args.get("category") or None
    if category is not None and category not in announcement_service.CATEGORIES:
        category = None
    return success_response(
        announcement_service.events(
            current_user(),
            include_past=past,
            q=(request.args.get("q") or "")[:100] or None,
            category=category,
        )
    )


@bp.get("/attachments/<attachment_id>/file")
@require_auth(READ)
def attachment_file(attachment_id: str):  # type: ignore[no-untyped-def]
    return announcement_service.attachment_file(current_user(), uuid_param(attachment_id))


# ------------------------------------------------------------------ authors


@bp.get("")
@require_auth(MANAGE, roles=STAFF_ROLES)
def list_announcements():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    status = request.args.get("status") or None
    if status is not None and status not in STATUSES:
        raise ValidationError(details={"status": [f"Use one of: {', '.join(STATUSES)}."]})
    rows, meta = announcement_service.list_announcements(
        current_user(),
        status=status,
        kind=_kind(),
        q=(request.args.get("q") or "").strip()[:100] or None,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.post("")
@require_auth(MANAGE, roles=STAFF_ROLES)
def create():  # type: ignore[no-untyped-def]
    return success_response(announcement_service.create(current_user(), json_body()), status=201)


@bp.get("/options")
@require_auth(MANAGE, roles=STAFF_ROLES)
def options():  # type: ignore[no-untyped-def]
    return success_response(announcement_service.options(current_user()))


@bp.get("/<announcement_id>")
@require_auth(MANAGE, roles=STAFF_ROLES)
def get(announcement_id: str):  # type: ignore[no-untyped-def]
    return success_response(announcement_service.get(current_user(), uuid_param(announcement_id)))


@bp.patch("/<announcement_id>")
@require_auth(MANAGE, roles=STAFF_ROLES)
def update(announcement_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        announcement_service.update(current_user(), uuid_param(announcement_id), json_body())
    )


@bp.delete("/<announcement_id>")
@require_auth(MANAGE, roles=STAFF_ROLES)
def delete(announcement_id: str):  # type: ignore[no-untyped-def]
    announcement_service.delete(current_user(), uuid_param(announcement_id))
    return success_response({"deleted": True})


@bp.post("/<announcement_id>/publish")
@require_auth(MANAGE, roles=STAFF_ROLES)
def publish(announcement_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        announcement_service.publish(current_user(), uuid_param(announcement_id))
    )


@bp.post("/<announcement_id>/schedule")
@require_auth(MANAGE, roles=STAFF_ROLES)
def schedule(announcement_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        announcement_service.schedule(current_user(), uuid_param(announcement_id), json_body())
    )


@bp.post("/<announcement_id>/unschedule")
@require_auth(MANAGE, roles=STAFF_ROLES)
def unschedule(announcement_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        announcement_service.unschedule(current_user(), uuid_param(announcement_id))
    )


@bp.post("/<announcement_id>/archive")
@require_auth(MANAGE, roles=STAFF_ROLES)
def archive(announcement_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        announcement_service.archive(current_user(), uuid_param(announcement_id))
    )


@bp.post("/<announcement_id>/attachments")
@require_auth(MANAGE, roles=STAFF_ROLES)
def add_attachment(announcement_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        announcement_service.add_attachment(current_user(), uuid_param(announcement_id)),
        status=201,
    )


@bp.delete("/<announcement_id>/attachments/<attachment_id>")
@require_auth(MANAGE, roles=STAFF_ROLES)
def remove_attachment(announcement_id: str, attachment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        announcement_service.remove_attachment(
            current_user(), uuid_param(announcement_id), uuid_param(attachment_id)
        )
    )


# ------------------------------------------------------------------ reminder job


@admin_bp.post("/run")
@require_auth(Permission.NOTIFICATIONS_MANAGE, roles=ADMIN_ROLES)
def run_now():  # type: ignore[no-untyped-def]
    user = current_user()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        result = communication_jobs.run_institution(
            conn, institution, trigger="manual", actor=user.profile_id
        )
    return success_response(result)


@admin_bp.get("/runs")
@require_auth(Permission.NOTIFICATIONS_MANAGE, roles=ADMIN_ROLES)
def runs():  # type: ignore[no-untyped-def]
    user = current_user()
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            """
            select r.id::text as id, r.trigger_kind, r.counts, r.started_at, r.finished_at,
                   p.full_name as triggered_by_name
            from public.reminder_runs r
            left join public.profiles p on p.id = r.triggered_by
            where r.institution_id = %s order by r.started_at desc limit 30
            """,
            (institution,),
        )
        rows: list[dict[str, Any]] = cur.fetchall()
    return success_response(serialise(rows))
