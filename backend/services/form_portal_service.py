"""Forms for students and parents (Phase 7, ADR-030; drafts and status words A-203).

A student sees their own assignments; a parent sees those of their linked children
(register §8: either may fill in and submit, and who submitted is recorded). Only
published and closed forms are shown. Submitting sends the answers and every file
in one multipart request:

    response      JSON object of answers keyed by question key
    doc_<key>     one file per required document (PDF, JPG or PNG)

A document already on file that was not rejected may be kept on a resubmission;
a rejected one must be replaced. Files are written to storage first and removed
again if the database transaction fails, so no orphan rows or files remain.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

import psycopg
from flask import request
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import audit_service, form_rules, scope, storage
from services.admin_common import db, serialise
from services.form_service import assignment_history
from services.institution_service import load_settings
from services.permissions import Role
from utils.errors import ConflictError, NotFoundError, ValidationError

MB = 1024 * 1024

_ASSIGNMENT_SQL = """
    select a.id::text as id, a.form_id::text as form_id, a.student_id::text as student_id,
           a.institution_id::text as institution_id, a.status, a.is_late, a.submission_count,
           a.submitted_at, a.reviewed_at, a.review_notes, a.reopened_until, a.assigned_at,
           a.draft_response, a.draft_saved_at, a.review_started_at,
           s.full_name as student_name,
           f.title, f.description, f.form_type, f.fields, f.required_documents, f.opens_at,
           f.due_at, f.status as form_status, f.allow_resubmission, f.deleted_at
    from public.student_form_assignments a
    join public.forms f on f.id = a.form_id
    join public.students s on s.id = a.student_id and s.deleted_at is null
"""


def _now() -> datetime:
    return datetime.now(UTC)


def _form(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "status": row["form_status"],
        "opens_at": row["opens_at"],
        "due_at": row["due_at"],
        "deleted_at": row["deleted_at"],
    }


def _shape(row: dict[str, Any], now: datetime, *, full: bool = False) -> dict[str, Any]:
    window = form_rules.submission_window(_form(row), row, now)
    out = {
        "id": row["id"],
        "form_id": row["form_id"],
        "student_id": row["student_id"],
        "student_name": row["student_name"],
        "title": row["title"],
        "form_type": row["form_type"],
        "opens_at": row["opens_at"],
        "due_at": row["due_at"],
        "form_status": row["form_status"],
        "status": row["status"],
        "display_status": form_rules.display_status(row),
        "draft_saved_at": row["draft_saved_at"],
        "is_late": row["is_late"],
        "submission_count": row["submission_count"],
        "submitted_at": row["submitted_at"],
        "reviewed_at": row["reviewed_at"],
        "review_notes": row["review_notes"],
        "reopened_until": row["reopened_until"],
        "can_submit": window.allowed,
        "would_be_late": window.allowed and window.late,
        "closed_reason": window.reason,
        "is_overdue": row["due_at"] is not None
        and now > row["due_at"]
        and row["status"] in ("pending", "resubmission_requested"),
    }
    if full:
        out.update(
            description=row["description"],
            fields=row["fields"],
            required_documents=row["required_documents"],
            allow_resubmission=row["allow_resubmission"],
        )
    return out


def _students(conn: psycopg.Connection, user: CurrentUser) -> list[dict[str, Any]]:
    predicate, params = scope.student_filter(user)
    from psycopg import sql

    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            sql.SQL("select s.id::text as id, s.full_name from public.students s where ")
            + predicate
            + sql.SQL(" order by s.full_name"),
            params,
        )
        return cur.fetchall()


def overview(user: CurrentUser, student_id: str | None) -> dict[str, Any]:
    with db().connection() as conn:
        students = _students(conn, user)
        ids = [s["id"] for s in students]
        if student_id is not None:
            if student_id not in ids:
                raise NotFoundError("Student not found.")
            ids = [student_id]
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                _ASSIGNMENT_SQL
                + """
                where a.student_id = any(%s::uuid[]) and f.deleted_at is null
                  and f.status in ('published', 'closed')
                order by case when a.status in ('pending', 'resubmission_requested') then 0
                              when a.status = 'submitted' then 1 else 2 end,
                         f.due_at nulls last, f.published_at desc
                """,
                (ids,),
            )
            rows = cur.fetchall()
    now = _now()
    items = [_shape(r, now) for r in rows]
    summary = {
        "to_do": sum(1 for i in items if i["status"] in ("pending", "resubmission_requested")),
        "overdue": sum(1 for i in items if i["is_overdue"]),
        "waiting_review": sum(1 for i in items if i["status"] == "submitted"),
        "approved": sum(1 for i in items if i["status"] == "approved"),
    }
    return serialise({"students": students, "summary": summary, "forms": items})


def _load(
    conn: psycopg.Connection, user: CurrentUser, assignment_id: str, *, lock: bool = False
) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _ASSIGNMENT_SQL + " where a.id = %s" + (" for update of a" if lock else ""),
            (assignment_id,),
        )
        row = cur.fetchone()
    if (
        row is None
        or row["deleted_at"] is not None
        or row["form_status"] not in ("published", "closed")
        or not scope.can_access_student(conn, user, row["student_id"])
    ):
        raise NotFoundError("Form not found.")
    return row


def detail(user: CurrentUser, assignment_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _load(conn, user, assignment_id)
        history = assignment_history(conn, assignment_id)
        max_mb = load_settings(conn, row["institution_id"])["upload_max_mb"]
    out = _shape(row, _now(), full=True)
    latest = history["versions"][0] if history["versions"] else None
    out["response"] = latest["response"] if latest else {}
    # A saved draft (S-49) is what the form opens with; files are sent only on submit.
    out["draft"] = row["draft_response"]
    out["upload_max_mb"] = max_mb
    out["accepted_types"] = ["application/pdf", "image/jpeg", "image/png"]
    # Families see who reviewed and why, but not staff-only event details.
    out.update(history)
    return serialise(out)


def save_draft(user: CurrentUser, assignment_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Keep the answers so far without submitting (S-49). Allowed while the form could be
    submitted; every answer given must be valid, but none is required yet."""
    with db().connection() as conn:
        row = _load(conn, user, assignment_id, lock=True)
        window = form_rules.submission_window(_form(row), row, _now())
        if not window.allowed:
            raise ConflictError(
                window.reason or "This form cannot be changed.", code="submission_closed"
            )
        clean, errors = form_rules.validate_draft(row["fields"] or [], body.get("response"))
        if not isinstance(body.get("response"), dict):
            errors.add("response", "The answers are not valid.")
        errors.raise_if_any()
        saved = conn.execute(
            "update public.student_form_assignments set draft_response = %s, "
            "draft_saved_at = now(), draft_saved_by = %s where id = %s returning draft_saved_at",
            (Jsonb(clean), user.profile_id, assignment_id),
        ).fetchone()
        assert saved is not None
    return serialise({"id": assignment_id, "draft": clean, "draft_saved_at": saved[0]})


def discard_draft(user: CurrentUser, assignment_id: str) -> None:
    with db().connection() as conn:
        _load(conn, user, assignment_id, lock=True)
        conn.execute(
            "update public.student_form_assignments set draft_response = null, "
            "draft_saved_at = null, draft_saved_by = null where id = %s",
            (assignment_id,),
        )


def submit(user: CurrentUser, assignment_id: str) -> dict[str, Any]:
    written: list[str] = []
    try:
        with db().connection() as conn:
            result = _submit(conn, user, assignment_id, written)
    except BaseException:
        storage.discard(written)
        raise
    return result


def _submit(
    conn: psycopg.Connection, user: CurrentUser, assignment_id: str, written: list[str]
) -> dict[str, Any]:
    if user.role not in (Role.STUDENT, Role.PARENT):  # pragma: no cover - route limits roles
        raise NotFoundError("Form not found.")
    row = _load(conn, user, assignment_id, lock=True)
    now = _now()
    window = form_rules.submission_window(_form(row), row, now)
    if not window.allowed:
        raise ConflictError(
            window.reason or "This form cannot be submitted.", code="submission_closed"
        )
    institution = row["institution_id"]
    max_bytes = load_settings(conn, institution)["upload_max_mb"] * MB
    documents: list[dict[str, Any]] = row["required_documents"] or []
    # Allow one maximum-size file per document plus the answers.
    request.max_content_length = max_bytes * max(1, len(documents)) + MB

    raw = request.form.get("response")
    try:
        answers = json.loads(raw) if raw else {}
    except ValueError:
        answers = None
    clean, errors = form_rules.validate_response(row["fields"] or [], answers)
    if answers is None:
        errors.add("response", "The answers are not valid.")

    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, document_key, verification_status, version
            from public.documents
            where assignment_id = %s and deleted_at is null and verification_status <> 'superseded'
            """,
            (assignment_id,),
        )
        current = {d["document_key"]: d for d in cur.fetchall()}
        cur.execute(
            "select document_key, max(version) as version from public.documents "
            "where assignment_id = %s group by document_key",
            (assignment_id,),
        )
        versions = {r["document_key"]: int(r["version"]) for r in cur.fetchall()}

    uploads: dict[str, storage.Upload] = {}
    for spec in documents:
        key = spec["key"]
        field = f"documents.{key}"
        file = request.files.get(f"doc_{key}")
        if file is not None and file.filename:
            try:
                uploads[key] = storage.validate_upload(file, max_bytes, field)
            except ValidationError as exc:
                for message in (exc.details or {}).get(field, [exc.message]):
                    errors.add(field, message)
            continue
        existing = current.get(key)
        if existing is not None and existing["verification_status"] == "rejected":
            errors.add(field, "This document was rejected. Upload a new file.")
        elif existing is None and spec.get("required", True):
            errors.add(field, "Upload this document.")
    errors.raise_if_any()

    paths: dict[str, str] = {}
    for key, upload in uploads.items():
        path = storage.object_path(institution, "form_uploads", row["student_id"], upload.extension)
        storage.save(upload, path)
        written.append(path)
        paths[key] = path

    version = row["submission_count"] + 1
    conn.execute(
        "update public.form_submissions set status = 'superseded' "
        "where assignment_id = %s and status = 'submitted'",
        (assignment_id,),
    )
    submission = conn.execute(
        """
        insert into public.form_submissions
            (institution_id, assignment_id, version, response, submitted_by, submitted_by_role,
             is_late)
        values (%s, %s, %s, %s, %s, %s, %s)
        returning id::text
        """,
        (
            institution,
            assignment_id,
            version,
            Jsonb(clean),
            user.profile_id,
            user.role.value,
            window.late,
        ),
    ).fetchone()
    assert submission is not None
    submission_id = submission[0]
    labels = {d["key"]: d["label"] for d in documents}
    for key, upload in uploads.items():
        if key in current:
            conn.execute(
                "update public.documents set verification_status = 'superseded' where id = %s",
                (current[key]["id"],),
            )
        doc = conn.execute(
            """
            insert into public.documents
                (institution_id, student_id, assignment_id, submission_id, document_key,
                 category, title, storage_bucket, storage_path, original_name, mime_type,
                 size_bytes, checksum_sha256, version, uploaded_by, uploaded_by_role)
            values (%s, %s, %s, %s, %s, 'form_upload', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            returning id::text
            """,
            (
                institution,
                row["student_id"],
                assignment_id,
                submission_id,
                key,
                labels.get(key, key)[:200].ljust(2, "."),
                storage.storage().bucket,
                paths[key],
                upload.original_name,
                upload.mime_type,
                upload.size,
                upload.sha256,
                versions.get(key, 0) + 1,
                user.profile_id,
                user.role.value,
            ),
        ).fetchone()
        assert doc is not None
        conn.execute(
            "insert into public.document_access_logs "
            "(institution_id, document_id, profile_id, actor_role, action, outcome, ip_address) "
            "values (%s, %s, %s, %s, 'upload', 'allowed', %s::inet)",
            (institution, doc[0], user.profile_id, user.role.value, _ip()),
        )
    # Documents kept from an earlier version stay linked to it and are still current.
    conn.execute(
        """
        update public.student_form_assignments
        set status = 'submitted', submitted_at = now(), submitted_by = %s,
            submission_count = %s, is_late = %s, review_notes = null, reviewed_at = null,
            reviewed_by = null, response = %s, draft_response = null, draft_saved_at = null,
            draft_saved_by = null, review_started_at = null, review_started_by = null
        where id = %s
        """,
        (user.profile_id, version, window.late, Jsonb(clean), assignment_id),
    )
    conn.execute(
        "insert into public.form_submission_events "
        "(institution_id, assignment_id, submission_id, action, actor_id, actor_role) "
        "values (%s, %s, %s, %s, %s, %s)",
        (
            institution,
            assignment_id,
            submission_id,
            "submitted" if version == 1 else "resubmitted",
            user.profile_id,
            user.role.value,
        ),
    )
    audit_service.record(
        conn,
        "form.submitted",
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution,
        entity_type="form_submission",
        entity_id=submission_id,
        metadata={
            "form_id": row["form_id"],
            "student_id": row["student_id"],
            "version": version,
            "late": window.late,
            "documents": sorted(uploads),
        },
    )
    return {
        "id": assignment_id,
        "submission_id": submission_id,
        "version": version,
        "is_late": window.late,
        "status": "submitted",
        "uploaded": sorted(uploads),
    }


def _ip() -> str | None:
    return request.remote_addr
