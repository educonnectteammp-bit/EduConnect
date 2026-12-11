"""Feedback and queries from families (Phase 9, ADR-040).

The college's rule (register §10, 2026-12-11): every query lands in the
administrators' queue. An administrator answers it, or assigns it to a teacher of the
college, who answers it from the teacher dashboard. The sender follows the status and
reads the reply in the portal.

    portal   GET  /portal/queries                own queries only
             POST /portal/queries                {category, subject, message, student_id}
             GET  /portal/queries/<id>
             POST /portal/queries/<id>/close     the sender is satisfied
    staff    GET  /staff/queries                 admins: the college's queue;
                                                 teachers: queries assigned to them
             GET  /staff/queries/options         teachers an admin may assign to
             GET  /staff/queries/<id>
             POST /staff/queries/<id>/assign     {assigned_to | null, priority} (admins)
             POST /staff/queries/<id>/respond    {response, resolve}
             POST /staff/queries/<id>/status     {status} (admins: close or reopen)

A student's query is always about themselves. A parent may name one of their linked
children, or none for a general question; a child who is not linked answers 404,
exactly like the rest of the portal. A teacher never sees the sender's contact
details (A-30), only the name and relationship.

Replies reach the sender as an in-app notification. They are not emailed or sent on
WhatsApp yet (A-101).
"""

from __future__ import annotations

import uuid
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import audit_service, scope
from services.admin_common import db, institution_scope, like, page_meta, serialise
from services.permissions import Role
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.validation import Errors, bool_field, choice_field, string_field

CATEGORIES = {
    "academic": "Academics",
    "attendance": "Attendance",
    "fee": "Fees",
    "exam": "Examinations and results",
    "technical": "Portal or sign-in problem",
    "general": "General question",
    "complaint": "Complaint",
    "suggestion": "Suggestion",
}
STATUSES = ("open", "in_progress", "resolved", "closed")
PRIORITIES = ("low", "normal", "high")

_SELECT = """
    select q.id::text as id, q.institution_id::text as institution_id, q.category, q.subject,
           q.message, q.priority, q.status, q.response, q.responded_at, q.resolved_at,
           q.closed_at, q.created_at, q.updated_at, q.assigned_at,
           q.submitted_by::text as submitted_by, sp.full_name as submitted_by_name,
           sp.role as submitted_by_role,
           q.student_id::text as student_id, s.full_name as student_name,
           s.enrollment_no,
           q.assigned_to::text as assigned_to, ap.full_name as assigned_to_name,
           rp.full_name as responded_by_name,
           (select spr.relationship from public.student_parents spr
              join public.parents pa on pa.id = spr.parent_id
             where pa.profile_id = q.submitted_by and spr.student_id = q.student_id
             limit 1) as relationship
    from public.feedback_queries q
    join public.profiles sp on sp.id = q.submitted_by
    left join public.students s on s.id = q.student_id
    left join public.profiles ap on ap.id = q.assigned_to
    left join public.profiles rp on rp.id = q.responded_by
"""


def _shape(row: dict[str, Any], *, staff: bool) -> dict[str, Any]:
    out = {k: v for k, v in row.items() if k not in ("_total", "institution_id")}
    out["category_label"] = CATEGORIES.get(row["category"], row["category"])
    if not staff:
        # Families see who answered, not the internal assignment.
        out.pop("assigned_to", None)
        out.pop("assigned_to_name", None)
        out.pop("assigned_at", None)
        out.pop("submitted_by", None)
    return serialise(out)


# ------------------------------------------------------------------ portal


def _own(conn: psycopg.Connection, user: CurrentUser, query_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SELECT + " where q.id = %s and q.submitted_by = %s and q.deleted_at is null",
            (query_id, user.profile_id),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Query not found.")
    return row


def my_queries(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SELECT + " where q.submitted_by = %s and q.deleted_at is null"
            " order by (q.status in ('open', 'in_progress')) desc, q.created_at desc limit 200",
            (user.profile_id,),
        )
        rows = cur.fetchall()
    return {
        "queries": [_shape(r, staff=False) for r in rows],
        "categories": [{"value": k, "label": v} for k, v in CATEGORIES.items()],
    }


def my_query(user: CurrentUser, query_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        return _shape(_own(conn, user, query_id), staff=False)


def submit(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    category = choice_field(body, "category", tuple(CATEGORIES), errors)
    subject = string_field(body, "subject", errors, max_length=200)
    if subject is not None and len(subject) < 2:
        errors.add("subject", "Use at least 2 characters.")
    message = string_field(body, "message", errors, max_length=5000, strip=False)
    if message is not None and not message.strip():
        errors.add("message", "This field is required.")
    raw_student = body.get("student_id")
    if raw_student is not None and not isinstance(raw_student, str):
        errors.add("student_id", "Choose a student.")
    errors.raise_if_any()
    with db().connection() as conn:
        if user.role is Role.STUDENT:
            row = conn.execute(
                "select id::text from public.students where profile_id = %s and deleted_at is null",
                (user.profile_id,),
            ).fetchone()
            if row is None:
                raise NotFoundError("No student record is linked to this account.")
            if raw_student and raw_student != row[0]:
                # A student can only write about themselves.
                raise NotFoundError("Student not found.")
            student_id: str | None = row[0]
        else:
            student_id = raw_student or None
            if student_id is not None:
                try:
                    student_id = str(uuid.UUID(student_id))
                except ValueError as exc:
                    raise NotFoundError("Student not found.") from exc
                scope.ensure_student_access(conn, user, student_id)
        institution = user.institution_id
        new = conn.execute(
            """
            insert into public.feedback_queries
                (institution_id, submitted_by, student_id, category, subject, message)
            values (%s, %s, %s, %s, %s, %s)
            returning id::text
            """,
            (institution, user.profile_id, student_id, category, subject, message),
        ).fetchone()
        assert new is not None
        audit_service.record(
            conn,
            "query.submitted",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="feedback_query",
            entity_id=new[0],
            metadata={"category": category, "student_id": student_id},
        )
        return _shape(_own(conn, user, new[0]), staff=False)


def close_own(user: CurrentUser, query_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _own(conn, user, query_id)
        if row["status"] == "closed":
            raise ConflictError("This query is already closed.", code="already_closed")
        conn.execute(
            "update public.feedback_queries set status = 'closed', closed_at = now(),"
            " resolved_at = coalesce(resolved_at, now()) where id = %s",
            (query_id,),
        )
        audit_service.record(
            conn,
            "query.closed_by_sender",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=row["institution_id"],
            entity_type="feedback_query",
            entity_id=query_id,
        )
        return _shape(_own(conn, user, query_id), staff=False)


# ------------------------------------------------------------------ staff


def _staff_load(conn: psycopg.Connection, user: CurrentUser, query_id: str) -> dict[str, Any]:
    institution = institution_scope(user, conn)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SELECT + " where q.id = %s and q.institution_id = %s and q.deleted_at is null",
            (query_id, institution),
        )
        row = cur.fetchone()
    if row is None or (not user.is_admin and row["assigned_to"] != user.profile_id):
        # A teacher sees only queries assigned to them; others look like they do not exist.
        raise NotFoundError("Query not found.")
    return row


def staff_list(
    user: CurrentUser,
    *,
    status: str | None,
    category: str | None,
    assigned: str | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    errors = Errors()
    if status is not None and status not in (*STATUSES, "active"):
        errors.add("status", "Unknown status.")
    if category is not None and category not in CATEGORIES:
        errors.add("category", "Unknown category.")
    if assigned is not None and assigned not in ("me", "unassigned", "assigned"):
        errors.add("assigned", "Use me, unassigned or assigned.")
    errors.raise_if_any()
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        params: dict[str, Any] = {
            "i": institution,
            "me": user.profile_id,
            "status": status,
            "category": category,
            "q": like(q),
            "limit": page_size,
            "offset": (page - 1) * page_size,
        }
        filters = ["q.institution_id = %(i)s", "q.deleted_at is null"]
        if not user.is_admin or assigned == "me":
            filters.append("q.assigned_to = %(me)s")
        elif assigned == "unassigned":
            filters.append("q.assigned_to is null")
        elif assigned == "assigned":
            filters.append("q.assigned_to is not null")
        if status == "active":
            filters.append("q.status in ('open', 'in_progress')")
        elif status is not None:
            filters.append("q.status = %(status)s")
        if category is not None:
            filters.append("q.category = %(category)s")
        if q is not None:
            filters.append(
                "(q.subject ilike %(q)s or sp.full_name ilike %(q)s or s.full_name ilike %(q)s"
                " or s.enrollment_no ilike %(q)s)"
            )
        where = " and ".join(filters)
        cur.execute(
            _SELECT.replace("select q.id", "select count(*) over () as _total, q.id", 1)
            + f" where {where}"
            " order by (q.status in ('open', 'in_progress')) desc,"
            " (q.priority = 'high') desc, q.created_at desc"
            " limit %(limit)s offset %(offset)s",
            params,
        )
        rows = cur.fetchall()
        counts_row = conn.execute(
            """
            select count(*) filter (where status = 'open'),
                   count(*) filter (where status = 'in_progress'),
                   count(*) filter (where status in ('open', 'in_progress')
                                    and assigned_to is null)
            from public.feedback_queries
            where institution_id = %(i)s and deleted_at is null
              and (%(admin)s or assigned_to = %(me)s)
            """,
            {"i": institution, "me": user.profile_id, "admin": user.is_admin},
        ).fetchone()
    meta: dict[str, Any] = page_meta(page, page_size, rows)
    meta["counts"] = {
        "open": int(counts_row[0]) if counts_row else 0,
        "in_progress": int(counts_row[1]) if counts_row else 0,
        "unassigned": int(counts_row[2]) if counts_row else 0,
    }
    return [_shape(r, staff=True) for r in rows], meta


def staff_options(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            """
            select t.profile_id::text as profile_id, p.full_name, t.employee_no
            from public.teachers t
            join public.profiles p on p.id = t.profile_id and p.status <> 'disabled'
            where t.institution_id = %s and t.status = 'active' and t.deleted_at is null
            order by p.full_name
            """,
            (institution,),
        )
        teachers = cur.fetchall()
    return serialise(
        {
            "teachers": teachers,
            "categories": [{"value": k, "label": v} for k, v in CATEGORIES.items()],
            "statuses": list(STATUSES),
            "priorities": list(PRIORITIES),
        }
    )


def staff_get(user: CurrentUser, query_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _staff_load(conn, user, query_id)
        out = _shape(row, staff=True)
        out["can_assign"] = user.is_admin
        out["can_respond"] = row["status"] != "closed" and (
            user.is_admin or row["assigned_to"] == user.profile_id
        )
        if user.is_admin and row["student_id"]:
            # The office sees the student's guardians to call back; teachers do not (A-30).
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    select pa.full_name, spr.relationship, pa.phone, pa.email
                    from public.student_parents spr
                    join public.parents pa on pa.id = spr.parent_id and pa.deleted_at is null
                    where spr.student_id = %s order by spr.is_primary desc, pa.full_name
                    """,
                    (row["student_id"],),
                )
                out["guardians"] = cur.fetchall()
        return serialise(out)


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    row: dict[str, Any],
    action: str,
    metadata: dict[str, Any] | None = None,
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=row["institution_id"],
        entity_type="feedback_query",
        entity_id=row["id"],
        metadata=metadata,
    )


def assign(user: CurrentUser, query_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    target = body.get("assigned_to")
    if target is not None and not isinstance(target, str):
        errors.add("assigned_to", "Choose a teacher.")
    priority = None
    if "priority" in body:
        priority = choice_field(body, "priority", PRIORITIES, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        row = _staff_load(conn, user, query_id)
        if row["status"] == "closed":
            raise ConflictError("Reopen the query before assigning it.", code="closed")
        if target:
            ok = conn.execute(
                """
                select exists (select 1 from public.teachers t
                               join public.profiles p
                                 on p.id = t.profile_id and p.status <> 'disabled'
                               where t.profile_id::text = %s and t.institution_id = %s
                                 and t.status = 'active' and t.deleted_at is null)
                """,
                (target, row["institution_id"]),
            ).fetchone()
            if not (ok and ok[0]):
                raise ValidationError(details={"assigned_to": ["Choose an active teacher."]})
        conn.execute(
            """
            update public.feedback_queries
            set assigned_to = %(t)s::uuid, assigned_by = case when %(t)s::uuid is null then null
                                                              else %(me)s::uuid end,
                assigned_at = case when %(t)s::uuid is null then null else now() end,
                priority = coalesce(%(p)s, priority),
                status = case when status = 'open' and %(t)s::uuid is not null
                              then 'in_progress' else status end
            where id = %(id)s
            """,
            {"t": target or None, "me": user.profile_id, "p": priority, "id": query_id},
        )
        _audit(
            conn, user, row, "query.assigned", {"assigned_to": target or None, "priority": priority}
        )
    return staff_get(user, query_id)


def _notify_sender(conn: psycopg.Connection, row: dict[str, Any], count: int) -> None:
    """In-app notice to the sender. It is stored already planned, so the delivery worker
    never emails or WhatsApps it (A-101)."""
    title = f"Reply to your query: {row['subject']}"[:300]
    body = "The college has replied to your query. Open Queries in EduConnect to read it."
    new = conn.execute(
        """
        insert into public.notifications
            (institution_id, template_code, category, priority, title, body, data, source_type,
             source_id, dedupe_key, status, planned_at, trigger_code)
        values (%s, 'query_reply', 'general', 'normal', %s, %s, %s, 'feedback_query', %s, %s,
                'sent', now(), null)
        on conflict (dedupe_key) do nothing
        returning id
        """,
        (
            row["institution_id"],
            title,
            body,
            Jsonb({"query_id": row["id"], "link": f"/queries/{row['id']}"}),
            row["id"],
            f"query_reply:{row['id']}:{count}",
        ),
    ).fetchone()
    if new is None:
        return
    conn.execute(
        """
        insert into public.notification_recipients
            (institution_id, notification_id, profile_id, student_id)
        values (%s, %s, %s, %s)
        """,
        (row["institution_id"], new[0], row["submitted_by"], row["student_id"]),
    )


def respond(user: CurrentUser, query_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    response = string_field(body, "response", errors, max_length=5000, strip=False)
    if response is not None and not response.strip():
        errors.add("response", "This field is required.")
    resolve = bool_field(body, "resolve", errors, default=True)
    errors.raise_if_any()
    with db().connection() as conn:
        row = _staff_load(conn, user, query_id)
        if row["status"] == "closed":
            raise ConflictError("Reopen the query before replying.", code="closed")
        status = "resolved" if resolve else "in_progress"
        conn.execute(
            """
            update public.feedback_queries
            set response = %s, responded_by = %s, responded_at = now(), status = %s,
                resolved_at = case when %s = 'resolved' then now() else null end
            where id = %s
            """,
            (response, user.profile_id, status, status, query_id),
        )
        replies = conn.execute(
            "select count(*) from public.audit_logs where entity_type = 'feedback_query'"
            " and entity_id = %s and action = 'query.responded'",
            (query_id,),
        ).fetchone()
        _audit(conn, user, row, "query.responded", {"status": status})
        _notify_sender(conn, row, int(replies[0]) + 1 if replies else 1)
    return staff_get(user, query_id)


def set_status(user: CurrentUser, query_id: str, body: dict[str, Any]) -> dict[str, Any]:
    if not user.is_admin:
        raise NotFoundError("Query not found.")
    errors = Errors()
    status = choice_field(body, "status", ("open", "in_progress", "closed"), errors)
    errors.raise_if_any()
    with db().connection() as conn:
        row = _staff_load(conn, user, query_id)
        conn.execute(
            """
            update public.feedback_queries
            set status = %(s)s,
                closed_at = case when %(s)s = 'closed' then now() else null end,
                resolved_at = case when %(s)s = 'closed' then coalesce(resolved_at, now())
                                   else null end
            where id = %(id)s
            """,
            {"s": status, "id": query_id},
        )
        _audit(conn, user, row, "query.status_changed", {"from": row["status"], "to": status})
    return staff_get(user, query_id)
