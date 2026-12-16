"""College knowledge sources for EduConnect AI (S-85, S-86).

Admins add a source as pasted text or a file (PDF, TXT or Markdown, up to 5 MB). The
pipeline:

1. Type check: the extension must match the content (PDFs are sniffed; text files must
   decode as UTF-8 and contain no binary bytes).
2. Text extraction (pypdf for PDFs) and clean-up of spacing.
3. De-duplication: the SHA-256 of the cleaned text is unique per college (409), and
   repeated paragraphs inside one source are dropped.
4. Chunks of about 1,200 characters split at headings and paragraphs, each keeping the
   heading it falls under; the database builds the full-text index (A-185).

The file itself is not kept; the extracted text is, so a source can be re-indexed or
edited. Any change re-indexes at once and clears the college's answer cache, so no
answer keeps quoting old text. Only published, unexpired sources are searched.
"""

from __future__ import annotations

import hashlib
import io
import logging
import re
from datetime import datetime
from typing import Any

import psycopg
from psycopg import errors as pg_errors
from psycopg.rows import dict_row
from werkzeug.datastructures import FileStorage

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, institution_scope, serialise
from services.fee_calc import institution_zone
from services.storage import clean_name
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.validation import Errors, choice_field, datetime_field, string_field

log = logging.getLogger(__name__)

SOURCE_TYPES = (
    "college_info",
    "calendar",
    "exam_rules",
    "attendance_policy",
    "fee_policy",
    "handbook",
    "faq",
    "procedure",
    "course_info",
    "public_document",
    "other",
)
STATUSES = ("draft", "published", "archived")
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_PDF_PAGES = 300
MAX_TEXT = 200_000
CHUNK_CHARS = 1200
MIN_TEXT = 20
TYPE_MESSAGE = "Use a PDF, TXT or Markdown (.md) file."

_COLUMNS = """
    d.id::text as id, d.title, d.source_type, d.original_name, d.status, d.expires_at,
    d.chunk_count, d.indexed_at, d.created_at, d.updated_at, char_length(d.content) as characters,
    cp.full_name as created_by_name, up.full_name as updated_by_name
"""
_FROM = """
    from public.ai_knowledge_documents d
    left join public.profiles cp on cp.id = d.created_by
    left join public.profiles up on up.id = d.updated_by
"""


def clean_text(raw: str) -> str:
    text = raw.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    text = re.sub(r"[^\S\n]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def content_hash(text: str) -> str:
    return hashlib.sha256(re.sub(r"\s+", " ", text.lower()).strip().encode()).hexdigest()


def extract_text(file: FileStorage | None) -> tuple[str, str]:
    """(clean text, safe original name) of an uploaded source file."""

    def fail(message: str) -> ValidationError:
        return ValidationError(message, details={"file": [message]})

    if file is None or not file.filename:
        raise fail("Choose a file to upload.")
    data = file.stream.read(MAX_FILE_BYTES + 1)
    if not data:
        raise fail("The file is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise fail("The file is larger than 5 MB.")
    name = clean_name(file.filename)
    extension = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if extension == "pdf":
        if not data.startswith(b"%PDF-"):
            raise fail("The file's content does not match its type. " + TYPE_MESSAGE)
        text = _pdf_text(data, fail)
    elif extension in ("txt", "md"):
        if data.startswith(b"%PDF-") or b"\x00" in data:
            raise fail("The file's content does not match its type. " + TYPE_MESSAGE)
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise fail("Save the text file as UTF-8 and try again.") from None
    else:
        raise fail(TYPE_MESSAGE)
    return clean_text(text), name


def _pdf_text(data: bytes, fail: Any) -> str:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise fail("The PDF is password-protected. Upload a copy without a password.")
        if len(reader.pages) > MAX_PDF_PAGES:
            raise fail(f"The PDF has more than {MAX_PDF_PAGES} pages.")
        parts: list[str] = []
        size = 0
        for page in reader.pages:
            piece = page.extract_text() or ""
            parts.append(piece)
            size += len(piece)
            if size > MAX_TEXT:
                break
    except ValidationError:
        raise
    except (PdfReadError, ValueError, KeyError, TypeError, RecursionError):
        raise fail("The PDF could not be read. Try saving it again as a PDF.") from None
    return "\n\n".join(parts)


_HEADING = re.compile(r"^(#{1,4} +.+|[A-Z0-9][A-Z0-9 ,&/()'.-]{3,80}|\d+(\.\d+)* +[A-Z].{2,80})$")


def chunk(text: str) -> list[tuple[str | None, str]]:
    """Split text into (heading, content) chunks of up to CHUNK_CHARS characters."""
    chunks: list[tuple[str | None, str]] = []
    heading: str | None = None
    buffer: list[str] = []
    seen: set[str] = set()

    def flush() -> None:
        body = "\n".join(buffer).strip()
        if body:
            chunks.append((heading, body))
        buffer.clear()

    for paragraph in re.split(r"\n\s*\n", text):
        paragraph = paragraph.strip()
        if not paragraph:
            continue
        first, _, rest = paragraph.partition("\n")
        if _HEADING.match(first.strip()) and len(first) <= 120:
            flush()
            heading = first.strip().lstrip("#").strip()[:200]
            paragraph = rest.strip()
            if not paragraph:
                continue
        key = re.sub(r"\s+", " ", paragraph.lower())
        if key in seen:  # repeated paragraph (headers, footers, copies)
            continue
        seen.add(key)
        while len(paragraph) > CHUNK_CHARS:
            cut = paragraph.rfind(". ", 0, CHUNK_CHARS)
            cut = cut + 1 if cut > CHUNK_CHARS // 2 else CHUNK_CHARS
            flush()
            buffer.append(paragraph[:cut].strip())
            flush()
            paragraph = paragraph[cut:].strip()
        if sum(len(b) + 1 for b in buffer) + len(paragraph) > CHUNK_CHARS:
            flush()
        buffer.append(paragraph)
    flush()
    return chunks


def _index(conn: psycopg.Connection, document_id: str, institution_id: str, text: str) -> int:
    conn.execute("delete from public.ai_knowledge_chunks where document_id = %s", (document_id,))
    pieces = chunk(text)
    with conn.cursor() as cur:
        cur.executemany(
            """
            insert into public.ai_knowledge_chunks
                (document_id, institution_id, position, heading, content)
            values (%s, %s, %s, %s, %s)
            """,
            [
                (document_id, institution_id, i, heading, body[:4000])
                for i, (heading, body) in enumerate(pieces)
            ],
        )
    conn.execute(
        """
        update public.ai_knowledge_documents
           set chunk_count = %s, indexed_at = now()
         where id = %s
        """,
        (len(pieces), document_id),
    )
    _clear_cache(conn, institution_id)
    return len(pieces)


def _clear_cache(conn: psycopg.Connection, institution_id: str) -> None:
    conn.execute("delete from public.ai_answer_cache where institution_id = %s", (institution_id,))


def _get(conn: psycopg.Connection, institution_id: str, document_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"select {_COLUMNS} {_FROM} where d.id = %s and d.institution_id = %s",
            (document_id, institution_id),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Knowledge source not found.")
    return row


def list_documents(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution_id = institution_scope(user, conn)
        cur.execute(
            f"select {_COLUMNS} {_FROM} where d.institution_id = %s "
            "order by d.status = 'published' desc, d.updated_at desc",
            (institution_id,),
        )
        rows = cur.fetchall()
    return serialise(
        {
            "documents": rows,
            "source_types": list(SOURCE_TYPES),
            "max_file_mb": MAX_FILE_BYTES // (1024 * 1024),
        }
    )


def get_document(user: CurrentUser, document_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution_id = institution_scope(user, conn)
        row = _get(conn, institution_id, document_id)
        content = conn.execute(
            "select content from public.ai_knowledge_documents where id = %s", (document_id,)
        ).fetchone()[0]
    return serialise({**row, "content": content})


def _fields(body: dict[str, Any], errors: Errors, *, partial: bool, zone: Any) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if not partial or "title" in body:
        out["title"] = string_field(body, "title", errors, max_length=200)
    if not partial or "source_type" in body:
        out["source_type"] = choice_field(
            body, "source_type", SOURCE_TYPES, errors, default=None if partial else "other"
        )
    if not partial or "status" in body:
        out["status"] = choice_field(
            body, "status", STATUSES, errors, default=None if partial else "draft"
        )
    if "expires_at" in body:
        expires = datetime_field(body, "expires_at", errors, required=False, zone=zone)
        out["expires_at"] = expires
    return out


def _check_text(text: str, errors: Errors, field: str) -> None:
    if len(text) < MIN_TEXT:
        errors.add(field, "No readable text was found. Scanned PDFs need to be typed out.")
    elif len(text) > MAX_TEXT:
        errors.add(field, f"The text is longer than {MAX_TEXT:,} characters. Split it in parts.")


def create_document(
    user: CurrentUser, body: dict[str, Any], file: FileStorage | None
) -> dict[str, Any]:
    errors = Errors()
    original_name = None
    if file is not None and file.filename:
        text, original_name = extract_text(file)
        _check_text(text, errors, "file")
    else:
        raw = string_field(body, "content", errors, max_length=MAX_TEXT)
        text = clean_text(raw or "")
        if raw is not None:
            _check_text(text, errors, "content")
    if not body.get("title") and original_name:
        body = {**body, "title": original_name.rsplit(".", 1)[0][:200]}
    with db().connection() as conn:
        institution_id = institution_scope(user, conn)
        fields = _fields(body, errors, partial=False, zone=institution_zone(conn, institution_id))
        errors.raise_if_any()
        try:
            with conn.transaction():
                document_id = conn.execute(
                    """
                    insert into public.ai_knowledge_documents
                        (institution_id, title, source_type, original_name, status, expires_at,
                         content, content_hash, created_by, updated_by)
                    values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) returning id::text
                    """,
                    (
                        institution_id,
                        fields["title"],
                        fields["source_type"],
                        original_name,
                        fields["status"],
                        fields.get("expires_at"),
                        text,
                        content_hash(text),
                        user.profile_id,
                        user.profile_id,
                    ),
                ).fetchone()[0]
                _index(conn, document_id, institution_id, text)
                _audit(conn, user, institution_id, "ai.knowledge_created", document_id, fields)
        except pg_errors.UniqueViolation:
            raise ConflictError(
                "This text is already a knowledge source.", code="duplicate_knowledge"
            ) from None
        return serialise(_get(conn, institution_id, document_id))


def update_document(user: CurrentUser, document_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    text = None
    if "content" in body:
        raw = string_field(body, "content", errors, max_length=MAX_TEXT)
        text = clean_text(raw or "")
        if raw is not None:
            _check_text(text, errors, "content")
    with db().connection() as conn:
        institution_id = institution_scope(user, conn)
        _get(conn, institution_id, document_id)
        fields = _fields(body, errors, partial=True, zone=institution_zone(conn, institution_id))
        errors.raise_if_any()
        if not fields and text is None:
            raise ValidationError("Nothing to change.")
        try:
            with conn.transaction():
                sets = [f"{k} = %s" for k in fields] + ["updated_by = %s"]
                values: list[Any] = [*fields.values(), user.profile_id]
                if text is not None:
                    sets += ["content = %s", "content_hash = %s"]
                    values += [text, content_hash(text)]
                conn.execute(
                    f"update public.ai_knowledge_documents set {', '.join(sets)} "  # noqa: S608
                    "where id = %s and institution_id = %s",
                    (*values, document_id, institution_id),
                )
                if text is not None:
                    _index(conn, document_id, institution_id, text)
                else:
                    _clear_cache(conn, institution_id)
                _audit(
                    conn,
                    user,
                    institution_id,
                    "ai.knowledge_updated",
                    document_id,
                    {**fields, "content_changed": text is not None},
                )
        except pg_errors.UniqueViolation:
            raise ConflictError(
                "This text is already a knowledge source.", code="duplicate_knowledge"
            ) from None
        return serialise(_get(conn, institution_id, document_id))


def reindex_document(user: CurrentUser, document_id: str) -> dict[str, Any]:
    with db().connection() as conn, conn.transaction():
        institution_id = institution_scope(user, conn)
        _get(conn, institution_id, document_id)
        text = conn.execute(
            "select content from public.ai_knowledge_documents where id = %s", (document_id,)
        ).fetchone()[0]
        _index(conn, document_id, institution_id, text)
        _audit(conn, user, institution_id, "ai.knowledge_reindexed", document_id, {})
        return serialise(_get(conn, institution_id, document_id))


def delete_document(user: CurrentUser, document_id: str) -> dict[str, bool]:
    with db().connection() as conn, conn.transaction():
        institution_id = institution_scope(user, conn)
        row = _get(conn, institution_id, document_id)
        conn.execute("delete from public.ai_knowledge_documents where id = %s", (document_id,))
        _clear_cache(conn, institution_id)
        _audit(
            conn, user, institution_id, "ai.knowledge_deleted", document_id, {"title": row["title"]}
        )
    return {"deleted": True}


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution_id: str,
    action: str,
    document_id: str,
    fields: dict[str, Any],
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution_id,
        entity_type="ai_knowledge_document",
        entity_id=document_id,
        metadata={k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in fields.items()},
    )
