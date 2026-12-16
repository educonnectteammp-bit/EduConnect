"""Documents and secure file access (Phase 7, ADR-031).

Every document belongs to one student. It was either uploaded with a form (category
form_upload, linked to the assignment and submission) or added to the student's record
by the student, a parent or the office (identity proof, certificate, marksheet ...).

Who may open a file
    College administrators   every document of their college
    The student / parents    their own (linked children's) documents
    A teacher                files uploaded to a form that teacher created
                             (forms.manage), to review it
Every download attempt, allowed or refused, is written to document_access_logs. A
refused attempt answers 404, exactly like a document that does not exist.

Verification: form uploads are verified while reviewing the submission. Documents
on the student's record are verified (or rejected with remarks) by an administrator;
a document the office uploads itself starts verified.
"""

from __future__ import annotations

from typing import Any

import psycopg
from flask import Response, request
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service, scope, storage
from services.admin_common import db, institution_scope, like, page_meta, serialise
from services.institution_service import load_settings
from services.permissions import Permission, Role
from utils.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from utils.validation import Errors, string_field

MB = 1024 * 1024
# The spec's document categories were added in migration 0028 (S-51, A-203).
RECORD_CATEGORIES = (
    "identity",
    "certificate",
    "marksheet",
    "photo",
    "academic",
    "examination",
    "administrative",
    "circular",
    "study_material",
    "other",
)
CATEGORY_LABELS = {
    "form_upload": "Form upload",
    "identity": "Identity proof",
    "certificate": "Certificate",
    "marksheet": "Marksheet",
    "photo": "Photograph",
    "academic": "Academic",
    "examination": "Examination",
    "administrative": "Administrative",
    "circular": "Circular",
    "study_material": "Study material",
    "other": "Other",
}

_DOC_SQL = """
    select d.id::text as id, d.institution_id::text as institution_id,
           d.student_id::text as student_id, d.assignment_id::text as assignment_id,
           d.submission_id::text as submission_id, d.document_key, d.category, d.title,
           d.storage_path, d.original_name, d.mime_type, d.size_bytes, d.version,
           d.verification_status, d.verification_remarks, d.verified_at,
           vp.full_name as verified_by_name, d.uploaded_by::text as uploaded_by,
           up.full_name as uploaded_by_name, d.uploaded_by_role, d.created_at, d.deleted_at,
           s.full_name as student_name, s.enrollment_no, f.title as form_title,
           f.created_by::text as form_owner
    from public.documents d
    join public.students s on s.id = d.student_id
    left join public.profiles vp on vp.id = d.verified_by
    left join public.profiles up on up.id = d.uploaded_by
    left join public.student_form_assignments a on a.id = d.assignment_id
    left join public.forms f on f.id = a.form_id
"""


def _public(row: dict[str, Any]) -> dict[str, Any]:
    hidden = ("storage_path", "institution_id", "deleted_at", "form_owner")
    out = {k: v for k, v in row.items() if k not in hidden}
    out["category_label"] = CATEGORY_LABELS.get(row["category"], row["category"])
    return out


def _log(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    action: str,
    outcome: str,
    *,
    document_id: str | None = None,
    attachment_id: str | None = None,
) -> None:
    conn.execute(
        """
        insert into public.document_access_logs
            (institution_id, document_id, announcement_attachment_id, profile_id, actor_role,
             action, outcome, ip_address)
        values (%s, %s, %s, %s, %s, %s, %s, %s::inet)
        """,
        (
            institution,
            document_id,
            attachment_id,
            user.profile_id,
            user.role.value,
            action,
            outcome,
            request.remote_addr,
        ),
    )


def can_open(conn: psycopg.Connection, user: CurrentUser, doc: dict[str, Any]) -> bool:
    if user.is_admin:
        if user.is_super_admin:
            return True
        return doc["institution_id"] == user.institution_id
    if doc["deleted_at"] is not None:
        return False
    if user.role in (Role.STUDENT, Role.PARENT):
        return scope.can_access_student(conn, user, doc["student_id"])
    if user.role is Role.TEACHER:
        return (
            doc["form_owner"] == user.profile_id
            and user.has(Permission.FORMS_MANAGE)
            and doc["institution_id"] == user.institution_id
        )
    return False


def _fetch(conn: psycopg.Connection, document_id: str) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_DOC_SQL + " where d.id = %s", (document_id,))
        return cur.fetchone()


def file_response(data: bytes, mime_type: str, name: str) -> Response:
    response = Response(data, mimetype=mime_type)
    safe = name.encode("ascii", "ignore").decode().replace('"', "") or "document"
    response.headers["Content-Disposition"] = f'attachment; filename="{safe}"'
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
    return response


def download(user: CurrentUser, document_id: str) -> Response:
    with db().connection() as conn:
        doc = _fetch(conn, document_id)
        if doc is None:
            raise NotFoundError("Document not found.")
        allowed = can_open(conn, user, doc)
        _log(
            conn,
            user,
            doc["institution_id"],
            "download",
            "allowed" if allowed else "denied",
            document_id=document_id,
        )
    # The log is committed before the file is fetched, so refusals are kept.
    if not allowed:
        raise NotFoundError("Document not found.")
    try:
        data = storage.load(doc["storage_path"])
    except FileNotFoundError as exc:
        raise NotFoundError(
            "The file is missing from storage. Ask the office to upload it again."
        ) from exc
    return file_response(data, doc["mime_type"], doc["original_name"])


def student_documents(user: CurrentUser, student_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = conn.execute(
            "select institution_id::text from public.students where id = %s and deleted_at is null",
            (student_id,),
        ).fetchone()
        if row is None:
            raise NotFoundError("Student not found.")
        institution = row[0]
        if user.is_admin:
            if institution != institution_scope(user, conn):
                raise NotFoundError("Student not found.")
        elif user.role in (Role.STUDENT, Role.PARENT):
            scope.ensure_student_access(conn, user, student_id)
        else:
            raise NotFoundError("Student not found.")
        max_mb = load_settings(conn, institution)["upload_max_mb"]
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                _DOC_SQL
                + """
                where d.student_id = %s and d.deleted_at is null
                  and d.verification_status <> 'superseded'
                order by d.created_at desc
                """,
                (student_id,),
            )
            rows = cur.fetchall()
    docs = [_public(r) for r in rows]
    for d in docs:
        d["can_delete"] = d["category"] != "form_upload" and (
            user.is_admin
            or (d["uploaded_by"] == user.profile_id and d["verification_status"] == "pending")
        )
    return serialise(
        {
            "documents": docs,
            "categories": [{"value": c, "label": CATEGORY_LABELS[c]} for c in RECORD_CATEGORIES],
            "upload_max_mb": max_mb,
            "can_verify": user.is_admin,
        }
    )


def upload_for_student(user: CurrentUser, student_id: str) -> dict[str, Any]:
    written: list[str] = []
    try:
        with db().connection() as conn:
            result = _upload(conn, user, student_id, written)
    except BaseException:
        storage.discard(written)
        raise
    return result


def _upload(
    conn: psycopg.Connection, user: CurrentUser, student_id: str, written: list[str]
) -> dict[str, Any]:
    row = conn.execute(
        "select institution_id::text from public.students where id = %s and deleted_at is null",
        (student_id,),
    ).fetchone()
    if row is None:
        raise NotFoundError("Student not found.")
    institution = row[0]
    if user.is_admin:
        if institution != institution_scope(user, conn):
            raise NotFoundError("Student not found.")
    elif user.role in (Role.STUDENT, Role.PARENT):
        scope.ensure_student_access(conn, user, student_id)
    else:
        raise NotFoundError("Student not found.")
    max_bytes = load_settings(conn, institution)["upload_max_mb"] * MB
    request.max_content_length = max_bytes + MB
    errors = Errors()
    form = request.form.to_dict()
    title = string_field(form, "title", errors, max_length=200)
    if title is not None and len(title) < 2:
        errors.add("title", "Use at least 2 characters.")
    category = form.get("category") or "other"
    if category not in RECORD_CATEGORIES:
        errors.add("category", "Choose a document type.")
    upload = None
    try:
        upload = storage.validate_upload(request.files.get("file"), max_bytes)
    except ValidationError as exc:
        for message in (exc.details or {}).get("file", [exc.message]):
            errors.add("file", message)
    errors.raise_if_any()
    assert upload is not None
    assert title is not None
    path = storage.object_path(institution, "student_documents", student_id, upload.extension)
    storage.save(upload, path)
    written.append(path)
    verified = user.is_admin
    doc = conn.execute(
        """
        insert into public.documents
            (institution_id, student_id, category, title, storage_bucket, storage_path,
             original_name, mime_type, size_bytes, checksum_sha256, uploaded_by,
             uploaded_by_role, verification_status, verified_by, verified_at)
        values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                case when %s then now() end)
        returning id::text
        """,
        (
            institution,
            student_id,
            category,
            title,
            storage.storage().bucket,
            path,
            upload.original_name,
            upload.mime_type,
            upload.size,
            upload.sha256,
            user.profile_id,
            user.role.value,
            "verified" if verified else "pending",
            user.profile_id if verified else None,
            verified,
        ),
    ).fetchone()
    assert doc is not None
    _log(conn, user, institution, "upload", "allowed", document_id=doc[0])
    audit_service.record(
        conn,
        "document.uploaded",
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution,
        entity_type="document",
        entity_id=doc[0],
        metadata={
            "student_id": student_id,
            "category": category,
            "size": upload.size,
            "mime_type": upload.mime_type,
        },
    )
    found = _fetch(conn, doc[0])
    assert found is not None
    return serialise(_public(found))


def verify(user: CurrentUser, document_id: str, body: dict[str, Any]) -> dict[str, Any]:
    if not user.is_admin:
        raise ForbiddenError("Only college administrators verify documents.")
    errors = Errors()
    status = body.get("status")
    if status not in ("verified", "rejected"):
        errors.add("status", "Choose verified or rejected.")
    remarks = string_field(body, "remarks", errors, required=status == "rejected", max_length=1000)
    errors.raise_if_any()
    with db().connection() as conn:
        doc = _fetch(conn, document_id)
        if doc is None or doc["deleted_at"] is not None or not can_open(conn, user, doc):
            raise NotFoundError("Document not found.")
        if doc["category"] == "form_upload":
            raise ConflictError(
                "Form uploads are verified while reviewing the form submission.",
                code="verify_in_review",
            )
        if doc["verification_status"] == "superseded":
            raise ConflictError("This document was replaced.", code="document_superseded")
        conn.execute(
            "update public.documents set verification_status = %s, verification_remarks = %s, "
            "verified_by = %s, verified_at = now() where id = %s",
            (status, remarks, user.profile_id, document_id),
        )
        audit_service.record(
            conn,
            f"document.{status}",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=doc["institution_id"],
            entity_type="document",
            entity_id=document_id,
            metadata={"student_id": doc["student_id"], "remarks": remarks},
        )
        found = _fetch(conn, document_id)
    assert found is not None
    return serialise(_public(found))


def delete(user: CurrentUser, document_id: str) -> None:
    with db().connection() as conn:
        doc = _fetch(conn, document_id)
        if doc is None or doc["deleted_at"] is not None or not can_open(conn, user, doc):
            raise NotFoundError("Document not found.")
        if doc["category"] == "form_upload":
            raise ConflictError(
                "A file sent with a form stays with the submission history.",
                code="document_in_submission",
            )
        own_pending = (
            doc["uploaded_by"] == user.profile_id and doc["verification_status"] == "pending"
        )
        if not (user.is_admin or own_pending):
            raise ForbiddenError("Only the office can remove a document once it is checked.")
        conn.execute(
            "update public.documents set deleted_at = now(), deleted_by = %s where id = %s",
            (user.profile_id, document_id),
        )
        _log(conn, user, doc["institution_id"], "delete", "allowed", document_id=document_id)
        audit_service.record(
            conn,
            "document.deleted",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=doc["institution_id"],
            entity_type="document",
            entity_id=document_id,
            metadata={"student_id": doc["student_id"]},
        )


def queue(
    user: CurrentUser,
    *,
    status: str | None,
    category: str | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Documents of the college for the office, newest first (default: waiting)."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            _DOC_SQL.replace(
                "select d.id::text", "select count(*) over () as _total, d.id::text", 1
            )
            + """
            where d.institution_id = %(i)s and d.deleted_at is null
              and d.verification_status <> 'superseded'
              and (%(status)s::text is null or d.verification_status = %(status)s)
              and (%(category)s::text is null or d.category = %(category)s)
              and (%(q)s::text is null or s.full_name ilike %(q)s or s.enrollment_no ilike %(q)s
                   or d.title ilike %(q)s)
            order by d.created_at desc
            limit %(limit)s offset %(offset)s
            """,
            {
                "i": institution,
                "status": status,
                "category": category,
                "q": like(q),
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    return serialise([_public(r) for r in rows]), page_meta(page, page_size, rows)


def access_log(user: CurrentUser, document_id: str) -> list[dict[str, Any]]:
    if not user.is_admin:
        raise ForbiddenError()
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        doc = _fetch(conn, document_id)
        if doc is None or not can_open(conn, user, doc):
            raise NotFoundError("Document not found.")
        cur.execute(
            """
            select l.action, l.outcome, l.created_at, l.actor_role, p.full_name as actor_name,
                   host(l.ip_address) as ip_address
            from public.document_access_logs l
            left join public.profiles p on p.id = l.profile_id
            where l.document_id = %s order by l.created_at desc limit 100
            """,
            (document_id,),
        )
        return serialise(cur.fetchall())
