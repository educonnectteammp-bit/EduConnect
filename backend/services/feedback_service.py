"""Feedback and queries from families (Phase 9, ADR-040; history in Phase 10, ADR-045).

The college's rule (register §10, 2026-12-11): every query lands in the
administrators' queue. An administrator answers it, or assigns it to a teacher or
another administrator of the college (Phase 10), who answers it. The sender follows
the status and reads every reply in the portal.

Every step is kept in ``feedback_query_events`` (append-only): the submission, each
reply, internal staff notes, assignments and status changes. Families see the
submission, replies and status changes; internal notes and who handles the query
are for staff only (register §11).

    portal   GET  /portal/queries                own queries only
             POST /portal/queries                {category, subject, message, student_id}
             GET  /portal/queries/<id>
             POST /portal/queries/<id>/close     the sender is satisfied
             POST /portal/queries/<id>/messages  {message} follow-up (not when closed)
             POST /portal/queries/<id>/attachments   multipart: file (PDF, JPG, PNG)
             GET  /portal/queries/attachments/<id>/file
             GET  /staff/queries/attachments/<id>/file
    staff    GET  /staff/queries                 admins: the college's queue;
                                                 teachers: queries assigned to them
             GET  /staff/queries/options         teachers and admins an admin may assign to
             GET  /staff/queries/<id>
             POST /staff/queries/<id>/assign     {assigned_to | null, priority} (admins)
             POST /staff/queries/<id>/respond    {response, resolve}
             POST /staff/queries/<id>/notes      {note} internal, staff only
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
from flask import Response, request
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import audit_service, scope, storage
from services.admin_common import db, institution_scope, like, page_meta, serialise
from services.permissions import Role
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.validation import Errors, bool_field, choice_field, string_field

CATEGORIES = {
    "academic": "Academics",
    "attendance": "Attendance",
    "fee": "Fees",
    "exam": "Examinations and results",
    "admission": "Admission",
    "documents": "Documents and certificates",
    "technical": "Portal or sign-in problem",
    "general": "General question",
    "complaint": "Complaint",
    "suggestion": "Suggestion",
}
STATUSES = ("open", "in_progress", "resolved", "closed")
PRIORITIES = ("low", "normal", "high")
# What a family sees of the history: never internal notes or assignments.
FAMILY_EVENTS = ("submitted", "reply", "follow_up", "status", "closed", "reopened")
# The spec's words for the sender (S-54, A-204).
STATUS_WORDS = {
    "open": "Submitted",
    "in_progress": "In progress",
    "resolved": "Answered",
    "closed": "Closed",
}
MAX_ATTACHMENTS = 3
MB = 1024 * 1024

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
    out["status_label"] = STATUS_WORDS.get(row["status"], row["status"])
    if not staff:
        # Families see who answered, not the internal assignment.
        out.pop("assigned_to", None)
        out.pop("assigned_to_name", None)
        out.pop("assigned_at", None)
        out.pop("submitted_by", None)
    return serialise(out)


def _event(
    conn: psycopg.Connection,
    user: CurrentUser,
    row: dict[str, Any],
    kind: str,
    *,
    body: str | None = None,
    from_status: str | None = None,
    to_status: str | None = None,
    assigned_to: str | None = None,
) -> None:
    """Append one step to the query's history (never updated or deleted)."""
    conn.execute(
        """
        insert into public.feedback_query_events
            (institution_id, query_id, kind, actor_profile_id, actor_role, body, from_status,
             to_status, assigned_to)
        values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            row["institution_id"],
            row["id"],
            kind,
            user.profile_id,
            user.role.value,
            body,
            from_status,
            to_status if to_status != from_status else None,
            assigned_to,
        ),
    )


def _history(conn: psycopg.Connection, query_id: str, *, staff: bool) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select e.id::text as id, e.kind, e.body, e.from_status, e.to_status, e.created_at,
                   e.actor_role, ap.full_name as actor_name,
                   e.assigned_to::text as assigned_to, tp.full_name as assigned_to_name
            from public.feedback_query_events e
            left join public.profiles ap on ap.id = e.actor_profile_id
            left join public.profiles tp on tp.id = e.assigned_to
            where e.query_id = %s and (%s or e.kind = any(%s))
            order by e.created_at, e.id
            """,
            (query_id, staff, list(FAMILY_EVENTS)),
        )
        rows = cur.fetchall()
    if not staff:
        for r in rows:
            # Families see who replied, not who in the office changed a status.
            if r["kind"] not in ("submitted", "reply", "follow_up"):
                r["actor_name"] = None
            r.pop("assigned_to", None)
            r.pop("assigned_to_name", None)
            r.pop("actor_role", None)
    return serialise(rows)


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


def _attachments(conn: psycopg.Connection, query_id: str) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, original_name, mime_type, size_bytes, created_at "
            "from public.feedback_query_attachments where query_id = %s order by created_at",
            (query_id,),
        )
        return serialise(cur.fetchall())


def _family_view(conn: psycopg.Connection, user: CurrentUser, query_id: str) -> dict[str, Any]:
    row = _own(conn, user, query_id)
    out = _shape(row, staff=False)
    out["history"] = _history(conn, query_id, staff=False)
    out["attachments"] = _attachments(conn, query_id)
    out["can_follow_up"] = row["status"] != "closed"
    out["can_attach"] = row["status"] != "closed" and len(out["attachments"]) < MAX_ATTACHMENTS
    return out


def my_query(user: CurrentUser, query_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        return _family_view(conn, user, query_id)


def follow_up(user: CurrentUser, query_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """The sender writes again (S-54). An answered question goes back to the office's
    queue as open; a closed one cannot take more messages (ask a new question)."""
    errors = Errors()
    message = string_field(body, "message", errors, max_length=5000, strip=False)
    if message is not None and not message.strip():
        errors.add("message", "This field is required.")
    errors.raise_if_any()
    with db().connection() as conn:
        row = _own(conn, user, query_id)
        if row["status"] == "closed":
            raise ConflictError(
                "This question is closed. Ask a new question instead.", code="closed"
            )
        reopen = row["status"] == "resolved"
        if reopen:
            conn.execute(
                "update public.feedback_queries set status = 'open', resolved_at = null "
                "where id = %s",
                (query_id,),
            )
        _event(
            conn,
            user,
            row,
            "follow_up",
            body=message,
            from_status=row["status"],
            to_status="open" if reopen else row["status"],
        )
        audit_service.record(
            conn,
            "query.follow_up",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=row["institution_id"],
            entity_type="feedback_query",
            entity_id=query_id,
            metadata={"reopened": reopen},
        )
        return _family_view(conn, user, query_id)


def add_attachment(user: CurrentUser, query_id: str) -> dict[str, Any]:
    """One file (PDF, JPG or PNG, the college's size limit) on the sender's question."""
    from services.institution_service import load_settings

    written: list[str] = []
    try:
        with db().connection() as conn:
            row = _own(conn, user, query_id)
            if row["status"] == "closed":
                raise ConflictError("This question is closed.", code="closed")
            count = conn.execute(
                "select count(*) from public.feedback_query_attachments where query_id = %s",
                (query_id,),
            ).fetchone()
            if count and count[0] >= MAX_ATTACHMENTS:
                raise ConflictError(
                    f"A question can have at most {MAX_ATTACHMENTS} files.", code="too_many"
                )
            institution = row["institution_id"]
            max_bytes = load_settings(conn, institution)["upload_max_mb"] * MB
            request.max_content_length = max_bytes + MB
            upload = storage.validate_upload(request.files.get("file"), max_bytes)
            path = storage.object_path(institution, "query_files", query_id, upload.extension)
            storage.save(upload, path)
            written.append(path)
            new = conn.execute(
                """
                insert into public.feedback_query_attachments
                    (institution_id, query_id, storage_bucket, storage_path, original_name,
                     mime_type, size_bytes, checksum_sha256, uploaded_by)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning id::text
                """,
                (
                    institution,
                    query_id,
                    storage.storage().bucket,
                    path,
                    upload.original_name,
                    upload.mime_type,
                    upload.size,
                    upload.sha256,
                    user.profile_id,
                ),
            ).fetchone()
            assert new is not None
            audit_service.record(
                conn,
                "query.attachment_added",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="feedback_query",
                entity_id=query_id,
                metadata={"attachment_id": new[0], "size": upload.size},
            )
            return _family_view(conn, user, query_id)
    except BaseException:
        storage.discard(written)
        raise


def attachment_file(user: CurrentUser, attachment_id: str, *, staff: bool) -> Response:
    """The sender, the college's administrators and the assigned staff member may open
    a question's file; anyone else gets 404."""
    from services.document_service import file_response

    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select a.storage_path, a.mime_type, a.original_name, q.id::text as query_id,
                   q.institution_id::text as institution_id,
                   q.submitted_by::text as submitted_by, q.assigned_to::text as assigned_to
            from public.feedback_query_attachments a
            join public.feedback_queries q on q.id = a.query_id and q.deleted_at is null
            where a.id = %s
            """,
            (attachment_id,),
        )
        att = cur.fetchone()
        if att is None:
            raise NotFoundError("File not found.")
        if staff:
            allowed = (
                user.is_admin and att["institution_id"] == institution_scope(user, conn)
            ) or att["assigned_to"] == user.profile_id
        else:
            allowed = att["submitted_by"] == user.profile_id
        if not allowed:
            raise NotFoundError("File not found.")
    try:
        data = storage.load(att["storage_path"])
    except FileNotFoundError as exc:
        raise NotFoundError("The file is missing from storage.") from exc
    return file_response(data, att["mime_type"], att["original_name"])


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
        created = _own(conn, user, new[0])
        _event(conn, user, created, "submitted", to_status="open")
        out = _shape(created, staff=False)
        out["history"] = _history(conn, new[0], staff=False)
        return out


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
        _event(conn, user, row, "closed", from_status=row["status"], to_status="closed")
        out = _shape(_own(conn, user, query_id), staff=False)
        out["history"] = _history(conn, query_id, staff=False)
        return out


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
        cur.execute(_ASSIGNEES + " order by 3, 2", {"i": institution, "p": None})
        assignees = cur.fetchall()
    return serialise(
        {
            "assignees": assignees,
            "categories": [{"value": k, "label": v} for k, v in CATEGORIES.items()],
            "statuses": list(STATUSES),
            "priorities": list(PRIORITIES),
        }
    )


# Who a query may be assigned to (register §11): active teachers and college
# administrators of the same college.
_ASSIGNEES = """
    select p.id::text as profile_id, p.full_name, p.role, t.employee_no
    from public.profiles p
    left join public.teachers t
      on t.profile_id = p.id and t.status = 'active' and t.deleted_at is null
    where p.institution_id = %(i)s and p.status <> 'disabled'
      and (%(p)s::uuid is null or p.id = %(p)s::uuid)
      and ((p.role = 'TEACHER' and t.id is not null) or p.role = 'COLLEGE_ADMIN')
"""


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
        out["history"] = _history(conn, query_id, staff=True)
        out["attachments"] = _attachments(conn, query_id)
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
        errors.add("assigned_to", "Choose a teacher or an administrator.")
    priority = None
    if "priority" in body:
        priority = choice_field(body, "priority", PRIORITIES, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        row = _staff_load(conn, user, query_id)
        if row["status"] == "closed":
            raise ConflictError("Reopen the query before assigning it.", code="closed")
        if target:
            try:
                target = str(uuid.UUID(target))
            except ValueError:
                target = None
                found = None
            else:
                found = conn.execute(
                    _ASSIGNEES, {"i": row["institution_id"], "p": target}
                ).fetchone()
            if found is None:
                raise ValidationError(
                    details={"assigned_to": ["Choose an active teacher or administrator."]}
                )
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
        new_status = "in_progress" if row["status"] == "open" and target else row["status"]
        if (target or None) != row["assigned_to"]:
            _event(
                conn,
                user,
                row,
                "assigned" if target else "unassigned",
                from_status=row["status"],
                to_status=new_status,
                assigned_to=target or None,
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
        _event(conn, user, row, "reply", body=response, from_status=row["status"], to_status=status)
        replies = conn.execute(
            "select count(*) from public.feedback_query_events where query_id = %s"
            " and kind = 'reply'",
            (query_id,),
        ).fetchone()
        _audit(conn, user, row, "query.responded", {"status": status})
        _notify_sender(conn, row, int(replies[0]) if replies else 1)
    return staff_get(user, query_id)


def add_note(user: CurrentUser, query_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """An internal note for staff; the sender never sees it (register §11)."""
    errors = Errors()
    note = string_field(body, "note", errors, max_length=5000, strip=False)
    if note is not None and not note.strip():
        errors.add("note", "This field is required.")
    errors.raise_if_any()
    with db().connection() as conn:
        row = _staff_load(conn, user, query_id)
        _event(conn, user, row, "note", body=note)
        _audit(conn, user, row, "query.note_added")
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
        if status != row["status"]:
            kind = (
                "closed"
                if status == "closed"
                else "reopened"
                if row["status"] in ("closed", "resolved")
                else "status"
            )
            _event(conn, user, row, kind, from_status=row["status"], to_status=status)
    return staff_get(user, query_id)
