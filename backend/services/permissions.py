"""Roles and permissions.

Two layers decide every request:

1. Permission: may this role perform this kind of action at all?
   (e.g. TEACHER has attendance.mark, PARENT does not)
2. Scope: may this user touch this particular record?
   (see services/scope.py: institution, assigned divisions/subjects, own record,
   linked children)

The map is the single source of truth. The frontends receive the caller's
permission list from GET /me to decide what to show, but the API re-checks
everything; hiding a button is never the protection.
"""

from __future__ import annotations

from collections.abc import Iterable
from enum import StrEnum


class Role(StrEnum):
    SUPER_ADMIN = "SUPER_ADMIN"
    COLLEGE_ADMIN = "COLLEGE_ADMIN"
    TEACHER = "TEACHER"
    STUDENT = "STUDENT"
    PARENT = "PARENT"


STAFF_ROLES = frozenset({Role.SUPER_ADMIN, Role.COLLEGE_ADMIN, Role.TEACHER})
PORTAL_ROLES = frozenset({Role.STUDENT, Role.PARENT})
ADMIN_ROLES = frozenset({Role.SUPER_ADMIN, Role.COLLEGE_ADMIN})

# Which frontend each role signs in to.
APP_ROLES: dict[str, frozenset[Role]] = {
    "staff": STAFF_ROLES,
    "portal": PORTAL_ROLES,
    # Phase 12 (ADR-052): the Expo app serves families and teachers; administrators
    # keep the full staff dashboard on the web.
    "mobile": PORTAL_ROLES | {Role.TEACHER},
}


class Permission(StrEnum):
    INSTITUTIONS_READ = "institutions.read"
    INSTITUTIONS_MANAGE = "institutions.manage"
    USERS_READ = "users.read"
    USERS_MANAGE = "users.manage"
    USERS_MANAGE_ADMINS = "users.manage_admins"
    ACADEMICS_READ = "academics.read"
    ACADEMICS_MANAGE = "academics.manage"
    STUDENTS_READ = "students.read"
    STUDENTS_MANAGE = "students.manage"
    TEACHERS_READ = "teachers.read"
    TEACHERS_MANAGE = "teachers.manage"
    PARENTS_READ = "parents.read"
    PARENTS_MANAGE = "parents.manage"
    ATTENDANCE_READ = "attendance.read"
    ATTENDANCE_MARK = "attendance.mark"
    # Correct attendance after the teacher's edit window (ADR-019). Admins have it;
    # it can be granted to a teacher (e.g. head of department).
    ATTENDANCE_CORRECT = "attendance.correct"
    # Examinations, types, schedules, papers and grading schemes; reopening submitted
    # mark sheets and correcting marks with a reason (ADR-026, ADR-028). Admins only.
    EXAMS_MANAGE = "exams.manage"
    MARKS_READ = "marks.read"
    MARKS_ENTER = "marks.enter"
    # Publish and revise results (ADR-029). College administrators only; deliberately
    # not grantable to teachers.
    MARKS_PUBLISH = "marks.publish"
    FEES_READ = "fees.read"
    FEES_MANAGE = "fees.manage"
    # Approve concessions, scholarships and waivers (ADR-024). College administrators
    # only; deliberately not grantable to teachers.
    FEES_ADJUST = "fees.adjust"
    FORMS_READ = "forms.read"
    FORMS_MANAGE = "forms.manage"
    FORMS_SUBMIT = "forms.submit"
    ANNOUNCEMENTS_READ = "announcements.read"
    ANNOUNCEMENTS_MANAGE = "announcements.manage"
    NOTIFICATIONS_READ = "notifications.read"
    NOTIFICATIONS_MANAGE = "notifications.manage"
    FEEDBACK_CREATE = "feedback.create"
    FEEDBACK_READ = "feedback.read"
    FEEDBACK_RESPOND = "feedback.respond"
    AUDIT_READ = "audit.read"
    REPORTS_READ = "reports.read"
    # Decide self sign-up applications and parent link requests (ADR-055). Admins have
    # it; it can be granted to a teacher (for example an office clerk's login).
    SIGNUPS_APPROVE = "signups.approve"
    # EduConnect AI: knowledge sources, on/off, daily limit, usage (S-85, S-93). College
    # administrators only.
    AI_MANAGE = "ai.manage"


P = Permission

_ALL = frozenset(Permission)

# Platform-level powers only the super admin has.
_SUPER_ONLY = frozenset({P.INSTITUTIONS_MANAGE, P.USERS_MANAGE_ADMINS})

_LEARNER = frozenset(
    {
        P.INSTITUTIONS_READ,
        P.ACADEMICS_READ,
        P.STUDENTS_READ,  # own record / linked children only (scope)
        P.ATTENDANCE_READ,
        P.MARKS_READ,  # published results only
        P.FEES_READ,
        P.FORMS_READ,
        P.FORMS_SUBMIT,
        P.ANNOUNCEMENTS_READ,
        P.NOTIFICATIONS_READ,
        P.FEEDBACK_CREATE,
        P.FEEDBACK_READ,
        P.REPORTS_READ,
    }
)

ROLE_PERMISSIONS: dict[Role, frozenset[Permission]] = {
    Role.SUPER_ADMIN: _ALL,
    Role.COLLEGE_ADMIN: _ALL - _SUPER_ONLY,
    Role.TEACHER: frozenset(
        {
            P.INSTITUTIONS_READ,
            P.ACADEMICS_READ,
            P.STUDENTS_READ,  # assigned divisions only (scope)
            P.TEACHERS_READ,
            P.ATTENDANCE_READ,
            P.ATTENDANCE_MARK,  # assigned subjects only (scope)
            P.MARKS_READ,
            P.MARKS_ENTER,  # assigned subjects only (scope)
            P.ANNOUNCEMENTS_READ,
            P.NOTIFICATIONS_READ,
            P.FEEDBACK_READ,  # queries assigned to them
            P.FEEDBACK_RESPOND,
            P.REPORTS_READ,
        }
    ),
    Role.STUDENT: _LEARNER,
    Role.PARENT: _LEARNER,
}


# Extra permissions an administrator may grant one person on top of their role
# (profile_permissions, ADR-013). Anything not listed here is ignored even if a row
# exists, so a grant can never lift a teacher to admin powers.
GRANTABLE_PERMISSIONS: dict[Role, frozenset[Permission]] = {
    Role.SUPER_ADMIN: frozenset(),
    Role.COLLEGE_ADMIN: frozenset(),
    Role.TEACHER: frozenset(
        {
            P.ANNOUNCEMENTS_MANAGE,
            P.ATTENDANCE_CORRECT,
            P.FORMS_READ,
            P.FORMS_MANAGE,
            P.FEES_READ,
            P.PARENTS_READ,
            P.SIGNUPS_APPROVE,
        }
    ),
    Role.STUDENT: frozenset(),
    Role.PARENT: frozenset(),
}

# What each permission lets a person do, shown on the roles screen.
PERMISSION_DESCRIPTIONS: dict[Permission, str] = {
    P.INSTITUTIONS_READ: "See the institution's details",
    P.INSTITUTIONS_MANAGE: "Create institutions and change their status (platform)",
    P.USERS_READ: "See user accounts",
    P.USERS_MANAGE: "Create, activate and deactivate accounts",
    P.USERS_MANAGE_ADMINS: "Manage college administrator accounts (platform)",
    P.ACADEMICS_READ: "See departments, courses, semesters, divisions and subjects",
    P.ACADEMICS_MANAGE: "Change the academic structure and teacher assignments",
    P.STUDENTS_READ: "See student records within their scope",
    P.STUDENTS_MANAGE: "Add, edit, import and deactivate students",
    P.TEACHERS_READ: "See teacher records",
    P.TEACHERS_MANAGE: "Create and edit teacher records",
    P.PARENTS_READ: "See parent records and guardian links",
    P.PARENTS_MANAGE: "Create parents and link them to students",
    P.ATTENDANCE_READ: "See attendance within their scope",
    P.ATTENDANCE_MARK: "Mark attendance for assigned subjects",
    P.ATTENDANCE_CORRECT: "Correct attendance after the teacher's edit window, with a reason",
    P.EXAMS_MANAGE: "Create examinations, schedules and grading rules; reopen and correct marks",
    P.MARKS_READ: "See marks within their scope",
    P.MARKS_ENTER: "Enter marks for assigned subjects",
    P.MARKS_PUBLISH: "Publish and revise results for students and parents",
    P.FEES_READ: "See fee records within their scope",
    P.FEES_MANAGE: "Create fee structures, assign fees and record payments",
    P.FEES_ADJUST: "Approve concessions, scholarships and waivers, with a reason",
    P.FORMS_READ: "See forms and submissions within their scope",
    P.FORMS_MANAGE: "Create forms and review submissions",
    P.FORMS_SUBMIT: "Fill in assigned forms",
    P.ANNOUNCEMENTS_READ: "Read announcements",
    P.ANNOUNCEMENTS_MANAGE: "Publish announcements",
    P.NOTIFICATIONS_READ: "See their notifications",
    P.NOTIFICATIONS_MANAGE: "Configure notification rules and templates",
    P.FEEDBACK_CREATE: "Send feedback and queries",
    P.FEEDBACK_READ: "Read feedback within their scope",
    P.FEEDBACK_RESPOND: "Respond to feedback",
    P.AUDIT_READ: "Read the audit log",
    P.REPORTS_READ: "See reports within their scope",
    P.SIGNUPS_APPROVE: "Approve or reject sign-up applications and parent link requests",
    P.AI_MANAGE: "Manage EduConnect AI: knowledge sources, on/off, daily limit and usage",
}


def permissions_for(role: str, grants: Iterable[str] = ()) -> frozenset[Permission]:
    """The role's permissions plus any allowed per-person grants."""
    try:
        parsed = Role(role)
    except ValueError:
        return frozenset()
    allowed = GRANTABLE_PERMISSIONS.get(parsed, frozenset())
    extra = {Permission(g) for g in grants if g in allowed}
    return ROLE_PERMISSIONS[parsed] | extra


def can_sign_in_to(role: str, app: str) -> bool:
    try:
        return Role(role) in APP_ROLES.get(app, frozenset())
    except ValueError:
        return False
