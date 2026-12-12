"""Development seed script: safe defaults, no hardcoded accounts, idempotent."""

from __future__ import annotations

import re

import pytest

from database import seed as seed_module
from database.seed import SeedError, _validate_password, seed
from tests.support.db import TEST_PASSWORD, SeededDatabase
from tests.support.fake_auth import FakeAuthProvider


@pytest.mark.parametrize("password", [None, "", "short1", "onlyletters", "12345678901"])
def test_seed_requires_a_strong_password_from_the_environment(password: str | None) -> None:
    with pytest.raises(SeedError):
        _validate_password(password)


def test_seed_cli_refuses_production(monkeypatch: pytest.MonkeyPatch, capsys) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("APP_ENV", "production")
    assert seed_module.main([]) == 2
    assert "production" in capsys.readouterr().err.lower()


def test_seed_cli_needs_supabase_auth(monkeypatch: pytest.MonkeyPatch, capsys) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("DATABASE_URL", "postgresql://u@127.0.0.1:1/x")
    for name in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"):
        monkeypatch.delenv(name, raising=False)
    assert seed_module.main([]) == 2
    assert "Supabase Auth is not configured" in capsys.readouterr().err


def test_no_credentials_in_seed_source() -> None:
    """Passwords come from SEED_USER_PASSWORD only; none is written in the code."""
    with open(seed_module.__file__, encoding="utf-8") as handle:
        text = handle.read()
    assert "SEED_USER_PASSWORD" in text
    assert TEST_PASSWORD not in text
    assert not re.search(r"""password\s*[=:]\s*["'][^"']+["']""", text, re.IGNORECASE)


@pytest.mark.database
def test_seed_is_idempotent(seeded_db: SeededDatabase) -> None:
    provider = seeded_db.provider()
    with seeded_db.connect() as conn:
        before = conn.execute(
            "select (select count(*) from public.profiles), "
            "(select count(*) from public.students), "
            "(select count(*) from public.student_parents)"
        ).fetchone()
        result = seed(conn, provider, TEST_PASSWORD)
        after = conn.execute(
            "select (select count(*) from public.profiles), "
            "(select count(*) from public.students), "
            "(select count(*) from public.student_parents)"
        ).fetchone()
    assert before == after == (13, 4, 5)
    assert result.ids == seeded_db.ids.ids
    assert "admin_create_user" not in provider.calls  # existing auth users reused
    assert {email.split("@")[1] for _, email, _ in result.accounts} == {"educonnect.test"}


@pytest.mark.database
def test_seed_detects_profile_and_auth_user_mismatch(seeded_db: SeededDatabase) -> None:
    provider = FakeAuthProvider()  # knows none of the existing users -> new ids
    with pytest.raises(SeedError, match="points at auth user"), seeded_db.connect() as conn:
        seed(conn, provider, TEST_PASSWORD)


def test_extra_students_are_limited_to_the_fictional_list() -> None:
    assert len({name for name, *_ in seed_module.EXTRA_STUDENTS}) == 50
    with pytest.raises(SeedError, match="between 0 and 50"):
        seed_module.seed_extra_students(None, seed_module.SeedResult(), 51)  # type: ignore[arg-type]


@pytest.mark.database
def test_extra_students_are_complete_and_idempotent(seeded_db: SeededDatabase) -> None:
    with seeded_db.connect() as conn:
        result = seed(conn, seeded_db.provider(), TEST_PASSWORD)
        for _ in range(2):  # running twice must not duplicate anything
            seed_module.seed_extra_students(conn, result, 50)
        row = conn.execute(
            """
            select count(distinct s.id), count(distinct se.id), count(distinct sp.parent_id),
                   count(distinct (se.division_id, se.roll_no)), count(s.profile_id),
                   count(distinct sf.id)
            from public.students s
            join public.student_enrollments se on se.student_id = s.id
            join public.student_parents sp on sp.student_id = s.id and sp.is_primary
            left join public.student_fees sf on sf.student_id = s.id
            where s.enrollment_no between '2501101' and '2501150'
            """
        ).fetchone()
        clashes = conn.execute(
            "select count(*) from (select division_id, semester_id, roll_no "
            "from public.student_enrollments group by 1, 2, 3 having count(*) > 1) d"
        ).fetchone()
        conn.rollback()  # keep the shared seeded database unchanged for other tests
    assert row is not None
    assert row[:5] == (50, 50, 50, 50, 0)  # no logins created
    assert row[5] in (0, 50)  # tuition is added only where the activity data exists
    assert clashes == (0,)
