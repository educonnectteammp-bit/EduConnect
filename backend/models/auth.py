"""The authenticated caller, as loaded from the database for each request."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from services.permissions import Permission, Role


@dataclass(frozen=True)
class CurrentUser:
    profile_id: str
    session_id: str
    role: Role
    institution_id: str | None
    email: str
    full_name: str
    permissions: frozenset[Permission]
    access_token: str
    # Role records linked to the profile (at most one is set).
    teacher_id: str | None = None
    student_id: str | None = None
    parent_id: str | None = None
    # A self sign-up account the college has not approved yet (design v3): it may use
    # only views declared with require_auth(pending_ok=True).
    pending: bool = False

    @property
    def is_super_admin(self) -> bool:
        return self.role is Role.SUPER_ADMIN

    @property
    def is_admin(self) -> bool:
        return self.role in (Role.SUPER_ADMIN, Role.COLLEGE_ADMIN)

    def has(self, permission: Permission) -> bool:
        return permission in self.permissions

    def audit_actor(self) -> dict[str, Any]:
        return {"profile_id": self.profile_id, "role": self.role.value}
