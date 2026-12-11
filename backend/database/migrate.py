"""Minimal SQL migration runner for Supabase Postgres, with rollback.

Each migration is a pair of plain SQL files in backend/database/migrations:

    NNNN_short_name.sql        applied by ``up``
    NNNN_short_name.down.sql   applied by ``down`` (undoes the migration)

Each file runs in its own transaction, so a failing migration leaves no partial
changes. Applied versions are recorded in ``public.schema_migrations`` with a
SHA-256 checksum; editing an applied migration is refused (add a new one
instead). A Postgres advisory lock stops two deploys migrating at once.

Usage (from backend/):
    python -m database.migrate status
    python -m database.migrate up
    python -m database.migrate down            # roll back the latest migration
    python -m database.migrate down --to 0001  # roll back everything after 0001
    python -m database.migrate down --to 0000  # roll back everything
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
DOWN_PATTERN = re.compile(r"^(?P<version>\d{4})_(?P<name>[a-z0-9_]+)\.down\.sql$")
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

Output = Callable[[str], object]


class MigrationError(RuntimeError):
    pass


@dataclass(frozen=True)
class Migration:
    version: str
    name: str
    path: Path
    checksum: str
    down_path: Path | None = None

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


def discover(directory: Path = MIGRATIONS_DIR, *, require_down: bool = False) -> list[Migration]:
    ups: dict[str, Path] = {}
    downs: dict[str, Path] = {}
    for path in sorted(directory.glob("*.sql")):
        down = DOWN_PATTERN.match(path.name)
        if down:
            downs[down["version"]] = path
            continue
        match = FILENAME_PATTERN.match(path.name)
        if not match:
            raise MigrationError(
                f"Bad migration filename {path.name!r}; expected NNNN_lowercase_name.sql"
            )
        version = match["version"]
        if version in ups:
            raise MigrationError(
                f"Duplicate migration version {version}: {ups[version].name}, {path.name}"
            )
        ups[version] = path

    orphans = sorted(set(downs) - set(ups))
    if orphans:
        raise MigrationError(f"Rollback file without a migration: version(s) {', '.join(orphans)}")

    migrations: list[Migration] = []
    for version in sorted(ups):
        path = ups[version]
        name = FILENAME_PATTERN.match(path.name)["name"]  # type: ignore[index]
        down_path = downs.get(version)
        if require_down and down_path is None:
            raise MigrationError(f"Migration {path.name} has no {version}_{name}.down.sql")
        if down_path is not None and DOWN_PATTERN.match(down_path.name)["name"] != name:  # type: ignore[index]
            raise MigrationError(f"Rollback file {down_path.name} does not match {path.name}")
        migrations.append(
            Migration(version, name, path, checksum_of(path.read_text(encoding="utf-8")), down_path)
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


def applied_versions(conn: psycopg.Connection) -> dict[str, str]:
    with conn.cursor() as cur:
        cur.execute("select to_regclass('public.schema_migrations') is not null")
        row = cur.fetchone()
        if not row or not row[0]:
            return {}
        cur.execute("select version, checksum from public.schema_migrations")
        return dict(cur.fetchall())


class _Locked:
    """Hold the migration advisory lock for the duration of a with-block."""

    def __init__(self, conn: psycopg.Connection) -> None:
        self.conn = conn

    def __enter__(self) -> psycopg.Connection:
        with self.conn.cursor() as cur:
            cur.execute("select pg_advisory_lock(%s)", (ADVISORY_LOCK_KEY,))
        return self.conn

    def __exit__(self, *exc: object) -> None:
        with self.conn.cursor() as cur:
            cur.execute("select pg_advisory_unlock(%s)", (ADVISORY_LOCK_KEY,))


def status(settings: Settings) -> MigrationStatus:
    with _connect(settings) as conn:
        return plan(discover(), applied_versions(conn))


def upgrade(
    settings: Settings, *, out: Output = print, directory: Path = MIGRATIONS_DIR
) -> list[str]:
    applied_now: list[str] = []
    with _connect(settings) as raw, _Locked(raw) as conn:
        with conn.transaction(), conn.cursor() as cur:
            cur.execute(CREATE_TABLE_SQL)
        result = plan(discover(directory), applied_versions(conn))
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
    return applied_now


def downgrade(
    settings: Settings,
    *,
    to_version: str | None = None,
    steps: int = 1,
    out: Output = print,
    directory: Path = MIGRATIONS_DIR,
) -> list[str]:
    """Roll back applied migrations, newest first.

    ``to_version`` keeps that version applied and removes everything after it
    ("0000" removes all). Otherwise ``steps`` migrations are rolled back.
    """
    if settings.is_production:
        raise MigrationError("Refusing to roll back a production database from the CLI.")
    rolled_back: list[str] = []
    with _connect(settings) as raw, _Locked(raw) as conn:
        available = {m.version: m for m in discover(directory)}
        applied = sorted(applied_versions(conn), reverse=True)
        plan(list(available.values()), applied_versions(conn))  # checksum safety
        if to_version is not None:
            targets = [v for v in applied if v > to_version]
        else:
            targets = applied[: max(0, steps)]
        if not targets:
            out("Nothing to roll back.")
        for version in targets:
            migration = available[version]
            if migration.down_path is None:
                raise MigrationError(f"{migration.filename} has no rollback file; stopping.")
            out(f"Rolling back {migration.filename} ...")
            with conn.transaction(), conn.cursor() as cur:
                cur.execute(migration.down_path.read_text(encoding="utf-8"))  # type: ignore[arg-type]
                cur.execute("delete from public.schema_migrations where version = %s", (version,))
            rolled_back.append(version)
    return rolled_back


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
    (directory / f"{next_version}_{slug}.down.sql").write_text(
        f"-- {next_version}_{slug} (rollback)\n-- Undo everything the migration created.\n\n",
        encoding="utf-8",
    )
    return path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m database.migrate")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("status", help="show applied and pending migrations")
    sub.add_parser("up", help="apply all pending migrations")
    down = sub.add_parser("down", help="roll back migrations (never in production)")
    group = down.add_mutually_exclusive_group()
    group.add_argument("--steps", type=int, default=1, help="how many to roll back (default 1)")
    group.add_argument("--to", dest="to_version", help="keep this version, roll back later ones")
    new = sub.add_parser("new", help="create an empty migration + rollback file")
    new.add_argument("name")
    args = parser.parse_args(argv)

    try:
        if args.command == "new":
            print(f"Created {new_migration(args.name)} (+ .down.sql)")
            return 0
        settings = load_settings()
        if args.command == "status":
            result = status(settings)
            print(f"Applied: {', '.join(result.applied) or 'none'}")
            print(f"Pending: {', '.join(m.filename for m in result.pending) or 'none'}")
            return 0
        if args.command == "down":
            done = downgrade(settings, to_version=args.to_version, steps=args.steps)
            print(f"Rolled back {len(done)} migration(s).")
            return 0
        applied = upgrade(settings)
        print(f"Applied {len(applied)} migration(s).")
        return 0
    except (MigrationError, psycopg.Error) as exc:
        print(f"Migration failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
