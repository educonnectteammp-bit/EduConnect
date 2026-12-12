"""File storage and upload validation (ADR-031).

Files never get a public URL. Uploads come to the API, are validated here and written
to a private bucket; downloads go through the API, which checks the caller's access
on every request and logs it (document_access_logs) before streaming the bytes.

Backends:

* SupabaseStorage: a private Supabase Storage bucket, called with the service-role key
  from the backend only. Production must use it (config refuses anything else).
* LocalStorage: a folder on this machine, for development and tests.

Validation (validate_upload) accepts PDF, JPG and PNG only. The declared type, the file
name's extension and the file's first bytes must all agree, the size must be within
the college's limit (upload_max_mb, at most 10 MB) and empty files are refused. The
stored object name is generated (never the user's file name), and a SHA-256 checksum
is kept with the record.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import httpx
from flask import current_app
from werkzeug.datastructures import FileStorage

from config import Settings
from utils.errors import ServiceUnavailableError, ValidationError

HARD_MAX_BYTES = 10 * 1024 * 1024

# MIME type -> (stored extension, signatures the content must start with).
FILE_TYPES: dict[str, tuple[str, tuple[bytes, ...]]] = {
    "application/pdf": ("pdf", (b"%PDF-",)),
    "image/jpeg": ("jpg", (b"\xff\xd8\xff",)),
    "image/png": ("png", (b"\x89PNG\r\n\x1a\n",)),
}
EXTENSIONS: dict[str, str] = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
}
TYPE_MESSAGE = "Upload a PDF, JPG or PNG file."


@dataclass(frozen=True)
class Upload:
    data: bytes
    mime_type: str
    original_name: str
    size: int
    sha256: str
    extension: str


def clean_name(raw: str | None) -> str:
    """A display-safe file name: no folders, control characters or odd spacing."""
    name = (raw or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = unicodedata.normalize("NFC", name)
    name = "".join(ch for ch in name if unicodedata.category(ch)[0] != "C")
    name = re.sub(r"\s+", " ", name).strip(" .")
    if len(name) > 255:
        stem, dot, ext = name.rpartition(".")
        name = (stem[: 250 - len(ext)] + dot + ext) if dot else name[:255]
    return name or "file"


def sniff(data: bytes) -> str | None:
    for mime, (_ext, signatures) in FILE_TYPES.items():
        if any(data.startswith(sig) for sig in signatures):
            return mime
    return None


def validate_upload(file: FileStorage | None, max_bytes: int, field: str = "file") -> Upload:
    """Read and check one uploaded file. Raises ValidationError with a field message."""

    def fail(message: str) -> ValidationError:
        return ValidationError(message, details={field: [message]})

    if file is None or not file.filename:
        raise fail("Choose a file to upload.")
    limit = min(max_bytes, HARD_MAX_BYTES)
    data = file.stream.read(limit + 1)
    if not data:
        raise fail("The file is empty.")
    if len(data) > limit:
        size = f"{limit // (1024 * 1024)} MB" if limit >= 1024 * 1024 else f"{limit // 1024} KB"
        raise fail(f"The file is larger than {size}.")
    name = clean_name(file.filename)
    extension = Path(name).suffix.lower()
    by_extension = EXTENSIONS.get(extension)
    declared = (file.mimetype or "").lower()
    if declared == "image/jpg":
        declared = "image/jpeg"
    actual = sniff(data)
    if by_extension is None or actual is None:
        raise fail(TYPE_MESSAGE)
    if actual != by_extension or (
        declared not in ("", "application/octet-stream") and declared != actual
    ):
        raise fail("The file's content does not match its type. " + TYPE_MESSAGE)
    return Upload(
        data=data,
        mime_type=actual,
        original_name=name,
        size=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
        extension=FILE_TYPES[actual][0],
    )


def object_path(institution_id: str, area: str, owner_id: str, extension: str) -> str:
    """Generated object name: {college}/{area}/{owner}/{random}.{ext}."""
    if not re.fullmatch(r"[a-z_]{2,40}", area):  # pragma: no cover - internal callers only
        raise ValueError("bad storage area")
    return f"{institution_id}/{area}/{owner_id}/{uuid.uuid4().hex}.{extension}"


class StorageBackend(Protocol):
    bucket: str

    def put(self, path: str, data: bytes, content_type: str) -> None: ...

    def get(self, path: str) -> bytes: ...

    def delete(self, path: str) -> None: ...


class LocalStorage:
    """Development and test storage in a local folder."""

    def __init__(self, root: str, bucket: str) -> None:
        self.root = Path(root)
        self.bucket = bucket

    def _file(self, path: str) -> Path:
        target = (self.root / self.bucket / path).resolve()
        base = (self.root / self.bucket).resolve()
        if base not in target.parents:  # pragma: no cover - paths are generated
            raise ValueError("path escapes the storage folder")
        return target

    def put(self, path: str, data: bytes, content_type: str) -> None:
        target = self._file(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():  # pragma: no cover - names are random
            raise FileExistsError(path)
        target.write_bytes(data)

    def get(self, path: str) -> bytes:
        target = self._file(path)
        if not target.is_file():
            raise FileNotFoundError(path)
        return target.read_bytes()

    def delete(self, path: str) -> None:
        self._file(path).unlink(missing_ok=True)


class SupabaseStorage:
    """A private Supabase Storage bucket, used with the service-role key (backend only)."""

    def __init__(self, url: str, service_role_key: str, bucket: str, timeout: float = 30) -> None:
        self.base = f"{url.rstrip('/')}/storage/v1"
        self.bucket = bucket
        self._headers = {"apikey": service_role_key}
        # Legacy service_role keys are JWTs and also go in Authorization; the newer
        # sb_secret_ keys are accepted in the apikey header only (as in services/auth).
        if service_role_key.startswith("eyJ"):
            self._headers["Authorization"] = f"Bearer {service_role_key}"
        self._timeout = timeout

    def _client(self) -> httpx.Client:
        return httpx.Client(headers=self._headers, timeout=self._timeout)

    def put(self, path: str, data: bytes, content_type: str) -> None:
        with self._client() as client:
            response = client.post(
                f"{self.base}/object/{self.bucket}/{path}",
                content=data,
                headers={
                    "Content-Type": content_type,
                    "x-upsert": "false",
                    "Cache-Control": "private, max-age=0",
                },
            )
        if response.status_code >= 300:
            raise StorageError(f"upload failed with HTTP {response.status_code}")

    def get(self, path: str) -> bytes:
        with self._client() as client:
            response = client.get(f"{self.base}/object/authenticated/{self.bucket}/{path}")
        if response.status_code in (400, 404):
            raise FileNotFoundError(path)
        if response.status_code >= 300:
            raise StorageError(f"download failed with HTTP {response.status_code}")
        return response.content

    def delete(self, path: str) -> None:
        with self._client() as client:
            response = client.request(
                "DELETE", f"{self.base}/object/{self.bucket}", json={"prefixes": [path]}
            )
        if response.status_code >= 300:
            raise StorageError(f"delete failed with HTTP {response.status_code}")


class StorageError(RuntimeError):
    pass


def build_storage(settings: Settings) -> StorageBackend:
    if settings.storage_backend == "supabase":
        return SupabaseStorage(
            settings.supabase_url or "",
            settings.supabase_service_role_key or "",
            settings.storage_bucket,
        )
    return LocalStorage(settings.local_storage_dir, settings.storage_bucket)


def storage() -> StorageBackend:
    return current_app.extensions["storage"]  # type: ignore[no-any-return]


def save(upload: Upload, path: str) -> None:
    try:
        storage().put(path, upload.data, upload.mime_type)
    except (StorageError, httpx.HTTPError, OSError) as exc:
        current_app.logger.error("storage_put_failed", extra={"error": str(exc)})
        raise ServiceUnavailableError(
            "The file could not be stored. Please try again in a moment.",
            code="storage_unavailable",
        ) from exc


def load(path: str) -> bytes:
    try:
        return storage().get(path)
    except FileNotFoundError:
        raise
    except (StorageError, httpx.HTTPError, OSError) as exc:
        current_app.logger.error("storage_get_failed", extra={"error": str(exc)})
        raise ServiceUnavailableError(
            "The file could not be fetched. Please try again in a moment.",
            code="storage_unavailable",
        ) from exc


def discard(paths: list[str]) -> None:
    """Best-effort removal of objects written before a failed database transaction."""
    for path in paths:
        try:
            storage().delete(path)
        except Exception:
            current_app.logger.warning("storage_cleanup_failed", extra={"path": path})
