"""Migration rollback and repeatability: up -> down -> up leaves an identical schema,
failed migrations leave nothing behind, and production cannot be rolled back."""

from __future__ import annotations

import dataclasses
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest

from config import Settings
from database.migrate import (
    MIGRATIONS_DIR,
    MigrationError,
    applied_versions,
    discover,
    downgrade,
    upgrade,
)
from tests.conftest import make_settings
from tests.support.db import create_empty_database, drop_database, with_database

quiet = {"out": lambda _msg: None}

# Everything the migrations create, rendered as comparable text.
FINGERPRINT_SQL = """
select 'column ' || table_name || '.' || column_name || ' ' || data_type || ' '
       || is_nullable || ' ' || coalesce(column_default, '')
from information_schema.columns where table_schema in ('public', 'private')
union all
select 'constraint ' || conrelid::regclass || ' ' || pg_get_constraintdef(oid)
from pg_constraint where connamespace in ('public'::regnamespace, 'private'::regnamespace)
union all
select 'index ' || indexdef from pg_indexes where schemaname = 'public'
union all
select 'policy ' || tablename || '.' || policyname || ' ' || coalesce(qual, '')
from pg_policies where schemaname = 'public'
union all
select 'function ' || p.oid::regprocedure || ' ' || md5(p.prosrc)
from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
union all
select 'trigger ' || tgrelid::regclass || ' ' || tgname
from pg_trigger where not tgisinternal
union all
select 'rls ' || relname || ' ' || relrowsecurity
from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
union all
select 'grant ' || table_name || ' ' || grantee || ' ' || privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'authenticated')
order by 1
"""


def fingerprint(url: str) -> list[str]:
    with psycopg.connect(url) as conn:
        return [r[0] for r in conn.execute(FINGERPRINT_SQL).fetchall()]


def object_counts(url: str) -> tuple[int, int, int]:
    with psycopg.connect(url) as conn:
        row = conn.execute(
            """
            select (select count(*) from pg_tables where schemaname = 'public'
                      and tablename <> 'schema_migrations'),
                   (select count(*) from pg_proc where pronamespace = 'public'::regnamespace),
                   (select count(*) from pg_namespace where nspname = 'private')
            """
        ).fetchone()
    assert row is not None
    return row


@pytest.fixture
def empty_db(pg_server_url: str) -> Iterator[Settings]:
    name = create_empty_database(pg_server_url, "educonnect_mig")
    yield make_settings(DATABASE_URL=with_database(pg_server_url, name), DB_SSLMODE="disable")
    drop_database(pg_server_url, name)


def _write(directory: Path, name: str, sql: str) -> None:
    (directory / name).write_text(sql, encoding="utf-8")


# ----------------------------------------------------------------- file checks


def test_every_repository_migration_has_a_rollback() -> None:
    migrations = discover(MIGRATIONS_DIR, require_down=True)
    assert len(migrations) >= 12
    assert all(m.down_path is not None for m in migrations)


def test_orphan_or_mismatched_rollback_files_are_rejected(tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql", "select 1;")
    _write(tmp_path, "0002_b.down.sql", "select 1;")
    with pytest.raises(MigrationError, match="without a migration"):
        discover(tmp_path)
    (tmp_path / "0002_b.down.sql").unlink()
    _write(tmp_path, "0001_other.down.sql", "select 1;")
    with pytest.raises(MigrationError, match="does not match"):
        discover(tmp_path)


def test_missing_rollback_detected_when_required(tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql", "select 1;")
    with pytest.raises(MigrationError, match=r"no 0001_a\.down\.sql"):
        discover(tmp_path, require_down=True)


def test_rollback_refused_in_production() -> None:
    production = dataclasses.replace(make_settings(), app_env="production")
    with pytest.raises(MigrationError, match="production"):
        downgrade(production, steps=1, **quiet)


# ------------------------------------------------------------ real database


@pytest.mark.database
def test_full_up_down_up_is_repeatable(empty_db: Settings) -> None:
    url = empty_db.database_url or ""
    applied = upgrade(empty_db, **quiet)
    assert len(applied) == len(discover())
    assert upgrade(empty_db, **quiet) == []  # idempotent
    first = fingerprint(url)
    # 38 domain tables + user_sessions + profile_permissions + 3 attendance tables (0014)
    # + fee_adjustments, fee_receipt_counters, fee_notification_events (0015)
    # + examination_types, grading_schemes, grading_bands, mark_sheets, mark_changes,
    #   result_publications (0016)
    # - document_submissions + form_targets, form_submissions, form_submission_events,
    #   documents, announcement_attachments, announcement_reads, document_access_logs,
    #   reminder_runs (0017)
    # - notification_rules + notification_trigger_settings, notification_deliveries,
    #   webhook_events (0018)
    # + contact_change_requests (0019)
    # + feedback_query_events (0020)
    # + push_devices (0021)
    # + signup_requests, student_link_codes, parent_link_requests, link_code_failures (0022)
    # + email_verification_reminders (0023)
    # + enrollment_requests (0025)
    # + feedback_query_attachments (0029)
    # + guardian_removal_requests (0031)
    assert object_counts(url)[0] == 80

    rolled_back = downgrade(empty_db, to_version="0000", **quiet)
    assert rolled_back == sorted(applied, reverse=True)
    assert object_counts(url) == (0, 0, 0)  # nothing left behind
    with psycopg.connect(url) as conn:
        assert applied_versions(conn) == {}

    assert upgrade(empty_db, **quiet) == applied
    assert fingerprint(url) == first  # identical schema the second time


@pytest.mark.database
def test_step_by_step_rollback_and_reapply(empty_db: Settings) -> None:
    url = empty_db.database_url or ""
    upgrade(empty_db, **quiet)
    latest = discover()[-1].version
    assert downgrade(empty_db, steps=1, **quiet) == [latest]
    with psycopg.connect(url) as conn:
        assert latest not in applied_versions(conn)
    assert upgrade(empty_db, **quiet) == [latest]
    # Rolling back to before the RLS migration (0012) removes every policy; tables remain.
    downgrade(empty_db, to_version="0011", **quiet)
    with psycopg.connect(url) as conn:
        versions = applied_versions(conn)
        assert "0012" not in versions
        assert "0011" in versions
        assert conn.execute(
            "select count(*) from pg_policies where schemaname = 'public'"
        ).fetchone() == (0,)
    upgrade(empty_db, **quiet)
    # Rolling back each migration one at a time also works.
    for _ in discover():
        downgrade(empty_db, steps=1, **quiet)
    assert object_counts(url) == (0, 0, 0)
    assert downgrade(empty_db, steps=1, **quiet) == []  # nothing left to roll back


@pytest.mark.database
def test_rollback_of_data_tables_with_rows(empty_db: Settings) -> None:
    """Rolling back works with seeded data present (development reset)."""
    from database.seed import seed
    from tests.support.db import TEST_PASSWORD
    from tests.support.fake_auth import FakeAuthProvider

    upgrade(empty_db, **quiet)
    with psycopg.connect(empty_db.database_url or "") as conn:
        seed(conn, FakeAuthProvider(), TEST_PASSWORD)
    downgrade(empty_db, to_version="0000", **quiet)
    assert object_counts(empty_db.database_url or "") == (0, 0, 0)


@pytest.mark.database
def test_failed_migration_is_rolled_back_completely(empty_db: Settings, tmp_path: Path) -> None:
    _write(tmp_path, "0001_ok.sql", "create table public.ok_table (id int);")
    _write(
        tmp_path,
        "0002_broken.sql",
        "create table public.half_done (id int);\ninsert into public.missing_table values (1);",
    )
    with pytest.raises(psycopg.errors.UndefinedTable):
        upgrade(empty_db, directory=tmp_path, **quiet)
    url = empty_db.database_url or ""
    with psycopg.connect(url) as conn:
        assert applied_versions(conn).keys() == {"0001"}
        assert conn.execute("select to_regclass('public.half_done')").fetchone() == (None,)
        assert conn.execute("select to_regclass('public.ok_table')").fetchone() is not None

    # After fixing the file, the run continues where it stopped.
    _write(tmp_path, "0002_broken.sql", "create table public.half_done (id int);")
    assert upgrade(empty_db, directory=tmp_path, **quiet) == ["0002"]


@pytest.mark.database
def test_failed_rollback_changes_nothing(empty_db: Settings, tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql", "create table public.keep_me (id int);")
    _write(tmp_path, "0001_a.down.sql", "drop table public.keep_me;\nselect 1 / 0;")
    upgrade(empty_db, directory=tmp_path, **quiet)
    with pytest.raises(psycopg.errors.DivisionByZero):
        downgrade(empty_db, steps=1, directory=tmp_path, **quiet)
    with psycopg.connect(empty_db.database_url or "") as conn:
        assert conn.execute("select to_regclass('public.keep_me') is not null").fetchone() == (
            True,
        )
        assert applied_versions(conn).keys() == {"0001"}


@pytest.mark.database
def test_rollback_requires_rollback_file(empty_db: Settings, tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql", "create table public.no_down (id int);")
    upgrade(empty_db, directory=tmp_path, **quiet)
    with pytest.raises(MigrationError, match="no rollback file"):
        downgrade(empty_db, steps=1, directory=tmp_path, **quiet)
