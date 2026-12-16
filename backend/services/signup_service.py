"""Self sign-up: create your own account and log in at once; the college approves it
(ADR-055, design v3 in docs/architecture/email-verification-design.md, register §14).

Creating an account (public):
    The person picks a college that takes applications, a role, and gives their
    details with a password (name, mobile number, email and password are required). The
    form is checked first: an email or mobile number that already has an account is
    refused (A-174), a student's admission number, if given, must exist and have no login,
    and a parent's children must exist. Then the person gets a Supabase login whose email
    is not yet confirmed, a `pending` profile and a `signup_requests` row, and is signed
    in (routes/signup.py). The college's approvers get one in-app notice
    "New Account - Email Not Verified". The email is verified later from Account Settings
    (services.email_verification); that never approves anything.

Waiting:
    A pending account can log in but reaches only its own profile, settings, email
    verification, notifications and child link requests (middleware.auth pending_ok).

Deciding (admins, or anyone with signups.approve) — always a person (A-177):
    Approve attaches the login to an existing record (students: always; parents:
    optionally) or creates the record (teachers, new parents) and moves the profile to
    `active` (they are already signed in). Reject marks it `rejected`; Ask for
    more information marks the request `needs_info` with the question; the account stays
    pending and the person answers from the waiting page (POST /me/signup/reply), which
    puts the request back in the queue. Rejected profiles get no session.
"""

from __future__ import annotations

import logging
import re
from datetime import date
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import (
    accounts_service,
    audit_service,
    link_code_service,
    notify,
    student_admin_service,
)
from services.admin_common import db, institution_scope, integrity_error, serialise
from services.permissions import Permission, Role
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.validation import (
    Errors,
    check_new_password,
    choice_field,
    date_field,
    email_field,
    identifier_field,
    phone_field,
    string_field,
    uuid_field,
)

logger = logging.getLogger(__name__)

ROLES = {"student": Role.STUDENT, "parent": Role.PARENT, "teacher": Role.TEACHER}
LANGUAGES = ("en", "mr", "hi")
MAX_CHILDREN_AT_SIGNUP = 4

CREATED_MESSAGE = "Account Created Successfully! Welcome to EduConnect!"
CLOSED_MESSAGE = "This college is not taking applications right now."
NO_STUDENT = (
    "We could not find this admission number at the college. Check it, or ask the college office."
)
STUDENT_HAS_ACCOUNT = (
    "This admission number already has an account. Log in, or use Forgot password."
)
STUDENT_INACTIVE = "This student record is not active. Contact the college office."
TEACHER_HAS_ACCOUNT = "This employee ID already has an account. Log in, or ask the college office."
EMAIL_IN_USE = "This email already has an EduConnect account. Log in, or use Forgot password."
PHONE_IN_USE = (
    "This mobile number already has an EduConnect account. Log in with it, or use your own number."
)


# --------------------------------------------------------------- the college


def _open_college(conn: psycopg.Connection, college_id: str) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, name
            from public.institutions
            where id = %s and signup_enabled and status = 'active' and deleted_at is null
            """,
            (college_id,),
        )
        return cur.fetchone()


def open_colleges() -> list[dict[str, Any]]:
    """Public: colleges taking applications, with departments for the teacher form."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select i.id::text as id, i.name,
                   coalesce(
                       (select json_agg(json_build_object('id', d.id::text, 'name', d.name)
                                        order by lower(d.name))
                        from public.departments d
                        where d.institution_id = i.id and d.deleted_at is null),
                       '[]'::json) as departments
            from public.institutions i
            where i.signup_enabled and i.status = 'active' and i.deleted_at is null
            order by lower(i.name)
            """
        )
        return list(cur.fetchall())


# ---------------------------------------------------------------- validation


def _clean_application(body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    college_id = uuid_field(body, "college_id", errors)
    role_name = choice_field(body, "role", tuple(ROLES), errors)
    email = email_field(body, "email", errors)
    full_name = string_field(body, "full_name", errors, max_length=200)
    phone = phone_field(body, "phone", errors)
    password = string_field(body, "password", errors, max_length=256, strip=False)
    check_new_password(password, "password", errors)
    details: dict[str, Any] = {}
    children: list[dict[str, str]] = []
    if role_name == "student":
        details["enrollment_no"] = identifier_field(body, "enrollment_no", errors, required=False)
        dob = date_field(body, "date_of_birth", errors, required=False)
        if dob is not None and not date(1900, 1, 1) <= date.fromisoformat(dob) <= date.today():
            errors.add("date_of_birth", "Enter your real date of birth.")
        details["date_of_birth"] = dob
    elif role_name == "teacher":
        details["employee_no"] = identifier_field(body, "employee_no", errors, required=False)
        details["department_id"] = uuid_field(body, "department_id", errors, required=False)
        details["designation"] = string_field(
            body, "designation", errors, required=False, max_length=100
        )
        details["qualification"] = string_field(
            body, "qualification", errors, required=False, max_length=200
        )
    elif role_name == "parent":
        details["occupation"] = string_field(
            body, "occupation", errors, required=False, max_length=100
        )
        language = body.get("preferred_language") or "en"
        if language not in LANGUAGES:
            errors.add("preferred_language", "Must be one of: en, mr, hi.")
        details["preferred_language"] = language
        raw = body.get("children") or []
        if not isinstance(raw, list) or len(raw) > MAX_CHILDREN_AT_SIGNUP:
            errors.add("children", f"Add at most {MAX_CHILDREN_AT_SIGNUP} children here.")
        else:
            for item in raw:
                child = link_code_service.clean_child(item, errors)
                if child and child["key"] not in {c["key"] for c in children}:
                    children.append(child)
    errors.raise_if_any()
    return {
        "college_id": college_id,
        "role": ROLES[role_name or "parent"],
        "email": email,
        "full_name": full_name,
        "phone": phone,
        "password": password,
        "details": {k: v for k, v in details.items() if v is not None},
        "children": children,
    }


# -------------------------------------------------------------------- apply


def _approvers(conn: psycopg.Connection, institution: str) -> list[str]:
    rows = conn.execute(
        """
        select p.id::text from public.profiles p
        where p.institution_id = %s and p.deleted_at is null
          and p.status in ('invited', 'active')
          and (p.role = 'COLLEGE_ADMIN'
               or (p.role = 'TEACHER' and exists (
                   select 1 from public.profile_permissions pp
                   where pp.profile_id = p.id and pp.permission = %s)))
        """,
        (institution, Permission.SIGNUPS_APPROVE.value),
    ).fetchall()
    return [r[0] for r in rows]


def notify_approvers(
    conn: psycopg.Connection,
    institution: str,
    *,
    kind: str,
    source_id: str,
    title: str,
    body: str,
    extra: dict[str, Any] | None = None,
    template: str = "signup_received",
) -> None:
    """In-app message to everyone who can decide (no email unless the college opts in).
    The key makes it one message per person and event, however often it is triggered."""
    notify.send(
        conn,
        institution=institution,
        category="account",
        template_code=template,
        recipients=notify.staff(conn, _approvers(conn, institution)),
        key=lambda r: f"{template}:{kind}:{source_id}:{r.key}",
        message=lambda r: (title, body),
        data=lambda r: {"kind": kind, "request_id": source_id, **(extra or {})},
        source_type=kind,
        source_id=source_id,
        created_by=None,
    )


def notify_person(
    conn: psycopg.Connection,
    institution: str,
    profile_id: str,
    *,
    template: str,
    source_type: str,
    source_id: str,
    title: str,
    body: str,
    created_by: str | None,
) -> None:
    """In-app and (through the notification engine) email to one applicant or parent."""
    notify.send(
        conn,
        institution=institution,
        category="account",
        template_code=template,
        recipients=notify.staff(conn, [profile_id]),
        key=lambda r: f"{template}:{source_id}:{r.key}",
        message=lambda r: (title, body),
        data=lambda r: {"request_id": source_id},
        source_type=source_type,
        source_id=source_id,
        created_by=created_by,
        priority="important",
    )


def _insert_request(
    conn: psycopg.Connection, institution: str, profile_id: str, app: dict[str, Any]
) -> str:
    row = conn.execute(
        """
        insert into public.signup_requests
            (institution_id, profile_id, role, email, full_name, phone, details)
        values (%s, %s, %s, %s, %s, %s, %s)
        returning id::text
        """,
        (
            institution,
            profile_id,
            app["role"].value,
            app["email"],
            app["full_name"],
            app["phone"],
            Jsonb(app["details"]),
        ),
    ).fetchone()
    assert row is not None
    return str(row[0])


def _check_records(
    conn: psycopg.Connection, institution: str, app: dict[str, Any]
) -> list[dict[str, str]]:
    """Check the form against the college's own records before anything is created.
    Returns the children a parent named (as students of the college)."""
    role, details = app["role"], app["details"]
    if role == Role.STUDENT and details.get("enrollment_no"):
        row = conn.execute(
            "select profile_id is not null, status from public.students "
            "where institution_id = %s and lower(enrollment_no) = lower(%s) "
            "and deleted_at is null",
            (institution, details["enrollment_no"]),
        ).fetchone()
        if row is None:
            raise ValidationError(details={"enrollment_no": [NO_STUDENT]})
        if row[0]:
            raise ValidationError(details={"enrollment_no": [STUDENT_HAS_ACCOUNT]})
        if row[1] != "active":
            raise ValidationError(details={"enrollment_no": [STUDENT_INACTIVE]})
    if role == Role.TEACHER:
        department = details.get("department_id")
        if (
            department
            and not conn.execute(
                "select 1 from public.departments where id = %s and institution_id = %s "
                "and deleted_at is null",
                (department, institution),
            ).fetchone()
        ):
            raise ValidationError(
                details={"department_id": ["Choose a department of the college."]}
            )
        if (
            details.get("employee_no")
            and conn.execute(
                "select 1 from public.teachers where institution_id = %s "
                "and lower(employee_no) = lower(%s) and deleted_at is null",
                (institution, details["employee_no"]),
            ).fetchone()
        ):
            raise ValidationError(details={"employee_no": [TEACHER_HAS_ACCOUNT]})
    if role == Role.PARENT:
        return link_code_service.resolve_children(conn, institution, app["children"])
    return []


def _phone_owner(conn: psycopg.Connection, phone: str, own_profile: str | None) -> bool:
    """True when another account already logs in with this mobile number: the same
    matching as login by mobile number (auth_service.resolve_login)."""
    digits = re.sub(r"\D", "", phone)[-10:]
    return (
        conn.execute(
            r"""
            select 1
            from public.profiles p
            left join public.students s on s.profile_id = p.id and s.deleted_at is null
            left join public.parents pa on pa.profile_id = p.id and pa.deleted_at is null
            where p.deleted_at is null and p.id is distinct from %(own)s::uuid
              and %(d)s in (
                right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10),
                right(regexp_replace(coalesce(s.phone, ''), '\D', '', 'g'), 10),
                right(regexp_replace(coalesce(pa.phone, ''), '\D', '', 'g'), 10))
            limit 1
            """,
            {"d": digits, "own": own_profile},
        ).fetchone()
        is not None
    )


def _refuse(conn: psycopg.Connection, institution: str, email: str, field: str) -> None:
    audit_service.record(
        conn,
        "signup.submitted",
        institution_id=institution,
        outcome="denied",
        metadata={"email": email, "reason": f"{field}_in_use"},
    )


def apply(body: dict[str, Any]) -> dict[str, Any]:
    """Create the account. One account per email and per mobile number (A-174): details
    that already belong to an account are refused on the form. A person whose earlier
    application was turned down or sent back (same college) sends the form again with
    the same email, and the newest details replace the earlier ones. The caller signs the
    person in."""
    app = _clean_application(body)
    email: str = app["email"]
    with db().connection() as conn:
        college = _open_college(conn, app["college_id"])
        if college is None:
            raise ValidationError(details={"college_id": [CLOSED_MESSAGE]})
        institution = college["id"]
        existing = conn.execute(
            """
            select p.id::text, p.status, p.institution_id::text
            from public.profiles p
            where lower(p.email) = lower(%(e)s) or p.pending_email = lower(%(e)s)
            """,
            {"e": email},
        ).fetchone()
        retry: str | None = None
        if existing is not None:
            profile_id, status, existing_institution = existing
            if existing_institution == institution and status == "rejected":
                retry = profile_id
            else:
                _refuse(conn, institution, email, "email")
                conn.commit()
                raise ValidationError(details={"email": [EMAIL_IN_USE]})
        if _phone_owner(conn, app["phone"], retry):
            _refuse(conn, institution, email, "phone")
            conn.commit()
            raise ValidationError(details={"phone": [PHONE_IN_USE]})
        children = _check_records(conn, institution, app)

    if retry is None:
        _apply_new(app, college, children)
    else:
        _resubmit(app, college, retry, children)
    return {"message": CREATED_MESSAGE, "email": email}


def _record_submission(
    conn: psycopg.Connection,
    app: dict[str, Any],
    college: dict[str, Any],
    profile_id: str,
    children: list[dict[str, str]],
) -> str:
    institution = college["id"]
    request_id = _insert_request(conn, institution, profile_id, app)
    for child in children:
        link_code_service.insert_request(
            conn,
            institution,
            profile_id,
            child["student_id"],
            child["relationship"],
            child["method"],
        )
    audit_service.record(
        conn,
        "signup.submitted",
        actor_profile_id=profile_id,
        actor_role=app["role"].value,
        institution_id=institution,
        entity_type="signup_request",
        entity_id=request_id,
        metadata={"role": app["role"].value, "children": len(children)},
    )
    role_word = app["role"].value.title()
    notify_approvers(
        conn,
        institution,
        kind="signup_request",
        source_id=request_id,
        title="New Account – Email Not Verified",  # noqa: RUF001 - wording from the spec
        body=f"{app['full_name']} registered as a {role_word} but has not verified their "
        f"email address ({app['email']}). Review the account under Sign-ups.",
        extra={"profile_id": profile_id, "email": app["email"], "role": app["role"].value},
        template="account_email_unverified",
    )
    return request_id


def _apply_new(
    app: dict[str, Any], college: dict[str, Any], children: list[dict[str, str]]
) -> None:
    login = accounts_service.provision_login(app["email"], app["password"], email_confirmed=False)
    try:
        with db().connection() as conn:
            conn.execute(
                """
                insert into public.profiles
                    (id, institution_id, role, email, full_name, phone, status)
                values (%s, %s, %s, %s, %s, %s, 'pending')
                """,
                (
                    login.user_id,
                    college["id"],
                    app["role"].value,
                    login.email,
                    app["full_name"],
                    app["phone"],
                ),
            )
            _record_submission(conn, app, college, login.user_id, children)
    except psycopg.IntegrityError as exc:
        accounts_service.undo_login(login)
        raise integrity_error(exc) from exc
    except Exception:
        accounts_service.undo_login(login)
        raise


def _resubmit(
    app: dict[str, Any], college: dict[str, Any], profile_id: str, children: list[dict[str, str]]
) -> None:
    """A turned-down or sent-back applicant sends the form again: the newest details and
    password replace the earlier ones."""
    accounts_service.set_password(profile_id, app["password"])
    with db().connection() as conn:
        conn.execute(
            "update public.parent_link_requests set status = 'withdrawn' "
            "where parent_profile_id = %s and status = 'pending'",
            (profile_id,),
        )
        conn.execute(
            """
            update public.profiles
            set status = 'pending', role = %s, full_name = %s, phone = %s
            where id = %s and status = 'rejected'
            """,
            (app["role"].value, app["full_name"], app["phone"], profile_id),
        )
        _record_submission(conn, app, college, profile_id, children)


_NAME_WORD = re.compile(r"[^\w]+")


def names_match(typed: str | None, recorded: str | None) -> bool:
    """The name on the form and the college record name the same person: every word of
    the shorter name appears in the other ("Neha Patil" matches "Patil Neha Suresh")."""
    a = {w for w in _NAME_WORD.split((typed or "").lower()) if w}
    b = {w for w in _NAME_WORD.split((recorded or "").lower()) if w}
    if not a or not b:
        return False
    return a <= b or b <= a


def rejection_note(conn: psycopg.Connection, profile_id: str) -> tuple[str, str | None] | None:
    """(status, note) of the latest decided request of a rejected profile."""
    row = conn.execute(
        "select status, review_note from public.signup_requests where profile_id = %s "
        "and status in ('rejected', 'needs_info') order by reviewed_at desc limit 1",
        (profile_id,),
    ).fetchone()
    return (str(row[0]), row[1]) if row else None


# ------------------------------------------------------------- admin queue

_REQUEST_SELECT = """
select r.id::text as id, r.role, r.email, r.full_name, r.phone, r.details, r.status,
       (select p.email_verified_at from public.profiles p where p.id = r.profile_id)
           as email_verified_at,
       r.auto_approved, r.created_at, r.reviewed_at, r.review_note,
       r.applicant_reply, r.replied_at,
       r.profile_id::text as profile_id,
       r.student_id::text as student_id, r.parent_id::text as parent_id,
       r.teacher_id::text as teacher_id,
       rv.full_name as reviewed_by_name,
       (select count(*) from public.parent_link_requests l
         where l.parent_profile_id = r.profile_id and l.status = 'pending') as pending_links,
       count(*) over () as _total
from public.signup_requests r
left join public.profiles rv on rv.id = r.reviewed_by
where r.institution_id = %(institution)s
"""


def _student_matches(
    conn: psycopg.Connection, institution: str, row: dict[str, Any]
) -> list[dict[str, Any]]:
    """Records the admin can attach a student account to: by admission number when one
    was given, otherwise records without a login that share the email, the mobile number
    or the name."""
    details = row["details"] or {}
    enrollment = details.get("enrollment_no")
    digits = re.sub(r"\D", "", row.get("phone") or "")[-10:]
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            r"""
            select s.id::text as id, s.full_name, s.enrollment_no, s.date_of_birth, s.status,
                   s.profile_id is not null as has_login, c.name as course_name
            from public.students s
            join public.courses c on c.id = s.course_id
            where s.institution_id = %(inst)s and s.deleted_at is null
              and case when %(enr)s::text is not null
                       then lower(s.enrollment_no) = lower(%(enr)s)
                       else s.profile_id is null and (
                            lower(coalesce(s.email, '')) = lower(%(email)s)
                            or (%(digits)s <> '' and right(regexp_replace(
                                coalesce(s.phone, ''), '\D', '', 'g'), 10) = %(digits)s)
                            or lower(s.full_name) = lower(%(name)s))
                  end
            order by lower(s.full_name)
            limit 10
            """,
            {
                "inst": institution,
                "enr": enrollment,
                "email": row["email"],
                "digits": digits,
                "name": row["full_name"],
            },
        )
        rows = cur.fetchall()
    dob = details.get("date_of_birth")
    for match in rows:
        recorded = match["date_of_birth"]
        match["date_of_birth_matches"] = (
            None if recorded is None or not dob else recorded.isoformat() == dob
        )
        match["name_matches"] = names_match(row["full_name"], match["full_name"])
    return serialise(rows)  # type: ignore[no-any-return]


def _parent_matches(
    conn: psycopg.Connection, institution: str, email: str, phone: str | None
) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select pa.id::text as id, pa.full_name, pa.email, pa.phone,
                   (select count(*) from public.student_parents sp
                     where sp.parent_id = pa.id) as child_count
            from public.parents pa
            where pa.institution_id = %s and pa.deleted_at is null and pa.profile_id is null
              and (lower(pa.email) = lower(%s) or (%s::text is not null and pa.phone = %s))
            order by lower(pa.full_name)
            limit 10
            """,
            (institution, email, phone, phone),
        )
        return cur.fetchall()


def _teacher_context(
    conn: psycopg.Connection, institution: str, details: dict[str, Any]
) -> dict[str, Any]:
    department = None
    if details.get("department_id"):
        row = conn.execute(
            "select name from public.departments where id = %s and institution_id = %s",
            (details["department_id"], institution),
        ).fetchone()
        department = row[0] if row else None
    taken = conn.execute(
        "select 1 from public.teachers "
        "where institution_id = %s and lower(employee_no) = lower(%s)",
        (institution, details.get("employee_no") or ""),
    ).fetchone()
    return {"department_name": department, "employee_no_taken": taken is not None}


def _decorate(conn: psycopg.Connection, institution: str, row: dict[str, Any]) -> dict[str, Any]:
    details = row["details"] or {}
    row["email_verified"] = row["email_verified_at"] is not None
    if row["role"] == Role.STUDENT and row["status"] == "pending":
        row["student_matches"] = _student_matches(conn, institution, row)
    if row["role"] == Role.PARENT and row["status"] == "pending":
        row["parent_matches"] = _parent_matches(conn, institution, row["email"], row["phone"])
    if row["role"] == Role.TEACHER:
        row.update(_teacher_context(conn, institution, details))
    return serialise(row)  # type: ignore[no-any-return]


def list_requests(
    user: CurrentUser, *, status: str, role: str | None, page: int, page_size: int
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            _REQUEST_SELECT
            + """
              and r.status = %(status)s
              and (%(role)s::text is null or r.role = %(role)s)
            order by r.created_at, r.id
            limit %(limit)s offset %(offset)s
            """,
            {
                "institution": institution,
                "status": status,
                "role": role,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
        total = int(rows[0]["_total"]) if rows else 0
        out = [_decorate(conn, institution, r) for r in rows]
    return out, {"page": page, "page_size": page_size, "total": total}


def _fetch_request(
    conn: psycopg.Connection, institution: str, request_id: str, *, lock: bool = False
) -> dict[str, Any]:
    if lock:
        # Serialise two admins deciding the same request (FOR UPDATE cannot be
        # combined with the window function in the listing query).
        conn.execute(
            "select 1 from public.signup_requests where id = %s and institution_id = %s for update",
            (request_id, institution),
        )
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _REQUEST_SELECT + " and r.id = %(id)s",
            {"institution": institution, "id": request_id},
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Sign-up request not found.")
    return row


def get_request(user: CurrentUser, request_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        return _decorate(conn, institution, _fetch_request(conn, institution, request_id))


def summary(user: CurrentUser) -> dict[str, int]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        row = conn.execute(
            """
            select
              (select count(*) from public.signup_requests
                where institution_id = %(i)s and status = 'pending'),
              -- Every pending account can be decided now (design v3); kept for the badge.
              (select count(*) from public.signup_requests
                where institution_id = %(i)s and status = 'pending'),
              (select count(*) from public.parent_link_requests
                where institution_id = %(i)s and status = 'pending')
            """,
            {"i": institution},
        ).fetchone()
    assert row is not None
    return {"accounts": int(row[0]), "accounts_ready": int(row[1]), "links": int(row[2])}


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    action: str,
    request_id: str,
    **metadata: Any,
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution,
        entity_type="signup_request",
        entity_id=request_id,
        metadata=serialise(metadata) or None,
    )


def _pending(row: dict[str, Any]) -> None:
    if row["status"] != "pending":
        raise ConflictError("This request has already been decided.", code="already_decided")


def _approve_student(
    conn: psycopg.Connection, institution: str, row: dict[str, Any], body: dict[str, Any]
) -> dict[str, str]:
    """Attach the login to the student record the admin picked or, with no `student_id`,
    create the record from the application: the admin chooses the course and gives the
    admission number. Classes are added later on the Students page, as for any new
    student."""
    if not body.get("student_id"):
        return _create_student_record(conn, institution, row, body)
    errors = Errors()
    student_id = uuid_field(body, "student_id", errors)
    errors.raise_if_any()
    student = conn.execute(
        "select profile_id, status, email from public.students where id = %s "
        "and institution_id = %s and deleted_at is null for update",
        (student_id, institution),
    ).fetchone()
    if student is None:
        raise ValidationError(details={"student_id": ["Choose a student record of the college."]})
    if student[0] is not None:
        raise ConflictError(
            "This student record already has a login.",
            code="already_exists",
            details={"student_id": ["This student record already has a login."]},
        )
    if student[1] != "active":
        raise ConflictError(
            "Only active students can get an account.",
            code="inactive",
            details={"student_id": ["This student is not active."]},
        )
    conn.execute(
        "update public.students set profile_id = %s, email = coalesce(email, %s) where id = %s",
        (row["profile_id"], row["email"], student_id),
    )
    link_code_service.ensure_code(conn, institution, str(student_id))
    return {"student_id": str(student_id)}


def _create_student_record(
    conn: psycopg.Connection, institution: str, row: dict[str, Any], body: dict[str, Any]
) -> dict[str, str]:
    details = row["details"] or {}
    errors = Errors()
    values = {
        # The form only accepts admission numbers the college already has, so a new
        # record always gets its number from the admin.
        "enrollment_no": identifier_field(body, "enrollment_no", errors),
        "course_id": uuid_field(body, "course_id", errors),
        "date_of_birth": date_field(
            {"date_of_birth": body.get("date_of_birth") or details.get("date_of_birth")},
            "date_of_birth",
            errors,
            required=False,
        ),
        "full_name": row["full_name"],
        "email": row["email"],
        "phone": row["phone"],
    }
    errors.raise_if_any()
    student_admin_service.check_course(conn, institution, values["course_id"], errors)
    errors.raise_if_any()
    hard, _ = student_admin_service.duplicate_problems(conn, institution, values)
    if hard:
        raise ConflictError(
            "A student with these details already exists. Choose that record instead.",
            code="duplicate",
            details=hard,
        )
    created = conn.execute(
        """
        insert into public.students
            (institution_id, profile_id, course_id, enrollment_no, full_name, date_of_birth,
             email, phone)
        values (%s, %s, %s, %s, %s, %s, %s, %s)
        returning id::text
        """,
        (
            institution,
            row["profile_id"],
            values["course_id"],
            values["enrollment_no"],
            values["full_name"],
            values["date_of_birth"],
            values["email"],
            values["phone"],
        ),
    ).fetchone()
    assert created is not None
    student_id = str(created[0])
    link_code_service.ensure_code(conn, institution, student_id)
    return {"student_id": student_id}


def _approve_teacher(
    conn: psycopg.Connection, institution: str, row: dict[str, Any], body: dict[str, Any]
) -> dict[str, str]:
    details = row["details"] or {}
    merged = {**details, **{k: v for k, v in body.items() if v not in (None, "")}}
    errors = Errors()
    employee_no = identifier_field(merged, "employee_no", errors)
    department = uuid_field(merged, "department_id", errors, required=False)
    designation = string_field(merged, "designation", errors, required=False, max_length=100)
    qualification = string_field(merged, "qualification", errors, required=False, max_length=200)
    errors.raise_if_any()
    created = conn.execute(
        """
        insert into public.teachers
            (institution_id, profile_id, department_id, employee_no, designation, qualification)
        values (%s, %s, %s, %s, %s, %s)
        returning id::text
        """,
        (institution, row["profile_id"], department, employee_no, designation, qualification),
    ).fetchone()
    assert created is not None
    return {"teacher_id": str(created[0])}


def _approve_parent(
    conn: psycopg.Connection, institution: str, row: dict[str, Any], body: dict[str, Any]
) -> dict[str, str]:
    errors = Errors()
    parent_id = uuid_field(body, "parent_id", errors, required=False)
    errors.raise_if_any()
    details = row["details"] or {}
    if parent_id:
        parent = conn.execute(
            "select profile_id from public.parents where id = %s and institution_id = %s "
            "and deleted_at is null for update",
            (parent_id, institution),
        ).fetchone()
        if parent is None:
            raise ValidationError(details={"parent_id": ["Choose a parent record of the college."]})
        if parent[0] is not None:
            raise ConflictError(
                "This parent record already has a login.",
                code="already_exists",
                details={"parent_id": ["This parent record already has a login."]},
            )
        conn.execute(
            "update public.parents set profile_id = %s, email = coalesce(email, %s) where id = %s",
            (row["profile_id"], row["email"], parent_id),
        )
        return {"parent_id": str(parent_id)}
    if not row["phone"]:
        raise ValidationError(details={"phone": ["A parent record needs a phone number."]})
    created = conn.execute(
        """
        insert into public.parents
            (institution_id, profile_id, full_name, email, phone, occupation, preferred_language)
        values (%s, %s, %s, %s, %s, %s, %s)
        returning id::text
        """,
        (
            institution,
            row["profile_id"],
            row["full_name"],
            row["email"],
            row["phone"],
            details.get("occupation"),
            details.get("preferred_language") or "en",
        ),
    ).fetchone()
    assert created is not None
    return {"parent_id": str(created[0])}


def _finish_approval(
    conn: psycopg.Connection,
    user: CurrentUser | None,
    institution: str,
    row: dict[str, Any],
    record: dict[str, str],
) -> None:
    """Mark the request approved and tell the applicant. user None = matched records."""
    request_id = row["id"]
    conn.execute(
        f"""
        update public.signup_requests
        set status = 'approved', reviewed_by = %s, reviewed_at = now(), auto_approved = %s,
            {next(iter(record))} = %s
        where id = %s
        """,  # noqa: S608 - the column name comes from a fixed set
        (
            user.profile_id if user else None,
            user is None,
            next(iter(record.values())),
            request_id,
        ),
    )
    # They already log in (design v3), so the account becomes active at once.
    conn.execute(
        "update public.profiles set status = 'active' where id = %s and status = 'pending'",
        (row["profile_id"],),
    )
    if user is None:
        audit_service.record(
            conn,
            "signup.auto_approved",
            actor_profile_id=row["profile_id"],
            actor_role=row["role"],
            institution_id=institution,
            entity_type="signup_request",
            entity_id=request_id,
            metadata={"role": row["role"], **record},
        )
    else:
        _audit(conn, user, institution, "signup.approved", request_id, role=row["role"], **record)
    college = notify.college_name(conn, institution)
    notify_person(
        conn,
        institution,
        row["profile_id"],
        template="signup_approved",
        source_type="signup_request",
        source_id=request_id,
        title="Your EduConnect account is ready",
        body=f"{college} approved your {row['role'].lower()} account. Everything in "
        "EduConnect is open to you now.",
        created_by=user.profile_id if user else None,
    )


def approve(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            row = _fetch_request(conn, institution, request_id, lock=True)
            _pending(row)
            approver = {
                Role.STUDENT.value: _approve_student,
                Role.TEACHER.value: _approve_teacher,
                Role.PARENT.value: _approve_parent,
            }[row["role"]]
            record = approver(conn, institution, row, body)
            _finish_approval(conn, user, institution, row, record)
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return {"id": request_id, "status": "approved", **record}


def _close(
    conn: psycopg.Connection,
    user: CurrentUser,
    row: dict[str, Any],
    status: str,
    note: str | None,
) -> None:
    """Reject: the profile cannot sign in, its link requests close. Asking for more
    information only records the question: the account stays pending (Phase 2, S-12)."""
    conn.execute(
        """
        update public.signup_requests
        set status = %s, reviewed_by = %s, reviewed_at = now(), review_note = %s
        where id = %s
        """,
        (status, user.profile_id, note, row["id"]),
    )
    if status == "needs_info":
        return
    conn.execute(
        "update public.profiles set status = 'rejected' where id = %s and status = 'pending'",
        (row["profile_id"],),
    )
    conn.execute(
        """
        update public.parent_link_requests
        set status = 'rejected', reviewed_by = %s, reviewed_at = now(), review_note = %s
        where parent_profile_id = %s and status = 'pending'
        """,
        (
            user.profile_id,
            "The college asked for more information."
            if status == "needs_info"
            else "The account application was not approved.",
            row["profile_id"],
        ),
    )
    conn.execute(
        "update public.user_sessions set revoked_at = now(), revoked_reason = 'admin_revoked' "
        "where profile_id = %s and revoked_at is null",
        (row["profile_id"],),
    )


def reject(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reason = string_field(body, "reason", errors, required=False, max_length=500)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        row = _fetch_request(conn, institution, request_id, lock=True)
        _pending(row)
        _close(conn, user, row, "rejected", reason)
        _audit(conn, user, institution, "signup.rejected", request_id, role=row["role"])
        college = notify.college_name(conn, institution)
        notify_person(
            conn,
            institution,
            row["profile_id"],
            template="signup_rejected",
            source_type="signup_request",
            source_id=request_id,
            title="Your EduConnect application was not approved",
            body=f"{college} did not approve your application."
            + (f" Reason: {reason}" if reason else "")
            + " Contact the college office if you have questions.",
            created_by=user.profile_id,
        )
    return {"id": request_id, "status": "rejected"}


def request_info(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Send the application back with a question; the applicant applies again (A-169)."""
    errors = Errors()
    message = string_field(body, "message", errors, max_length=500)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        row = _fetch_request(conn, institution, request_id, lock=True)
        _pending(row)
        _close(conn, user, row, "needs_info", message)
        _audit(conn, user, institution, "signup.info_requested", request_id, role=row["role"])
        college = notify.college_name(conn, institution)
        notify_person(
            conn,
            institution,
            row["profile_id"],
            template="signup_needs_info",
            source_type="signup_request",
            source_id=request_id,
            title="The college needs more information",
            body=f"{college} needs more information before approving your account: "
            f"{message} Open EduConnect and answer on your home page.",
            created_by=user.profile_id,
        )
    return {"id": request_id, "status": "needs_info"}


def reply(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    """The applicant answers the college's question; the request goes back to the queue."""
    errors = Errors()
    message = string_field(body, "message", errors, max_length=1000)
    errors.raise_if_any()
    with db().connection() as conn:
        row = conn.execute(
            """
            select r.id::text, r.institution_id::text, r.role, r.full_name
            from public.signup_requests r
            join public.profiles p on p.id = r.profile_id
            where r.profile_id = %s and r.status = 'needs_info' and p.status = 'pending'
            order by r.reviewed_at desc limit 1 for update of r
            """,
            (user.profile_id,),
        ).fetchone()
        if row is None:
            raise ConflictError(
                "The college has not asked you anything that needs an answer.",
                code="nothing_to_answer",
            )
        request_id, institution, role, name = row
        replied_at = conn.execute(
            """
            update public.signup_requests
            set status = 'pending', reviewed_by = null, reviewed_at = null,
                applicant_reply = %s, replied_at = now()
            where id = %s returning replied_at
            """,
            (message, request_id),
        ).fetchone()[0]
        _audit(conn, user, institution, "signup.info_answered", request_id, role=role)
        notify.send(
            conn,
            institution=institution,
            category="account",
            template_code="signup_received",
            recipients=notify.staff(conn, _approvers(conn, institution)),
            key=lambda r: f"signup_answer:{request_id}:{replied_at.isoformat()}:{r.key}",
            message=lambda r: (
                f"{name} answered your question",
                f"{name} answered the college's question about their account. Open "
                "Sign-up requests to read the answer and decide.",
            ),
            data=lambda r: {"kind": "signup_request", "request_id": request_id},
            source_type="signup_request",
            source_id=request_id,
            created_by=None,
        )
    return {"id": request_id, "status": "pending", "replied_at": replied_at.isoformat()}


# ------------------------------------------------------- college settings


# Sign-up and email verification reminder settings of the college (design v3).
BOOL_SETTINGS = ("signup_enabled", "verification_auto_reminders")
HOUR_SETTINGS = (
    "verification_first_after_hours",
    "verification_second_after_hours",
    "verification_final_after_hours",
    "verification_cooldown_hours",
)
COUNT_SETTINGS = ("verification_max_reminders",)
# How long a student's parent link code works (S-65, A-183): 1 hour to a week.
LINK_CODE_SETTINGS = ("link_code_hours",)
SETTINGS = BOOL_SETTINGS + HOUR_SETTINGS + COUNT_SETTINGS + LINK_CODE_SETTINGS


def get_settings(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                f"select {', '.join(SETTINGS)} from public.institutions where id = %s",  # noqa: S608 - fixed names
                (institution,),
            )
            row = cur.fetchone()
    assert row is not None
    return dict(row)


def update_settings(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    """Any of the settings; one left out keeps its value. Hours 1-720, reminders 1-10,
    and the three automatic reminders in order (first < second < final)."""
    changes = {k: body[k] for k in SETTINGS if k in body}
    errors = Errors()
    if not changes:
        errors.add("signup_enabled", "Send at least one setting.")
    for key, value in changes.items():
        if key in BOOL_SETTINGS:
            if not isinstance(value, bool):
                errors.add(key, "Use true or false.")
        elif isinstance(value, bool) or not isinstance(value, int):
            errors.add(key, "Use a whole number.")
        elif key in HOUR_SETTINGS and not 1 <= value <= 720:
            errors.add(key, "Use 1 to 720 hours.")
        elif key in COUNT_SETTINGS and not 1 <= value <= 10:
            errors.add(key, "Use 1 to 10.")
        elif key in LINK_CODE_SETTINGS and not 1 <= value <= 168:
            errors.add(key, "Use 1 to 168 hours (a week).")
    errors.raise_if_any()
    current = get_settings(user)
    merged = {**current, **changes}
    if not (
        merged["verification_first_after_hours"]
        < merged["verification_second_after_hours"]
        < merged["verification_final_after_hours"]
    ):
        errors.add(
            "verification_second_after_hours",
            "The second reminder must come after the first, and the last after the second.",
        )
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        sets = ", ".join(f"{key} = %({key})s" for key in changes)
        conn.execute(
            f"update public.institutions set {sets} where id = %(id)s",  # noqa: S608 - fixed keys
            {**changes, "id": institution},
        )
        audit_service.record(
            conn,
            "signup.settings_changed",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="institution",
            entity_id=institution,
            metadata=changes,
        )
    return get_settings(user)
