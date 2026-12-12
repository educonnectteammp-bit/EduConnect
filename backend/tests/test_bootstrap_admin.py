"""First-administrator bootstrap for a new production database (A-141)."""

from __future__ import annotations

import pytest

from tasks.bootstrap_admin import BootstrapError, bootstrap
from tests.support.db import SeededDatabase
from tests.support.fake_auth import FakeAuthProvider


def test_validates_input_before_touching_anything() -> None:
    provider = FakeAuthProvider()
    with pytest.raises(BootstrapError, match="email"):
        bootstrap(None, provider, email="nope", name="X", super_admin=True)  # type: ignore[arg-type]
    with pytest.raises(BootstrapError, match="--college and --code"):
        bootstrap(None, provider, email="a@b.org", name="X", super_admin=False)  # type: ignore[arg-type]
    with pytest.raises(BootstrapError, match="--code"):
        bootstrap(
            None,  # type: ignore[arg-type]
            provider,
            email="a@b.org",
            name="X",
            super_admin=False,
            college="College",
            code="bad code!",
        )
    assert provider.calls == []


@pytest.mark.database
def test_creates_college_and_admin_once_without_a_password(seeded_db: SeededDatabase) -> None:
    provider = FakeAuthProvider()
    with seeded_db.connect() as conn:
        kwargs = {
            "email": "Office@New-College.example",
            "name": "Office Superintendent",
            "super_admin": False,
            "college": "New College of Engineering",
            "code": "nce",
            "city": "Sangli",
        }
        first = bootstrap(conn, provider, **kwargs)  # type: ignore[arg-type]
        again = bootstrap(conn, provider, **kwargs)  # type: ignore[arg-type]
        row = conn.execute(
            """
            select p.role, p.email, i.code, i.name, a.designation is null,
                   (select count(*) from public.audit_logs where action = 'admin.bootstrap')
            from public.profiles p
            join public.institutions i on i.id = p.institution_id
            join public.admin_users a on a.profile_id = p.id
            where p.id = %s
            """,
            (first["user_id"],),
        ).fetchone()
        with pytest.raises(BootstrapError, match="refusing"):
            bootstrap(conn, provider, email=kwargs["email"], name="X", super_admin=True)
        conn.rollback()  # keep the shared database unchanged
    assert again == first
    assert row == (
        "COLLEGE_ADMIN",
        "office@new-college.example",
        "NCE",
        "New College of Engineering",
        True,
        2,
    )
    assert provider.calls.count("admin_create_user") == 1
    assert provider.users["office@new-college.example"].password is None
