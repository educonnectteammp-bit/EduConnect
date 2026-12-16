"""Audit log viewer, global admin search, roles/permission grants and the signed-in
user's notification inbox (header bell)."""

from __future__ import annotations

from typing import Any

from flask import Response, request
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import (
    db,
    institution_scope,
    like,
    page_meta,
    serialise,
)
from services.permissions import (
    GRANTABLE_PERMISSIONS,
    PERMISSION_DESCRIPTIONS,
    ROLE_PERMISSIONS,
    Permission,
    Role,
)
from utils.errors import ConflictError, NotFoundError
from utils.exports import download
from utils.validation import Errors

OUTCOMES = ("success", "denied", "failure")
ROLE_LABELS = {
    Role.SUPER_ADMIN: "Super administrator",
    Role.COLLEGE_ADMIN: "College administrator",
    Role.TEACHER: "Teacher",
    Role.STUDENT: "Student",
    Role.PARENT: "Parent",
}


# ------------------------------------------------------------------ audit log


def list_audit_logs(
    user: CurrentUser,
    *,
    action: str | None,
    outcome: str | None,
    entity_type: str | None,
    actor_id: str | None,
    date_from: str | None,
    date_to: str | None,
    query: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """College admins see their institution's log. A super admin sees one institution
    when one is chosen, otherwise everything (including platform-level events)."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution: str | None
        if user.is_super_admin and not request.headers.get("X-Institution-ID"):
            institution = None
        else:
            institution = institution_scope(user, conn)
        cur.execute(
            """
            select a.id::text as id, a.occurred_at, a.action, a.outcome, a.entity_type,
                   a.entity_id::text as entity_id, a.actor_role, a.ip_address::text as ip_address,
                   a.user_agent, a.metadata, a.request_id,
                   a.actor_profile_id::text as actor_id, p.full_name as actor_name,
                   p.email as actor_email, count(*) over () as _total
            from public.audit_logs a
            left join public.profiles p on p.id = a.actor_profile_id
            where (%(institution)s::uuid is null or a.institution_id = %(institution)s::uuid)
              and (%(action)s::text is null or a.action like %(action)s)
              and (%(outcome)s::text is null or a.outcome = %(outcome)s)
              and (%(entity)s::text is null or a.entity_type = %(entity)s)
              and (%(actor)s::uuid is null or a.actor_profile_id = %(actor)s::uuid)
              and (%(from)s::date is null or a.occurred_at >= %(from)s::date)
              and (%(to)s::date is null or a.occurred_at < %(to)s::date + 1)
              and (%(q)s::text is null or a.action ilike %(q)s or p.full_name ilike %(q)s
                   or p.email ilike %(q)s)
            order by a.occurred_at desc, a.id
            limit %(limit)s offset %(offset)s
            """,
            {
                "institution": institution,
                "action": f"{action}%" if action else None,
                "outcome": outcome,
                "entity": entity_type,
                "actor": actor_id,
                "from": date_from,
                "to": date_to,
                "q": like(query),
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    return [serialise(r) for r in rows], page_meta(page, page_size, rows)


def export_audit_logs(
    user: CurrentUser,
    rows: list[dict[str, Any]],
    meta: dict[str, Any],
    fmt: str,
    args: dict[str, Any],
) -> Response:
    """CSV or PDF of the audit entries matching the screen's filters (Phase 10). The
    export itself is audited."""
    filters = {
        k: v
        for k, v in args.items()
        if k in ("action", "outcome", "entity_type", "actor_id", "from", "to", "q") and v
    }
    with db().connection() as conn:
        institution = (
            None
            if user.is_super_admin and not request.headers.get("X-Institution-ID")
            else institution_scope(user, conn)
        )
        audit_service.record(
            conn,
            "audit.exported",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="audit_log",
            metadata={"format": fmt, "filters": filters, "rows": len(rows)},
        )
    total = int(meta.get("total") or len(rows))
    table = {
        "title": "Audit log",
        "subtitle": [
            "Filters: "
            + ("; ".join(f"{k} {v}" for k, v in filters.items()) if filters else "none"),
            f"Entries: {total}" + (f" (first {len(rows)} included)" if total > len(rows) else ""),
        ],
        "columns": ["When (UTC)", "Action", "Outcome", "Actor", "Role", "Record", "IP address"],
        "rows": [
            [
                r["occurred_at"].strftime("%Y-%m-%d %H:%M:%S")
                if hasattr(r["occurred_at"], "strftime")
                else str(r["occurred_at"]),
                r["action"],
                r["outcome"],
                r.get("actor_name") or r.get("actor_email") or "",
                r.get("actor_role") or "",
                f"{r['entity_type']} {r['entity_id'] or ''}".strip() if r["entity_type"] else "",
                r.get("ip_address") or "",
            ]
            for r in rows
        ],
    }
    return download(table, fmt, "audit-log", f"EduConnect - generated by {user.full_name}")


def audit_facets(user: CurrentUser) -> dict[str, list[str]]:
    """Distinct actions and entity types (filter dropdowns)."""
    with db().connection() as conn:
        institution = (
            None
            if user.is_super_admin and not request.headers.get("X-Institution-ID")
            else institution_scope(user, conn)
        )
        actions = conn.execute(
            "select distinct action from public.audit_logs "
            "where %(i)s::uuid is null or institution_id = %(i)s::uuid order by action",
            {"i": institution},
        ).fetchall()
        entities = conn.execute(
            "select distinct entity_type from public.audit_logs where entity_type is not null "
            "and (%(i)s::uuid is null or institution_id = %(i)s::uuid) order by entity_type",
            {"i": institution},
        ).fetchall()
    return {"actions": [a[0] for a in actions], "entity_types": [e[0] for e in entities]}


# --------------------------------------------------------------------- search


def search(user: CurrentUser, query: str) -> dict[str, list[dict[str, Any]]]:
    pattern = like(query)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        p = {"i": institution, "q": pattern}
        cur.execute(
            """
            select s.id::text as id, s.full_name as title,
                   s.enrollment_no || ' · ' || c.code as subtitle, s.status
            from public.students s join public.courses c on c.id = s.course_id
            where s.institution_id = %(i)s and s.deleted_at is null
              and (s.full_name ilike %(q)s or s.enrollment_no ilike %(q)s or s.email ilike %(q)s)
            order by lower(s.full_name) limit 5
            """,
            p,
        )
        students = cur.fetchall()
        cur.execute(
            """
            select t.id::text as id, pr.full_name as title,
                   t.employee_no || ' · ' || pr.email as subtitle, pr.status
            from public.teachers t join public.profiles pr on pr.id = t.profile_id
            where t.institution_id = %(i)s and t.deleted_at is null
              and (pr.full_name ilike %(q)s or pr.email ilike %(q)s or t.employee_no ilike %(q)s)
            order by lower(pr.full_name) limit 5
            """,
            p,
        )
        teachers = cur.fetchall()
        cur.execute(
            """
            select pa.id::text as id, pa.full_name as title, pa.phone as subtitle,
                   null as status
            from public.parents pa
            where pa.institution_id = %(i)s and pa.deleted_at is null
              and (pa.full_name ilike %(q)s or pa.phone ilike %(q)s or pa.email ilike %(q)s)
            order by lower(pa.full_name) limit 5
            """,
            p,
        )
        parents = cur.fetchall()
    return {"students": students, "teachers": teachers, "parents": parents}


# ----------------------------------------------------------- roles and grants


def roles() -> dict[str, Any]:
    return {
        "roles": [
            {
                "role": role.value,
                "label": ROLE_LABELS[role],
                "permissions": sorted(p.value for p in ROLE_PERMISSIONS[role]),
                "grantable": sorted(p.value for p in GRANTABLE_PERMISSIONS[role]),
            }
            for role in Role
        ],
        "permissions": [
            {"permission": p.value, "description": PERMISSION_DESCRIPTIONS[p]} for p in Permission
        ],
    }


def _grant_target(conn: Any, user: CurrentUser, profile_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, role, full_name, institution_id::text as institution_id
            from public.profiles where id = %s and deleted_at is null
            """,
            (profile_id,),
        )
        row = cur.fetchone()
    if row is None or (not user.is_super_admin and row["institution_id"] != user.institution_id):
        raise NotFoundError("User not found.")
    return row


def get_grants(user: CurrentUser, profile_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        target = _grant_target(conn, user, profile_id)
        rows = conn.execute(
            "select permission from public.profile_permissions where profile_id = %s "
            "order by permission",
            (profile_id,),
        ).fetchall()
    role = Role(target["role"])
    return {
        "profile_id": profile_id,
        "role": role.value,
        "granted": [r[0] for r in rows],
        "grantable": sorted(p.value for p in GRANTABLE_PERMISSIONS[role]),
    }


def set_grants(user: CurrentUser, profile_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    wanted = body.get("permissions")
    if not isinstance(wanted, list) or not all(isinstance(p, str) for p in wanted):
        errors.add("permissions", "Send a list of permission names.")
        errors.raise_if_any()
    assert isinstance(wanted, list)
    with db().connection() as conn:
        target = _grant_target(conn, user, profile_id)
        if target["id"] == user.profile_id:
            raise ConflictError(
                "You cannot change your own permissions.", code="cannot_change_self"
            )
        role = Role(target["role"])
        allowed = {p.value for p in GRANTABLE_PERMISSIONS[role]}
        invalid = sorted(set(wanted) - allowed)
        if invalid:
            errors.add(
                "permissions",
                f"Not allowed for this role: {', '.join(invalid)}."
                if allowed
                else "This role cannot receive extra permissions.",
            )
            errors.raise_if_any()
        current = {
            r[0]
            for r in conn.execute(
                "select permission from public.profile_permissions where profile_id = %s",
                (profile_id,),
            ).fetchall()
        }
        added = sorted(set(wanted) - current)
        removed = sorted(current - set(wanted))
        for permission in added:
            conn.execute(
                """
                insert into public.profile_permissions
                    (institution_id, profile_id, permission, granted_by)
                values (%s, %s, %s, %s)
                """,
                (target["institution_id"], profile_id, permission, user.profile_id),
            )
        if removed:
            conn.execute(
                "delete from public.profile_permissions where profile_id = %s "
                "and permission = any(%s)",
                (profile_id, removed),
            )
        if added or removed:
            audit_service.record(
                conn,
                "user.permissions_changed",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=target["institution_id"],
                entity_type="profile",
                entity_id=profile_id,
                metadata={"added": added, "removed": removed},
            )
    return get_grants(user, profile_id)


# --------------------------------------------------------- my notifications


# The spec's inbox categories (S-40, A-202), worked out from what each message already
# records, so email preferences (stored categories) are unchanged.
INBOX_CATEGORIES = (
    "general",
    "academic",
    "attendance",
    "fees",
    "exam",
    "events",
    "account",
    "important",
)
_INBOX_CATEGORY_SQL = """
    case
        when n.category = 'attendance' then 'attendance'
        when n.category = 'fee' then 'fees'
        when n.category = 'exam' then 'exam'
        when n.category = 'form' then 'academic'
        when n.category = 'account' then 'account'
        when n.category = 'announcement' and n.data ->> 'kind' = 'event' then 'events'
        when n.category = 'announcement' and n.template_code = 'academic_update' then 'academic'
        when n.category = 'announcement' and n.data ->> 'kind' = 'exam_schedule' then 'exam'
        else 'general'
    end
"""


def my_notifications(
    user: CurrentUser,
    *,
    unread_only: bool,
    page: int,
    page_size: int,
    q: str | None = None,
    category: str | None = None,
    archived: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The caller's inbox (S-39..S-42): newest first, with search, the spec's categories,
    archive, the sender and attachments of the notice a message came from."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""
            select r.id::text as id, n.title, n.body, n.category, n.priority, n.created_at,
                   r.read_at, r.archived_at, r.student_id::text as student_id,
                   s.full_name as student_name,
                   n.link_path as link,  -- set for every notice (migration 0032, S-62)
                   {_INBOX_CATEGORY_SQL} as inbox_category,
                   coalesce(sp.full_name, i.name) as sender,
                   (sp.id is null) as automatic,
                   case when n.source_type = 'announcement' then
                       (select count(*) from public.announcement_attachments att
                         where att.announcement_id = n.source_id and att.deleted_at is null)
                   else 0 end as attachment_count,
                   count(*) over () as _total
            from public.notification_recipients r
            join public.notifications n on n.id = r.notification_id
            join public.institutions i on i.id = n.institution_id
            left join public.profiles sp on sp.id = n.created_by
            left join public.students s on s.id = r.student_id
            where r.profile_id = %(me)s and n.status <> 'cancelled'
              and (not %(unread)s or r.read_at is null)
              and (r.archived_at is not null) = %(archived)s
              and (%(q)s::text is null or n.title ilike %(q)s or n.body ilike %(q)s)
              and (%(category)s::text is null
                   or (%(category)s = 'important' and n.priority in ('important', 'urgent'))
                   or {_INBOX_CATEGORY_SQL} = %(category)s)
            order by n.created_at desc, r.id
            limit %(limit)s offset %(offset)s
            """,  # noqa: S608 - constant SQL pieces only
            {
                "me": user.profile_id,
                "unread": unread_only,
                "archived": archived,
                "q": like(q.strip()) if q and q.strip() else None,
                "category": category,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
        unread = conn.execute(
            """
            select count(*) from public.notification_recipients r
            join public.notifications n on n.id = r.notification_id
            where r.profile_id = %s and r.read_at is null and r.archived_at is null
              and n.status <> 'cancelled'
            """,
            (user.profile_id,),
        ).fetchone()
    meta: dict[str, Any] = page_meta(page, page_size, rows)
    meta["unread"] = int(unread[0]) if unread else 0
    return [serialise(r) for r in rows], meta


def archive_notification(user: CurrentUser, recipient_id: str, *, archived: bool) -> None:
    """File one of the caller's messages away, or bring it back (S-41). Archiving also
    marks it read, so it no longer counts as unread."""
    with db().connection() as conn:
        result = conn.execute(
            """
            update public.notification_recipients
            set archived_at = case when %(archived)s then coalesce(archived_at, now()) end,
                read_at = case when %(archived)s then coalesce(read_at, now()) else read_at end
            where id = %(id)s and profile_id = %(me)s
            """,
            {"archived": archived, "id": recipient_id, "me": user.profile_id},
        )
        if result.rowcount == 0:
            raise NotFoundError("Notification not found.")


def mark_read(user: CurrentUser, recipient_id: str | None) -> int:
    """Mark one (or, with None, every) notification of the caller as read."""
    with db().connection() as conn:
        result = conn.execute(
            """
            update public.notification_recipients set read_at = now()
            where profile_id = %s and read_at is null and (%s::uuid is null or id = %s::uuid)
            """,
            (user.profile_id, recipient_id, recipient_id),
        )
        if recipient_id is not None and result.rowcount == 0:
            exists = conn.execute(
                "select 1 from public.notification_recipients where id = %s and profile_id = %s",
                (recipient_id, user.profile_id),
            ).fetchone()
            if exists is None:
                raise NotFoundError("Notification not found.")
        return result.rowcount
