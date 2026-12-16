"""Student administration: create, edit, change status, enroll, give portal access,
link guardians and read the academic history.

Duplicate detection (create, edit and import share these rules):
* enrollment number: unique per institution forever (also against removed students);
* email: unique among the institution's live students (it becomes their login);
* same full name and date of birth as a live student: probably the same person, so
  the API answers 409 `possible_duplicate` with the matches; the admin can confirm
  and resend with "confirm_duplicate": true.
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import (
    accounts_service,
    attendance_policy,
    audit_service,
    fee_calc,
    link_code_service,
)
from services.admin_common import db, institution_scope, integrity_error, serialise
from services.permissions import Role
from utils.errors import ConflictError, NotFoundError
from utils.validation import (
    Errors,
    bool_field,
    choice_field,
    date_field,
    identifier_field,
    int_field,
    optional_email_field,
    phone_field,
    string_field,
    uuid_field,
)

GENDERS = ("female", "male", "other", "undisclosed")
STATUSES = ("active", "inactive", "suspended", "graduated", "dropped")
ENROLLMENT_STATUSES = ("active", "completed", "detained", "withdrawn")
RELATIONSHIPS = ("father", "mother", "guardian", "grandparent", "sibling", "other")


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    action: str,
    entity_id: str,
    **metadata: Any,
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution,
        entity_type="student",
        entity_id=entity_id,
        metadata=serialise(metadata) or None,
    )


def clean_student(body: dict[str, Any], *, partial: bool, errors: Errors) -> dict[str, Any]:
    values: dict[str, Any] = {}

    def want(name: str) -> bool:
        return not partial or name in body

    if want("enrollment_no"):
        values["enrollment_no"] = identifier_field(body, "enrollment_no", errors)
    if want("full_name"):
        values["full_name"] = string_field(body, "full_name", errors, max_length=200)
    if want("course_id"):
        values["course_id"] = uuid_field(body, "course_id", errors)
    if want("date_of_birth"):
        values["date_of_birth"] = date_field(body, "date_of_birth", errors, required=False)
    if want("gender"):
        values["gender"] = (
            choice_field(body, "gender", GENDERS, errors) if body.get("gender") else None
        )
    if want("email"):
        values["email"] = optional_email_field(body, "email", errors)
    if want("phone"):
        values["phone"] = phone_field(body, "phone", errors, required=False)
    if want("address"):
        values["address"] = string_field(body, "address", errors, required=False, max_length=500)
    if want("admission_year"):
        values["admission_year"] = int_field(
            body, "admission_year", errors, required=False, minimum=1990, maximum=2100
        )
    if want("admitted_on"):
        values["admitted_on"] = date_field(body, "admitted_on", errors, required=False)
    return values


def duplicate_problems(
    conn: psycopg.Connection,
    institution: str,
    values: dict[str, Any],
    *,
    exclude: str | None = None,
) -> tuple[dict[str, list[str]], list[dict[str, Any]]]:
    """Hard conflicts (field -> messages) and possible duplicates (same name + birth date)."""
    hard: dict[str, list[str]] = {}
    if values.get("enrollment_no"):
        row = conn.execute(
            """
            select deleted_at is not null from public.students
            where institution_id = %s and lower(enrollment_no) = lower(%s)
              and (%s::uuid is null or id <> %s::uuid)
            """,
            (institution, values["enrollment_no"], exclude, exclude),
        ).fetchone()
        if row is not None:
            hard["enrollment_no"] = [
                "This enrollment number belonged to a removed student and cannot be reused."
                if row[0]
                else "A student with this enrollment number already exists."
            ]
    if values.get("email"):
        row = conn.execute(
            """
            select 1 from public.students
            where institution_id = %s and lower(email) = lower(%s) and deleted_at is null
              and (%s::uuid is null or id <> %s::uuid)
            """,
            (institution, values["email"], exclude, exclude),
        ).fetchone()
        if row is not None:
            hard["email"] = ["Another student already uses this email."]
    matches: list[dict[str, Any]] = []
    if values.get("full_name") and values.get("date_of_birth"):
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select id::text as id, enrollment_no, full_name, date_of_birth, status
                from public.students
                where institution_id = %s and deleted_at is null
                  and lower(full_name) = lower(%s) and date_of_birth = %s
                  and (%s::uuid is null or id <> %s::uuid)
                limit 5
                """,
                (institution, values["full_name"], values["date_of_birth"], exclude, exclude),
            )
            matches = [serialise(r) for r in cur.fetchall()]
    return hard, matches


def check_course(
    conn: psycopg.Connection, institution: str, course_id: str, errors: Errors
) -> None:
    row = conn.execute(
        "select 1 from public.courses where id = %s and institution_id = %s and deleted_at is null",
        (course_id, institution),
    ).fetchone()
    if row is None:
        errors.add("course_id", "Choose an existing course.")


def _clean_enrollment(body: dict[str, Any], errors: Errors) -> dict[str, Any]:
    return {
        "semester_id": uuid_field(body, "semester_id", errors),
        "division_id": uuid_field(body, "division_id", errors),
        "roll_no": int_field(body, "roll_no", errors, minimum=1, maximum=9999),
    }


def _insert_enrollment(
    conn: psycopg.Connection, institution: str, student_id: str, enrollment: dict[str, Any]
) -> str:
    """Enroll in a semester/division. The previous active enrollment is completed first
    (a student sits in one division at a time)."""
    errors = Errors()
    row = conn.execute(
        """
        select 1 from public.divisions d
        where d.id = %s and d.semester_id = %s and d.institution_id = %s and d.deleted_at is null
        """,
        (enrollment["division_id"], enrollment["semester_id"], institution),
    ).fetchone()
    if row is None:
        errors.add("division_id", "Choose a division of the selected semester.")
    errors.raise_if_any()
    conn.execute(
        """
        update public.student_enrollments set status = 'completed'
        where student_id = %s and status = 'active' and semester_id <> %s
        """,
        (student_id, enrollment["semester_id"]),
    )
    found = conn.execute(
        """
        insert into public.student_enrollments
            (institution_id, student_id, semester_id, division_id, roll_no)
        values (%s, %s, %s, %s, %s)
        returning id::text
        """,
        (
            institution,
            student_id,
            enrollment["semester_id"],
            enrollment["division_id"],
            enrollment["roll_no"],
        ),
    ).fetchone()
    assert found is not None
    return str(found[0])


def _student_exists(conn: psycopg.Connection, institution: str, student_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, full_name, email, status, course_id::text as course_id,
                   profile_id::text as profile_id, enrollment_no, date_of_birth
            from public.students
            where id = %s and institution_id = %s and deleted_at is null
            """,
            (student_id, institution),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Student not found.")
    return row


def create_student(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    values = clean_student(body, partial=False, errors=errors)
    enrollment = (
        _clean_enrollment(body["enrollment"], errors)
        if isinstance(body.get("enrollment"), dict)
        else None
    )
    create_login = bool_field(body, "create_login", errors, default=False)
    confirm = bool_field(body, "confirm_duplicate", errors, default=False)
    if create_login and not values.get("email"):
        errors.add("email", "An email is needed to give the student portal access.")
    errors.raise_if_any()

    with db().connection() as conn:
        institution = institution_scope(user, conn)
        check_course(conn, institution, values["course_id"], errors)
        errors.raise_if_any()
        hard, matches = duplicate_problems(conn, institution, values)
        if hard:
            raise ConflictError(
                "A student with these details already exists.", code="duplicate", details=hard
            )
        if matches and not confirm:
            raise ConflictError(
                "A student with the same name and date of birth already exists.",
                code="possible_duplicate",
                details={"matches": matches},
            )
        if create_login:
            accounts_service.ensure_email_free(conn, values["email"])

    login = accounts_service.provision_login(values["email"]) if create_login else None
    try:
        with db().connection() as conn:
            profile_id = None
            if login is not None:
                profile_id = accounts_service.insert_profile(
                    conn,
                    login,
                    role=Role.STUDENT,
                    institution_id=institution,
                    full_name=values["full_name"],
                    phone=values["phone"],
                )
            row = conn.execute(
                """
                insert into public.students
                    (institution_id, profile_id, course_id, enrollment_no, full_name,
                     date_of_birth, gender, email, phone, address, admission_year, admitted_on)
                values (%(institution)s, %(profile)s, %(course_id)s, %(enrollment_no)s,
                        %(full_name)s, %(date_of_birth)s, %(gender)s, %(email)s, %(phone)s,
                        %(address)s, %(admission_year)s, %(admitted_on)s)
                returning id::text
                """,
                {**values, "institution": institution, "profile": profile_id},
            ).fetchone()
            assert row is not None
            student_id = row[0]
            if enrollment is not None:
                _insert_enrollment(conn, institution, student_id, enrollment)
            _audit(
                conn,
                user,
                institution,
                "student.created",
                student_id,
                enrollment_no=values["enrollment_no"],
                portal_access=login is not None,
                confirmed_duplicate=bool(matches),
            )
    except psycopg.IntegrityError as exc:
        if login is not None:
            accounts_service.undo_login(login)
        raise integrity_error(exc) from exc
    except Exception:
        if login is not None:
            accounts_service.undo_login(login)
        raise

    result = {"id": student_id}
    if login is not None:
        result["invite_sent"] = accounts_service.send_invite(values["email"], Role.STUDENT)
    return result


def update_student(user: CurrentUser, student_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    values = clean_student(body, partial=True, errors=errors)
    confirm = bool_field(body, "confirm_duplicate", errors, default=False)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            existing = _student_exists(conn, institution, student_id)
            if "course_id" in values and values["course_id"] != existing["course_id"]:
                check_course(conn, institution, values["course_id"], errors)
                has_enrollment = conn.execute(
                    "select 1 from public.student_enrollments where student_id = %s",
                    (student_id,),
                ).fetchone()
                if has_enrollment:
                    errors.add(
                        "course_id",
                        "The course cannot change once the student has been enrolled.",
                    )
            new_login = (
                values.get("email")
                if existing["profile_id"]
                and "email" in values
                and values["email"] != existing["email"]
                else None
            )
            if existing["profile_id"] and "email" in values and not values["email"]:
                errors.add("email", "This student logs in with this email; it cannot be empty.")
            errors.raise_if_any()
            probe = {
                "full_name": values.get("full_name", existing["full_name"]),
                "date_of_birth": values.get("date_of_birth", serialise(existing["date_of_birth"])),
                **{k: values[k] for k in ("enrollment_no", "email") if k in values},
            }
            hard, matches = duplicate_problems(conn, institution, probe, exclude=student_id)
            if hard:
                raise ConflictError(
                    "A student with these details already exists.", code="duplicate", details=hard
                )
            name_or_dob_changed = any(k in values for k in ("full_name", "date_of_birth"))
            if matches and name_or_dob_changed and not confirm:
                raise ConflictError(
                    "A student with the same name and date of birth already exists.",
                    code="possible_duplicate",
                    details={"matches": matches},
                )
            if values:
                sets = ", ".join(f"{k} = %({k})s" for k in values)
                conn.execute(
                    f"update public.students set {sets} where id = %(id)s",  # noqa: S608 - fixed keys
                    {**values, "id": student_id},
                )
                if existing["profile_id"] and "full_name" in values:
                    conn.execute(
                        "update public.profiles set full_name = %s where id = %s",
                        (values["full_name"], existing["profile_id"]),
                    )
                _audit(
                    conn, user, institution, "student.updated", student_id, fields=sorted(values)
                )
            if new_login:
                # Last step: the login follows (A-196); the provider may still refuse.
                accounts_service.change_login_email(
                    conn,
                    existing["profile_id"],
                    new_login,
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                )
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return {"id": student_id}


def set_status(user: CurrentUser, student_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Deactivate / reactivate / graduate... A student who is not active cannot sign in."""
    errors = Errors()
    status = choice_field(body, "status", STATUSES, errors)
    reason = string_field(body, "reason", errors, required=False, max_length=500)
    errors.raise_if_any()
    ban: bool | None = None
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        existing = _student_exists(conn, institution, student_id)
        if existing["status"] == status:
            return {"id": student_id, "status": status}
        conn.execute("update public.students set status = %s where id = %s", (status, student_id))
        if existing["profile_id"]:
            if status == "active":
                if accounts_service.enable_profile(conn, existing["profile_id"]):
                    ban = False
            elif accounts_service.disable_profile(
                conn, existing["profile_id"], reason or f"Student {status}"
            ):
                ban = True
        _audit(
            conn,
            user,
            institution,
            "student.status_changed",
            student_id,
            **{"from": existing["status"], "to": status, "reason": reason},
        )
    if ban is not None and existing["profile_id"]:
        accounts_service.set_provider_ban(existing["profile_id"], banned=ban)
    return {"id": student_id, "status": status}


def add_enrollment(user: CurrentUser, student_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    enrollment = _clean_enrollment(body, errors)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            _student_exists(conn, institution, student_id)
            enrollment_id = _insert_enrollment(conn, institution, student_id, enrollment)
            _audit(conn, user, institution, "student.enrolled", student_id, **enrollment)
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return {"id": enrollment_id}


def update_enrollment(
    user: CurrentUser, student_id: str, enrollment_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    errors = Errors()
    values: dict[str, Any] = {}
    if "roll_no" in body:
        values["roll_no"] = int_field(body, "roll_no", errors, minimum=1, maximum=9999)
    if "division_id" in body:
        values["division_id"] = uuid_field(body, "division_id", errors)
    if "status" in body:
        values["status"] = choice_field(body, "status", ENROLLMENT_STATUSES, errors)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            _student_exists(conn, institution, student_id)
            row = conn.execute(
                "select semester_id::text from public.student_enrollments "
                "where id = %s and student_id = %s",
                (enrollment_id, student_id),
            ).fetchone()
            if row is None:
                raise NotFoundError("Enrollment not found.")
            if "division_id" in values:
                ok = conn.execute(
                    "select 1 from public.divisions where id = %s and semester_id = %s "
                    "and deleted_at is null",
                    (values["division_id"], row[0]),
                ).fetchone()
                if ok is None:
                    errors.add("division_id", "Choose a division of the same semester.")
                    errors.raise_if_any()
            if values:
                sets = ", ".join(f"{k} = %({k})s" for k in values)
                conn.execute(
                    f"update public.student_enrollments set {sets} where id = %(id)s",  # noqa: S608
                    {**values, "id": enrollment_id},
                )
                _audit(
                    conn,
                    user,
                    institution,
                    "student.enrollment_updated",
                    student_id,
                    enrollment_id=enrollment_id,
                    **values,
                )
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return {"id": enrollment_id}


def grant_portal_access(user: CurrentUser, student_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        student = _student_exists(conn, institution, student_id)
        if student["profile_id"]:
            raise ConflictError("This student already has portal access.", code="already_exists")
        if not student["email"]:
            raise ConflictError(
                "Add the student's email first; it becomes their sign-in.",
                code="email_required",
                details={"email": ["Add an email first."]},
            )
        if student["status"] != "active":
            raise ConflictError("Only active students can get portal access.", code="inactive")
        accounts_service.ensure_email_free(conn, student["email"])
    login = accounts_service.provision_login(student["email"])
    try:
        with db().connection() as conn:
            accounts_service.insert_profile(
                conn,
                login,
                role=Role.STUDENT,
                institution_id=institution,
                full_name=student["full_name"],
                phone=None,
            )
            conn.execute(
                "update public.students set profile_id = %s where id = %s",
                (login.user_id, student_id),
            )
            # Every student with a login has a parent link code (ADR-055).
            link_code_service.ensure_code(conn, institution, student_id)
            _audit(conn, user, institution, "student.portal_access_granted", student_id)
    except Exception:
        accounts_service.undo_login(login)
        raise
    return {"invite_sent": accounts_service.send_invite(student["email"], Role.STUDENT)}


# ------------------------------------------------------------------- guardians


def link_guardian(user: CurrentUser, student_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    parent_id = uuid_field(body, "parent_id", errors)
    relationship = choice_field(body, "relationship", RELATIONSHIPS, errors)
    is_primary = bool_field(body, "is_primary", errors, default=False)
    notify = bool_field(body, "receives_notifications", errors, default=True)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            _student_exists(conn, institution, student_id)
            parent = conn.execute(
                "select 1 from public.parents where id = %s and institution_id = %s "
                "and deleted_at is null",
                (parent_id, institution),
            ).fetchone()
            if parent is None:
                errors.add("parent_id", "Choose an existing parent.")
                errors.raise_if_any()
            if is_primary:
                conn.execute(
                    "update public.student_parents set is_primary = false "
                    "where student_id = %s and is_primary",
                    (student_id,),
                )
            conn.execute(
                """
                insert into public.student_parents
                    (institution_id, student_id, parent_id, relationship, is_primary,
                     receives_notifications)
                values (%s, %s, %s, %s, %s, %s)
                """,
                (institution, student_id, parent_id, relationship, is_primary, notify),
            )
            _audit(
                conn,
                user,
                institution,
                "student.guardian_linked",
                student_id,
                parent_id=parent_id,
                relationship=relationship,
                is_primary=is_primary,
            )
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return {"student_id": student_id, "parent_id": parent_id}


def update_guardian(
    user: CurrentUser, student_id: str, parent_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    errors = Errors()
    values: dict[str, Any] = {}
    if "relationship" in body:
        values["relationship"] = choice_field(body, "relationship", RELATIONSHIPS, errors)
    if "is_primary" in body:
        values["is_primary"] = bool_field(body, "is_primary", errors, default=False)
    if "receives_notifications" in body:
        values["receives_notifications"] = bool_field(
            body, "receives_notifications", errors, default=True
        )
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        _student_exists(conn, institution, student_id)
        link = conn.execute(
            "select 1 from public.student_parents where student_id = %s and parent_id = %s",
            (student_id, parent_id),
        ).fetchone()
        if link is None:
            raise NotFoundError("This parent is not linked to the student.")
        if values.get("is_primary"):
            conn.execute(
                "update public.student_parents set is_primary = false "
                "where student_id = %s and is_primary and parent_id <> %s",
                (student_id, parent_id),
            )
        if values:
            sets = ", ".join(f"{k} = %({k})s" for k in values)
            conn.execute(
                f"update public.student_parents set {sets} "  # noqa: S608 - fixed keys
                "where student_id = %(student)s and parent_id = %(parent)s",
                {**values, "student": student_id, "parent": parent_id},
            )
            _audit(
                conn,
                user,
                institution,
                "student.guardian_updated",
                student_id,
                parent_id=parent_id,
                **values,
            )
    return {"student_id": student_id, "parent_id": parent_id}


def unlink_guardian(user: CurrentUser, student_id: str, parent_id: str) -> None:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        _student_exists(conn, institution, student_id)
        row = conn.execute(
            "delete from public.student_parents where student_id = %s and parent_id = %s "
            "returning relationship",
            (student_id, parent_id),
        ).fetchone()
        if row is None:
            raise NotFoundError("This parent is not linked to the student.")
        _audit(
            conn,
            user,
            institution,
            "student.guardian_unlinked",
            student_id,
            parent_id=parent_id,
            relationship=row[0],
        )


# --------------------------------------------------------------------- history


def history(user: CurrentUser, student_id: str) -> dict[str, Any]:
    """Academic history per enrollment: attendance, exam results, fees, reports and forms.
    Everything is read from the live records; empty lists mean nothing recorded yet."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        _student_exists(conn, institution, student_id)
        cur.execute(
            """
            select e.id::text as enrollment_id, e.status, e.roll_no, e.enrolled_on,
                   sem.id::text as semester_id, sem.number as semester_number,
                   ay.label as academic_year, d.name as division_name, d.code as division_code,
                   d.id::text as division_id
            from public.student_enrollments e
            join public.semesters sem on sem.id = e.semester_id
            join public.academic_years ay on ay.id = sem.academic_year_id
            join public.divisions d on d.id = e.division_id
            where e.student_id = %s
            order by ay.starts_on desc, sem.number desc
            """,
            (student_id,),
        )
        semesters = cur.fetchall()
        # Attendance through the central calculation (leave policy, cancelled lectures).
        policy = attendance_policy.load_policy(conn, institution)
        for sem in semesters:
            counts = attendance_policy.count_records(
                conn,
                group="student",
                institution_id=institution,
                division_id=sem.pop("division_id"),
                student_ids=[student_id],
            ).get((student_id,), attendance_policy.Counts())
            summary = attendance_policy.summarise(counts, policy)
            sem["sessions"] = summary.counted
            sem["attended"] = summary.attended
            sem["absent"] = counts.absent
            sem["approved_leave"] = counts.approved_leave
            sem["attendance_percentage"] = (
                float(summary.percentage) if summary.percentage is not None else None
            )
            sem["is_short"] = summary.is_short
        cur.execute(
            """
            select ex.id::text as examination_id, ex.name as examination_name,
                   t.code as exam_type, t.name as exam_type_name,
                   ex.status, ex.semester_id::text as semester_id,
                   sub.code as subject_code, sub.name as subject_name,
                   es.max_marks, es.passing_marks, m.internal_marks, m.external_marks,
                   m.internal_absent, m.external_absent, m.marks_obtained, m.is_absent,
                   ex.result_published_at as published_at
            from public.marks m
            join public.examination_subjects es on es.id = m.examination_subject_id
            join public.examinations ex on ex.id = es.examination_id
            join public.examination_types t on t.id = ex.examination_type_id
            join public.subjects sub on sub.id = es.subject_id
            where m.student_id = %s and ex.deleted_at is null
            order by ex.starts_on desc nulls last, ex.name, sub.code
            """,
            (student_id,),
        )
        marks = cur.fetchall()
        cur.execute(
            """
            select sf.id::text as id, sf.name, sf.category, sf.amount_due, sf.concession,
                   sf.waived_amount, sf.late_fee_total, sf.amount_paid, sf.pending_clearance,
                   sf.balance, sf.due_date, sf.status,
                   (sf.balance > 0 and sf.due_date < %s) as is_overdue,
                   ay.label as academic_year
            from public.student_fees sf
            join public.academic_years ay on ay.id = sf.academic_year_id
            where sf.student_id = %s and sf.deleted_at is null
            order by sf.due_date nulls last, sf.name
            """,
            (fee_calc.institution_today(conn, institution), student_id),
        )
        fees = cur.fetchall()
        cur.execute(
            """
            select ar.id::text as id, ar.report_type, ar.percentage, ar.grade, ar.result,
                   ar.attendance_percentage, ar.published_at, ar.generated_at,
                   sem.number as semester_number
            from public.academic_reports ar
            join public.semesters sem on sem.id = ar.semester_id
            where ar.student_id = %s
            order by ar.generated_at desc
            """,
            (student_id,),
        )
        reports = cur.fetchall()
        cur.execute(
            """
            select sfa.id::text as id, f.title, f.due_at, sfa.status, sfa.submitted_at
            from public.student_form_assignments sfa
            join public.forms f on f.id = sfa.form_id
            where sfa.student_id = %s and f.deleted_at is null
            order by f.due_at nulls last
            """,
            (student_id,),
        )
        forms = cur.fetchall()
    return serialise(
        {
            "semesters": semesters,
            "marks": marks,
            "fees": fees,
            "reports": reports,
            "forms": forms,
        }
    )
