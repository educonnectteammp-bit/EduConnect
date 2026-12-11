"""Fee structures and assigning them to students (Phase 5).

A fee structure is what a course charges in an academic year, optionally for one
semester ("Semester 3 tuition fee", Rs. 15,000, due 10 Dec). Assigning it creates one
student_fees row per eligible student: students with an active enrollment in a
semester of that course and year (that semester number only, when the structure
names one), optionally narrowed to some divisions or students.

* Assigning is idempotent: a student who already has the structure is skipped (unique
  student + structure), so running it again after new admissions only adds the new
  students. A preview shows exactly who would be added before anything is written.
* The amount is copied to each student at assignment, so later changes never alter
  what students were already asked to pay. The amount can therefore only be changed
  while nobody is assigned. Due date and late-fee settings may be pushed to assigned
  fees that are still open (`apply_to_assigned`).
* A structure with assigned fees is never deleted, only deactivated.
* College administrators only (fees.manage); everything is limited to their
  institution and audited.
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services import fee_calc as calc
from services.admin_common import (
    db,
    institution_scope,
    integrity_error,
    like,
    page_meta,
    serialise,
)
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.validation import (
    Errors,
    bool_field,
    choice_field,
    date_field,
    int_field,
    present,
    string_field,
    uuid_field,
)

STRUCTURE_FIELDS = frozenset(
    {
        "academic_year_id",
        "course_id",
        "semester_number",
        "name",
        "category",
        "amount",
        "due_date",
        "description",
        "late_fee_amount",
        "late_fee_grace_days",
        "is_active",
    }
)
UPDATE_FIELDS = (STRUCTURE_FIELDS - {"academic_year_id", "course_id", "semester_number"}) | {
    "apply_to_assigned"
}
ASSIGN_FIELDS = frozenset({"division_ids", "student_ids"})

# The overdue predicate repeats fee_calc.OVERDUE_SQL.
_SELECT = """
    select fs.id::text as id, fs.academic_year_id::text as academic_year_id,
           ay.label as academic_year, fs.course_id::text as course_id, c.code as course_code,
           c.name as course_name, fs.semester_number, fs.name, fs.category, fs.amount,
           fs.due_date, fs.description, fs.late_fee_amount, fs.late_fee_grace_days,
           fs.is_active, fs.created_at, fs.updated_at,
           coalesce(a.assigned, 0) as assigned_count,
           coalesce(a.paid, 0) as paid_count,
           coalesce(a.collected, 0) as collected,
           coalesce(a.outstanding, 0) as outstanding,
           coalesce(a.overdue, 0) as overdue_count
    from public.fee_structures fs
    join public.academic_years ay on ay.id = fs.academic_year_id
    join public.courses c on c.id = fs.course_id
    left join lateral (
        select count(*) as assigned,
               count(*) filter (where sf.status in ('paid', 'waived')) as paid,
               sum(sf.amount_paid) as collected,
               sum(sf.balance) as outstanding,
               count(*) filter (where sf.balance > 0 and sf.due_date is not null
                                  and sf.due_date < %(today)s) as overdue
        from public.student_fees sf
        where sf.fee_structure_id = fs.id and sf.deleted_at is null
    ) a on true
"""


_LIST = (
    "select *, count(*) over () as _total from ({inner}) x"
    " order by academic_year desc, course_code, semester_number nulls first,"
    " due_date nulls last, name limit %(limit)s offset %(offset)s"
)

_ELIGIBLE = """
select s.id::text as student_id, s.full_name, s.enrollment_no, e.roll_no,
       d.id::text as division_id, d.code as division_code,
       sem.number as semester_number,
       exists (select 1 from public.student_fees sf
               where sf.student_id = s.id
                 and sf.fee_structure_id = %(structure)s) as already_assigned
from public.student_enrollments e
join public.semesters sem on sem.id = e.semester_id
join public.students s on s.id = e.student_id
join public.divisions d on d.id = e.division_id
where """


def _reject_unknown(body: dict[str, Any], allowed: frozenset[str], errors: Errors) -> None:
    for key in body:
        if key not in allowed:
            errors.add(key, "Unknown field.")


def _late_fee(body: dict[str, Any], errors: Errors, current: dict[str, Any] | None = None):
    """(late_fee_amount or None, grace days). A late fee is off unless an amount is set."""
    amount = (
        calc.money_field(body, "late_fee_amount", errors, required=False)
        if "late_fee_amount" in body or current is None
        else current.get("late_fee_amount")
    )
    grace = (
        int_field(body, "late_fee_grace_days", errors, required=False, minimum=0, maximum=365)
        if "late_fee_grace_days" in body or current is None
        else current.get("late_fee_grace_days")
    )
    return amount, grace if grace is not None else 0


def _load(conn: psycopg.Connection, institution: str, structure_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            sql.SQL(
                _SELECT + " where fs.id = %(id)s and fs.institution_id = %(i)s"
                " and fs.deleted_at is null"
            ),
            {
                "id": structure_id,
                "i": institution,
                "today": calc.institution_today(conn, institution),
            },
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Fee structure not found.")
    return row


def list_structures(
    user: CurrentUser,
    *,
    academic_year_id: str | None,
    course_id: str | None,
    semester_number: int | None,
    active: bool | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        where = ["fs.institution_id = %(i)s", "fs.deleted_at is null"]
        params: dict[str, Any] = {
            "i": institution,
            "today": calc.institution_today(conn, institution),
            "limit": page_size,
            "offset": (page - 1) * page_size,
        }
        if academic_year_id:
            where.append("fs.academic_year_id = %(year)s")
            params["year"] = academic_year_id
        if course_id:
            where.append("fs.course_id = %(course)s")
            params["course"] = course_id
        if semester_number is not None:
            where.append("fs.semester_number = %(sem)s")
            params["sem"] = semester_number
        if active is not None:
            where.append("fs.is_active = %(active)s")
            params["active"] = active
        if q:
            where.append("fs.name ilike %(q)s")
            params["q"] = like(q)
        cur.execute(
            sql.SQL(_LIST).format(inner=sql.SQL(_SELECT + " where " + " and ".join(where))),
            params,
        )
        rows = cur.fetchall()
    return serialise(rows), page_meta(page, page_size, rows)


def get_structure(user: CurrentUser, structure_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        return serialise(_load(conn, institution, structure_id))


def create_structure(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, STRUCTURE_FIELDS, errors)
    year = uuid_field(body, "academic_year_id", errors)
    course = uuid_field(body, "course_id", errors)
    semester = int_field(body, "semester_number", errors, required=False, minimum=1, maximum=12)
    name = string_field(body, "name", errors, max_length=200)
    if name is not None and len(name) < 2:
        errors.add("name", "Enter at least 2 characters.")
    category = choice_field(body, "category", calc.CATEGORIES, errors, default="tuition")
    amount = calc.money_field(body, "amount", errors)
    due = date_field(body, "due_date", errors, required=False)
    description = string_field(body, "description", errors, required=False, max_length=1000)
    late_amount, grace = _late_fee(body, errors)
    active = bool_field(body, "is_active", errors, default=True)
    errors.raise_if_any()

    with db().connection() as conn:
        institution = institution_scope(user, conn)
        _check_year_course(conn, institution, present(year), present(course), semester)
        try:
            with conn.transaction():
                row = conn.execute(
                    """
                    insert into public.fee_structures
                        (institution_id, academic_year_id, course_id, semester_number, name,
                         category, amount, due_date, description, late_fee_amount,
                         late_fee_grace_days, is_active, created_by)
                    values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    returning id::text
                    """,
                    (
                        institution,
                        year,
                        course,
                        semester,
                        name,
                        category,
                        amount,
                        due,
                        description,
                        late_amount,
                        grace,
                        active,
                        user.profile_id,
                    ),
                ).fetchone()
                assert row is not None
                audit_service.record(
                    conn,
                    "fee.structure_created",
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                    entity_type="fee_structure",
                    entity_id=row[0],
                    metadata={
                        "name": name,
                        "amount": str(amount),
                        "due_date": due,
                        "late_fee_amount": str(late_amount) if late_amount else None,
                        "late_fee_grace_days": grace,
                    },
                )
        except psycopg.errors.UniqueViolation:
            raise ConflictError(
                "A fee with this name already exists for the course, semester and year.",
                code="duplicate",
                details={"name": ["Choose a different name."]},
            ) from None
        except psycopg.Error as exc:
            raise integrity_error(exc) from exc
        return serialise(_load(conn, institution, row[0]))


def _check_year_course(
    conn: psycopg.Connection, institution: str, year: str, course: str, semester: int | None
) -> None:
    errors = Errors()
    if not conn.execute(
        "select 1 from public.academic_years where id = %s and institution_id = %s",
        (year, institution),
    ).fetchone():
        errors.add("academic_year_id", "Choose an academic year of your college.")
    if not conn.execute(
        "select 1 from public.courses where id = %s and institution_id = %s and deleted_at is null",
        (course, institution),
    ).fetchone():
        errors.add("course_id", "Choose a course of your college.")
    errors.raise_if_any()
    if (
        semester is not None
        and not conn.execute(
            "select 1 from public.semesters where academic_year_id = %s and course_id = %s"
            " and number = %s",
            (year, course, semester),
        ).fetchone()
    ):
        raise ValidationError(
            details={
                "semester_number": ["This semester is not set up for the course in that year."]
            }
        )


def update_structure(user: CurrentUser, structure_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    _reject_unknown(body, UPDATE_FIELDS, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        current = _load(conn, institution, structure_id)
        changes: dict[str, Any] = {}
        if "name" in body:
            name = string_field(body, "name", errors, max_length=200)
            if name is not None and len(name) < 2:
                errors.add("name", "Enter at least 2 characters.")
            changes["name"] = name
        if "category" in body:
            changes["category"] = choice_field(body, "category", calc.CATEGORIES, errors)
        if "amount" in body:
            changes["amount"] = calc.money_field(body, "amount", errors)
        if "due_date" in body:
            changes["due_date"] = date_field(body, "due_date", errors, required=False)
        if "description" in body:
            changes["description"] = string_field(
                body, "description", errors, required=False, max_length=1000
            )
        if "late_fee_amount" in body or "late_fee_grace_days" in body:
            changes["late_fee_amount"], changes["late_fee_grace_days"] = _late_fee(
                body, errors, current
            )
        if "is_active" in body:
            changes["is_active"] = bool_field(body, "is_active", errors, default=True)
        apply = bool_field(body, "apply_to_assigned", errors, default=False)
        errors.raise_if_any()
        if not changes:
            raise ValidationError("Nothing to change.", code="no_changes")
        if (
            "amount" in changes
            and calc.money(changes["amount"]) != calc.money(current["amount"])
            and current["assigned_count"]
        ):
            raise ConflictError(
                "The amount cannot change after the fee has been assigned to students. "
                "Adjust individual fees with a concession, or create a new fee structure.",
                code="fee_assigned",
                details={"amount": ["Already assigned to students."]},
            )
        try:
            with conn.transaction():
                conn.execute(
                    sql.SQL("update public.fee_structures set {} where id = {}").format(
                        sql.SQL(", ").join(
                            sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder(k))
                            for k in changes
                        ),
                        sql.Placeholder("_id"),
                    ),
                    {**changes, "_id": structure_id},
                )
                pushed = 0
                pushable = {
                    k: changes[k]
                    for k in ("due_date", "late_fee_amount", "late_fee_grace_days", "name")
                    if k in changes
                }
                if apply and pushable:
                    # Only open fees, and never a late fee setting on a fee that
                    # already carries one.
                    result = conn.execute(
                        sql.SQL(
                            "update public.student_fees sf set {} where sf.fee_structure_id = {}"
                            " and sf.deleted_at is null and sf.status in ('unpaid', 'partial')"
                            " and sf.late_fee_total = 0"
                        ).format(
                            sql.SQL(", ").join(
                                sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder(k))
                                for k in pushable
                            ),
                            sql.Placeholder("_id"),
                        ),
                        {**pushable, "_id": structure_id},
                    )
                    pushed = result.rowcount
                audit_service.record(
                    conn,
                    "fee.structure_updated",
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                    entity_type="fee_structure",
                    entity_id=structure_id,
                    metadata={
                        "changes": serialise(
                            {k: {"from": current.get(k), "to": v} for k, v in changes.items()}
                        ),
                        "applied_to_assigned": pushed,
                    },
                )
        except psycopg.errors.UniqueViolation:
            raise ConflictError(
                "A fee with this name already exists for the course, semester and year.",
                code="duplicate",
                details={"name": ["Choose a different name."]},
            ) from None
        except psycopg.Error as exc:
            raise integrity_error(exc) from exc
        result_row = serialise(_load(conn, institution, structure_id))
        result_row["applied_to_assigned"] = pushed
        return result_row


def delete_structure(user: CurrentUser, structure_id: str) -> None:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        current = _load(conn, institution, structure_id)
        if current["assigned_count"]:
            raise ConflictError(
                "This fee has been assigned to students, so it cannot be deleted. "
                "Mark it inactive instead.",
                code="fee_assigned",
            )
        with conn.transaction():
            conn.execute(
                "update public.fee_structures set deleted_at = now(), is_active = false"
                " where id = %s",
                (structure_id,),
            )
            audit_service.record(
                conn,
                "fee.structure_deleted",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="fee_structure",
                entity_id=structure_id,
                metadata={"name": current["name"]},
            )


# ------------------------------------------------------------------ assignment


def _uuid_list(body: dict[str, Any], name: str, errors: Errors) -> list[str] | None:
    value = body.get(name)
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > 5000:
        errors.add(name, "Must be a list.")
        return None
    out: list[str] = []
    for index, item in enumerate(value):
        parsed = uuid_field({"v": item}, "v", Errors())
        if parsed is None:
            errors.add(f"{name}.{index}", "Choose a valid option.")
        else:
            out.append(parsed)
    return out


def _eligible(
    conn: psycopg.Connection,
    structure: dict[str, Any],
    division_ids: list[str] | None,
    student_ids: list[str] | None,
) -> list[dict[str, Any]]:
    """Students with an active enrollment in a matching semester, whether or not they
    already have this fee."""
    where = [
        "sem.academic_year_id = %(year)s",
        "sem.course_id = %(course)s",
        "e.status = 'active'",
        "s.status = 'active'",
        "s.deleted_at is null",
    ]
    params: dict[str, Any] = {
        "year": structure["academic_year_id"],
        "course": structure["course_id"],
        "structure": structure["id"],
    }
    if structure["semester_number"] is not None:
        where.append("sem.number = %(sem)s")
        params["sem"] = structure["semester_number"]
    if division_ids:
        where.append("e.division_id = any(%(divisions)s::uuid[])")
        params["divisions"] = division_ids
    if student_ids:
        where.append("s.id = any(%(students)s::uuid[])")
        params["students"] = student_ids
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            sql.SQL(
                _ELIGIBLE
                + " and ".join(where)
                + " order by d.code, e.roll_no nulls last, s.full_name"
            ),
            params,
        )
        return cur.fetchall()


def _assignment_input(body: dict[str, Any]) -> tuple[list[str] | None, list[str] | None]:
    errors = Errors()
    _reject_unknown(body, ASSIGN_FIELDS, errors)
    divisions = _uuid_list(body, "division_ids", errors)
    students = _uuid_list(body, "student_ids", errors)
    errors.raise_if_any()
    return divisions, students


def assignment_preview(
    user: CurrentUser, structure_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    divisions, students = _assignment_input(body)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        structure = _load(conn, institution, structure_id)
        rows = _eligible(conn, structure, divisions, students)
    new = [r for r in rows if not r["already_assigned"]]
    return serialise(
        {
            "structure": structure,
            "students": rows,
            "to_assign": len(new),
            "already_assigned": len(rows) - len(new),
            "total_amount": calc.money(structure["amount"]) * len(new),
        }
    )


def assign(user: CurrentUser, structure_id: str, body: dict[str, Any]) -> dict[str, Any]:
    divisions, students = _assignment_input(body)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        structure = _load(conn, institution, structure_id)
        if not structure["is_active"]:
            raise ConflictError(
                "This fee structure is inactive. Activate it before assigning it.",
                code="structure_inactive",
            )
        rows = _eligible(conn, structure, divisions, students)
        if student_ids_missing := (set(students or []) - {r["student_id"] for r in rows}):
            raise ValidationError(
                "Some students are not enrolled in this course, semester and year.",
                details={"student_ids": [f"{len(student_ids_missing)} not eligible."]},
            )
        targets = [r["student_id"] for r in rows if not r["already_assigned"]]
        created: list[str] = []
        with conn.transaction():
            for student_id in targets:
                row = conn.execute(
                    """
                    insert into public.student_fees
                        (institution_id, student_id, fee_structure_id, academic_year_id,
                         semester_number, name, category, amount_due, due_date,
                         late_fee_amount, late_fee_grace_days, assigned_by)
                    values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    on conflict (student_id, fee_structure_id) do nothing
                    returning id::text
                    """,
                    (
                        institution,
                        student_id,
                        structure_id,
                        structure["academic_year_id"],
                        structure["semester_number"],
                        structure["name"],
                        structure["category"],
                        structure["amount"],
                        structure["due_date"],
                        structure["late_fee_amount"],
                        structure["late_fee_grace_days"],
                        user.profile_id,
                    ),
                ).fetchone()
                if row:
                    created.append(row[0])
            if not created:
                return {"assigned": 0, "already_assigned": len(rows), "student_fee_ids": []}
            audit_service.record(
                conn,
                "fee.assigned",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="fee_structure",
                entity_id=structure_id,
                metadata={
                    "name": structure["name"],
                    "assigned": len(created),
                    "already_assigned": len(rows) - len(targets),
                    "division_ids": divisions,
                    "amount": str(structure["amount"]),
                },
            )
    return {
        "assigned": len(created),
        "already_assigned": len(rows) - len(targets),
        "student_fee_ids": created,
    }
