from __future__ import annotations

from pathlib import Path

import psycopg
import pytest

from database.migrate import (
    MIGRATIONS_DIR,
    MigrationError,
    checksum_of,
    discover,
    new_migration,
    plan,
    status,
    upgrade,
)
from tests.conftest import make_settings


def _write(directory: Path, name: str, sql: str = "select 1;") -> None:
    (directory / name).write_text(sql, encoding="utf-8")


def test_repository_migrations_are_valid() -> None:
    migrations = discover(MIGRATIONS_DIR)
    assert migrations, "expected at least the baseline migration"
    assert migrations[0].filename == "0001_baseline.sql"
    versions = [m.version for m in migrations]
    assert versions == sorted(versions)


def test_checksum_ignores_line_endings() -> None:
    assert checksum_of("a;\r\nb;\r\n") == checksum_of("a;\nb;\n")


def test_bad_filename_rejected(tmp_path: Path) -> None:
    _write(tmp_path, "1_init.sql")
    with pytest.raises(MigrationError, match="Bad migration filename"):
        discover(tmp_path)


def test_duplicate_version_rejected(tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql")
    _write(tmp_path, "0001_b.sql")
    with pytest.raises(MigrationError, match="Duplicate"):
        discover(tmp_path)


def test_plan_lists_pending_in_order(tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql", "select 1;")
    _write(tmp_path, "0002_b.sql", "select 2;")
    available = discover(tmp_path)
    result = plan(available, {"0001": available[0].checksum})
    assert result.applied == ["0001"]
    assert [m.filename for m in result.pending] == ["0002_b.sql"]


def test_plan_refuses_edited_migration(tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql", "select 1;")
    with pytest.raises(MigrationError, match="edited after it was applied"):
        plan(discover(tmp_path), {"0001": checksum_of("select 999;")})


def test_plan_refuses_missing_applied_file(tmp_path: Path) -> None:
    with pytest.raises(MigrationError, match="missing"):
        plan(discover(tmp_path), {"0001": "abc"})


def test_plan_refuses_out_of_order_migration(tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql", "select 1;")
    _write(tmp_path, "0002_b.sql", "select 2;")
    _write(tmp_path, "0003_c.sql", "select 3;")
    first, _, third = discover(tmp_path)
    with pytest.raises(MigrationError, match="older than the latest applied"):
        plan(discover(tmp_path), {"0001": first.checksum, "0003": third.checksum})


def test_new_migration_numbers_sequentially(tmp_path: Path) -> None:
    _write(tmp_path, "0001_a.sql")
    created = new_migration("Add Student Profiles!", tmp_path)
    assert created.name == "0002_add_student_profiles.sql"


@pytest.mark.database
def test_upgrade_applies_baseline_against_real_postgres(database_url: str) -> None:
    settings = make_settings(DATABASE_URL=database_url, DB_SSLMODE="prefer")

    upgrade(settings, out=lambda _msg: None)
    second_run = upgrade(settings, out=lambda _msg: None)

    assert second_run == []  # idempotent
    result = status(settings)
    assert "0001" in result.applied
    assert result.pending == []
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        cur.execute("select to_regprocedure('public.set_updated_at()') is not null")
        assert cur.fetchone() == (True,)
