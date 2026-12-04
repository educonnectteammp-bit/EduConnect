"""Minimal, dependency-free SQL migration runner for Supabase Postgres.

Migrations are plain SQL files in backend/database/migrations named
``NNNN_short_name.sql`` (four-digit version). Each file runs in its own
transaction and is recorded in ``public.schema_migrations`` with a SHA-256
checksum. Editing a file that was already applied is refused: add a new
migration instead. A Postgres advisory lock stops two deploys migrating at once.

Usage (from backend/):
    python -m database.migrate status
    python -m database.migrate up
    python -m database.migrate new add_profiles
"""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import psycopg

from config import Settings, load_settings
from database.connection import connection_kwargs

MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations"
FILENAME_PATTERN = re.compile(r"^(?P<version>\d{4})_(?P<name>[a-z0-9_]+)\.sql$")
ADVISORY_LOCK_KEY = 7_420_001  # arbitrary, constant per project

CREATE_TABLE_SQL = """
create table if not exists public.schema_migrations (
    version    text primary key,
    name       text not null,
    checksum   text not null,
    applied_at timestamptz not null default now()
);
alter table public.schema_migrations enable row level security;
"""


class MigrationError(RuntimeError):
    pass


@dataclass(frozen=True)
class Migration:
    version: str
    name: str
    path: Path
    checksum: str

    @property
    def filename(self) -> str:
        return self.path.name


@dataclass(frozen=True)
class MigrationStatus:
    applied: list[str]
    pending: list[Migration]


def checksum_of(text: str) -> str:
    # Normalise line endings so Windows and Linux checkouts agree.
    return hashlib.sha256(text.replace("\r\n", "\n").encode("utf-8")).hexdigest()


def discover(directory: Path = MIGRATIONS_DIR) -> list[Migration]:
    migrations: list[Migration] = []
    seen: dict[str, str] = {}
    for path in sorted(directory.glob("*.sql")):
        match = FILENAME_PATTERN.match(path.name)
        if not match:
            raise MigrationError(
                f"Bad migration filename {path.name!r}; expected NNNN_lowercase_name.sql"
            )
        version = match["version"]
        if version in seen:
            raise MigrationError(
                f"Duplicate migration version {version}: {seen[version]}, {path.name}"
            )
        seen[version] = path.name
        migrations.append(
            Migration(version, match["name"], path, checksum_of(path.read_text(encoding="utf-8")))
        )
    return migrations


def plan(available: list[Migration], applied: dict[str, str]) -> MigrationStatus:
    """Compare files with the applied versions -> checksum map; refuse edited files."""
    by_version = {m.version: m for m in available}
    for version, checksum in applied.items():
        migration = by_version.get(version)
        if migration is None:
            raise MigrationError(f"Applied migration {version} is missing from {MIGRATIONS_DIR}")
        if migration.checksum != checksum:
            raise MigrationError(
                f"Migration {migration.filename} was edited after it was applied. "
                "Create a new migration instead of changing an applied one."
            )
    pending = [m for m in available if m.version not in applied]
    if applied and pending and pending[0].version < max(applied):
        raise MigrationError(
            f"Migration {pending[0].filename} is older than the latest applied version "
            f"{max(applied)}; renumber it."
        )
    return MigrationStatus(applied=sorted(applied), pending=pending)


def _connect(settings: Settings) -> psycopg.Connection:
    if not settings.database_url:
        raise MigrationError("DATABASE_URL is not set (see backend/.env.example)")
    return psycopg.connect(settings.database_url, autocommit=True, **connection_kwargs(settings))


def _applied(conn: psycopg.Connection) -> dict[str, str]:
    with conn.cursor() as cur:
        cur.execute("select to_regclass('public.schema_migrations') is not null")
        row = cur.fetchone()
        if not row or not row[0]:
            return {}
        cur.execute("select version, checksum from public.schema_migrations")
        return dict(cur.fetchall())


def status(settings: Settings) -> MigrationStatus:
    with _connect(settings) as conn:
        return plan(discover(), _applied(conn))


def upgrade(settings: Settings, *, out: Callable[[str], object] = print) -> list[str]:
    applied_now: list[str] = []
    with _connect(settings) as conn:
        with conn.cursor() as cur:
            cur.execute("select pg_advisory_lock(%s)", (ADVISORY_LOCK_KEY,))
        try:
            with conn.transaction(), conn.cursor() as cur:
                cur.execute(CREATE_TABLE_SQL)
            result = plan(discover(), _applied(conn))
            if not result.pending:
                out("Database is up to date.")
            for migration in result.pending:
                sql = migration.path.read_text(encoding="utf-8")
                out(f"Applying {migration.filename} ...")
                with conn.transaction(), conn.cursor() as cur:
                    cur.execute(sql)  # type: ignore[arg-type]  (trusted repository file)
                    cur.execute(
                        "insert into public.schema_migrations (version, name, checksum) "
                        "values (%s, %s, %s)",
                        (migration.version, migration.name, migration.checksum),
                    )
                applied_now.append(migration.version)
        finally:
            with conn.cursor() as cur:
                cur.execute("select pg_advisory_unlock(%s)", (ADVISORY_LOCK_KEY,))
    return applied_now


def new_migration(name: str, directory: Path = MIGRATIONS_DIR) -> Path:
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    if not slug:
        raise MigrationError("Migration name must contain letters or digits")
    existing = discover(directory)
    next_version = f"{(int(existing[-1].version) + 1 if existing else 1):04d}"
    path = directory / f"{next_version}_{slug}.sql"
    path.write_text(
        f"-- {next_version}_{slug}\n-- Describe what this migration does.\n\n", encoding="utf-8"
    )
    return path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m database.migrate")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("status", help="show applied and pending migrations")
    sub.add_parser("up", help="apply all pending migrations")
    new = sub.add_parser("new", help="create an empty migration file")
    new.add_argument("name")
    args = parser.parse_args(argv)

    try:
        if args.command == "new":
            print(f"Created {new_migration(args.name)}")
            return 0
        settings = load_settings()
        if args.command == "status":
            result = status(settings)
            print(f"Applied: {', '.join(result.applied) or 'none'}")
            print(f"Pending: {', '.join(m.filename for m in result.pending) or 'none'}")
            return 0
        applied = upgrade(settings)
        print(f"Applied {len(applied)} migration(s).")
        return 0
    except (MigrationError, psycopg.Error) as exc:
        print(f"Migration failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
