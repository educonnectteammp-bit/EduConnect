"""Role -> permission map and the deny-by-default route rule."""

from __future__ import annotations

from app import create_app
from services.permissions import (
    Permission,
    Role,
    can_sign_in_to,
    permissions_for,
)
from tests.conftest import make_settings
from tests.support.fake_auth import FakeAuthProvider


def test_super_admin_has_everything() -> None:
    assert permissions_for("SUPER_ADMIN") == frozenset(Permission)


def test_college_admin_cannot_manage_platform_or_admins() -> None:
    perms = permissions_for("COLLEGE_ADMIN")
    assert Permission.USERS_MANAGE in perms
    assert Permission.INSTITUTIONS_MANAGE not in perms
    assert Permission.USERS_MANAGE_ADMINS not in perms


def test_teacher_cannot_manage_users_fees_or_publish_marks() -> None:
    perms = permissions_for("TEACHER")
    assert Permission.ATTENDANCE_MARK in perms
    assert Permission.MARKS_ENTER in perms
    for forbidden in (
        Permission.USERS_READ,
        Permission.USERS_MANAGE,
        Permission.FEES_READ,
        Permission.FEES_MANAGE,
        Permission.MARKS_PUBLISH,
        Permission.AUDIT_READ,
    ):
        assert forbidden not in perms


def test_students_and_parents_are_read_only_learners() -> None:
    for role in ("STUDENT", "PARENT"):
        perms = permissions_for(role)
        assert Permission.FEEDBACK_CREATE in perms
        assert not any(
            p.value.endswith((".manage", ".mark", ".enter", ".publish", ".respond")) for p in perms
        )


def test_unknown_role_has_no_permissions() -> None:
    assert permissions_for("ROOT") == frozenset()


def test_app_role_matrix() -> None:
    assert can_sign_in_to(Role.TEACHER, "staff")
    assert can_sign_in_to(Role.PARENT, "portal")
    assert not can_sign_in_to(Role.STUDENT, "staff")
    assert not can_sign_in_to(Role.COLLEGE_ADMIN, "portal")
    assert not can_sign_in_to("ROOT", "staff")
    assert not can_sign_in_to(Role.TEACHER, "unknown-app")


def test_route_without_access_declaration_is_refused() -> None:
    """A view that forgets @public/@require_auth must not be reachable."""
    provider = FakeAuthProvider()
    application = create_app(
        make_settings(), auth_provider=provider, token_verifier=provider.verifier()
    )

    def forgotten():  # type: ignore[no-untyped-def]
        return {"leak": True}

    # An endpoint inside the API blueprint ("api_v1.") with no access declaration.
    application.add_url_rule("/api/v1/forgotten", endpoint="api_v1.forgotten", view_func=forgotten)

    client = application.test_client()
    response = client.get("/api/v1/forgotten")
    assert response.status_code == 403
    assert "leak" not in response.get_data(as_text=True)
    assert client.get("/api/v1/health").status_code == 200
