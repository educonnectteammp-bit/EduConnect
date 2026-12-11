"""Academic structure administration: departments, courses, academic years,
semesters, divisions and subjects.

Each resource is described once (ResourceSpec) and served by the same list / get /
create / update / delete functions, so the rules are uniform:

* every query is limited to the institution the admin acts on (admin_common);
* references (e.g. a course's department) must be live records of that institution;
* fields that other records depend on cannot change after creation (a semester's
  course, a division's semester...): moving them would silently break enrollments,
  assignments and attendance history;
* records still in use cannot be deleted (409 with the reason); records with a
  deleted_at column are soft-deleted, the rest are removed;
* every change is written to audit_logs in the same transaction.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import (
    db,
    institution_scope,
    integrity_error,
    like,
    page_meta,
    serialise,
    sort_clause,
)
from utils.errors import ConflictError, NotFoundError
from utils.validation import (
    Errors,
    bool_field,
    choice_field,
    code_field,
    date_field,
    decimal_field,
    int_field,
    string_field,
    uuid_field,
)

FieldKind = Literal["text", "code", "int", "decimal", "date", "bool", "choice", "ref"]


@dataclass(frozen=True)
class FieldSpec:
    name: str
    kind: FieldKind
    required: bool = True
    max_length: int = 200
    minimum: float | None = None
    maximum: float | None = None
    choices: tuple[str, ...] = ()
    ref_table: str | None = None  # institution-scoped table the uuid must exist in
    editable: bool = True  # may change after creation
    default: Any = None
    pattern: str | None = None  # extra regex for text fields
    pattern_message: str = "Contains characters that are not allowed."


Validator = Callable[[psycopg.Connection, str, dict[str, Any], dict[str, Any] | None, Errors], None]
AfterWrite = Callable[[psycopg.Connection, str, str, dict[str, Any]], None]


@dataclass(frozen=True)
class ResourceSpec:
    name: str
    table: str
    label: str
    fields: tuple[FieldSpec, ...]
    select: str  # columns, table alias "t"
    joins: str = ""
    sorts: dict[str, str] = field(default_factory=dict)
    default_sort: str = "name"
    search: tuple[str, ...] = ()
    filters: dict[str, str] = field(default_factory=dict)  # ?param -> uuid column
    soft_delete: bool = True
    in_use: tuple[tuple[str, str], ...] = ()  # (exists-query using %(id)s, reason)
    validate: Validator | None = None
    after_write: AfterWrite | None = None
    title_field: str = "name"


# ------------------------------------------------------------------ validators


def _validate_year(
    conn: psycopg.Connection,
    institution: str,
    values: dict[str, Any],
    existing: dict[str, Any] | None,
    errors: Errors,
) -> None:
    starts = values.get("starts_on", existing and existing.get("starts_on"))
    ends = values.get("ends_on", existing and existing.get("ends_on"))
    if starts and ends and str(ends) <= str(starts):
        errors.add("ends_on", "Must be after the start date.")


def _course_duration(conn: psycopg.Connection, course_id: str) -> int | None:
    row = conn.execute(
        "select duration_semesters from public.courses where id = %s", (course_id,)
    ).fetchone()
    return int(row[0]) if row else None


def _validate_semester(
    conn: psycopg.Connection,
    institution: str,
    values: dict[str, Any],
    existing: dict[str, Any] | None,
    errors: Errors,
) -> None:
    course_id = values.get("course_id") or (existing and existing.get("course_id"))
    number = values.get("number") or (existing and existing.get("number"))
    duration = _course_duration(conn, str(course_id)) if course_id else None
    if duration is not None and number is not None and int(number) > duration:
        errors.add("number", f"The course has {duration} semesters.")
    starts = values.get("starts_on", existing and existing.get("starts_on"))
    ends = values.get("ends_on", existing and existing.get("ends_on"))
    if starts and ends and str(ends) <= str(starts):
        errors.add("ends_on", "Must be after the start date.")


def _validate_subject(
    conn: psycopg.Connection,
    institution: str,
    values: dict[str, Any],
    existing: dict[str, Any] | None,
    errors: Errors,
) -> None:
    course_id = values.get("course_id") or (existing and existing.get("course_id"))
    number = values.get("semester_number") or (existing and existing.get("semester_number"))
    duration = _course_duration(conn, str(course_id)) if course_id else None
    if duration is not None and number is not None and int(number) > duration:
        errors.add("semester_number", f"The course has {duration} semesters.")


def _single_current_year(
    conn: psycopg.Connection, institution: str, row_id: str, values: dict[str, Any]
) -> None:
    """Making a year current un-marks the previous one (one current year per college)."""
    if values.get("is_current"):
        conn.execute(
            """
            update public.academic_years set is_current = false
            where institution_id = %s and id <> %s and is_current
            """,
            (institution, row_id),
        )


def _set_current_year_first(
    conn: psycopg.Connection, institution: str, values: dict[str, Any]
) -> None:
    if values.get("is_current"):
        conn.execute(
            "update public.academic_years set is_current = false "
            "where institution_id = %s and is_current",
            (institution,),
        )


# ------------------------------------------------------------------- resources

DIVISION_NAME = r"^[A-Za-z0-9 -]{1,20}$"
YEAR_LABEL = r"^[0-9]{4}-[0-9]{2}$"

RESOURCES: dict[str, ResourceSpec] = {
    "departments": ResourceSpec(
        name="departments",
        table="departments",
        label="Department",
        fields=(
            FieldSpec("name", "text", max_length=200),
            FieldSpec("code", "code"),
        ),
        select="""
            t.id, t.name, t.code, t.created_at, t.updated_at,
            (select count(*) from public.courses c
              where c.department_id = t.id and c.deleted_at is null) as course_count,
            (select count(*) from public.teachers te
              where te.department_id = t.id and te.deleted_at is null) as teacher_count
        """,
        sorts={"name": "lower(t.name)", "code": "t.code", "created_at": "t.created_at"},
        search=("t.name", "t.code"),
        in_use=(
            (
                "select 1 from public.courses where department_id = %(id)s and deleted_at is null",
                "It still has courses. Move or delete them first.",
            ),
            (
                "select 1 from public.teachers where department_id = %(id)s and deleted_at is null",
                "Teachers still belong to it. Move them to another department first.",
            ),
        ),
    ),
    "courses": ResourceSpec(
        name="courses",
        table="courses",
        label="Course",
        fields=(
            FieldSpec("department_id", "ref", ref_table="departments"),
            FieldSpec("name", "text"),
            FieldSpec("code", "code"),
            FieldSpec(
                "level",
                "choice",
                choices=("certificate", "diploma", "undergraduate", "postgraduate"),
                default="diploma",
            ),
            FieldSpec("duration_semesters", "int", minimum=1, maximum=12, editable=False),
        ),
        select="""
            t.id, t.name, t.code, t.level, t.duration_semesters, t.created_at, t.updated_at,
            t.department_id, d.name as department_name,
            (select count(*) from public.students s
              where s.course_id = t.id and s.deleted_at is null) as student_count,
            (select count(*) from public.subjects su
              where su.course_id = t.id and su.deleted_at is null) as subject_count
        """,
        joins="join public.departments d on d.id = t.department_id",
        sorts={
            "name": "lower(t.name)",
            "code": "t.code",
            "department": "lower(d.name)",
            "level": "t.level",
        },
        search=("t.name", "t.code"),
        filters={"department_id": "t.department_id"},
        in_use=(
            (
                "select 1 from public.students where course_id = %(id)s and deleted_at is null",
                "Students are on this course.",
            ),
            (
                "select 1 from public.subjects where course_id = %(id)s and deleted_at is null",
                "It still has subjects. Delete them first.",
            ),
            (
                "select 1 from public.semesters where course_id = %(id)s",
                "Semesters have been created for it.",
            ),
        ),
    ),
    "academic-years": ResourceSpec(
        name="academic-years",
        table="academic_years",
        label="Academic year",
        title_field="label",
        fields=(
            FieldSpec(
                "label",
                "text",
                max_length=7,
                pattern=YEAR_LABEL,
                pattern_message="Use the form 2026-27.",
            ),
            FieldSpec("starts_on", "date"),
            FieldSpec("ends_on", "date"),
            FieldSpec("is_current", "bool", default=False),
        ),
        select="""
            t.id, t.label, t.starts_on, t.ends_on, t.is_current, t.created_at, t.updated_at,
            (select count(*) from public.semesters s where s.academic_year_id = t.id)
                as semester_count
        """,
        sorts={"label": "t.label", "starts_on": "t.starts_on"},
        default_sort="-starts_on",
        search=("t.label",),
        soft_delete=False,
        in_use=(
            (
                "select 1 from public.semesters where academic_year_id = %(id)s",
                "Semesters belong to this year.",
            ),
            (
                "select 1 from public.fee_structures where academic_year_id = %(id)s",
                "Fee structures belong to this year.",
            ),
        ),
        validate=_validate_year,
        after_write=_single_current_year,
    ),
    "semesters": ResourceSpec(
        name="semesters",
        table="semesters",
        label="Semester",
        fields=(
            FieldSpec("academic_year_id", "ref", ref_table="academic_years", editable=False),
            FieldSpec("course_id", "ref", ref_table="courses", editable=False),
            FieldSpec("number", "int", minimum=1, maximum=12, editable=False),
            FieldSpec("name", "text", max_length=100),
            FieldSpec("starts_on", "date", required=False),
            FieldSpec("ends_on", "date", required=False),
            FieldSpec("is_current", "bool", default=False),
        ),
        select="""
            t.id, t.number, t.name, t.starts_on, t.ends_on, t.is_current,
            t.created_at, t.updated_at,
            t.academic_year_id, ay.label as academic_year,
            t.course_id, c.name as course_name, c.code as course_code,
            (select count(*) from public.divisions dv
              where dv.semester_id = t.id and dv.deleted_at is null) as division_count
        """,
        joins="""
            join public.academic_years ay on ay.id = t.academic_year_id
            join public.courses c on c.id = t.course_id
        """,
        sorts={
            "number": "t.number",
            "name": "lower(t.name)",
            "course": "lower(c.name)",
            "academic_year": "ay.starts_on",
        },
        default_sort="number",
        search=("t.name", "c.name", "c.code"),
        filters={"academic_year_id": "t.academic_year_id", "course_id": "t.course_id"},
        soft_delete=False,
        in_use=(
            (
                "select 1 from public.divisions where semester_id = %(id)s",
                "It has divisions.",
            ),
            (
                "select 1 from public.student_enrollments where semester_id = %(id)s",
                "Students are enrolled in it.",
            ),
            (
                "select 1 from public.examinations where semester_id = %(id)s",
                "Examinations belong to it.",
            ),
        ),
        validate=_validate_semester,
    ),
    "divisions": ResourceSpec(
        name="divisions",
        table="divisions",
        label="Division",
        fields=(
            FieldSpec("semester_id", "ref", ref_table="semesters", editable=False),
            FieldSpec(
                "name",
                "text",
                max_length=20,
                pattern=DIVISION_NAME,
                pattern_message="Use letters, digits, spaces or '-'.",
            ),
            FieldSpec("code", "code", max_length=30),
            FieldSpec("capacity", "int", required=False, minimum=1, maximum=500),
        ),
        select="""
            t.id, t.name, t.code, t.capacity, t.created_at, t.updated_at,
            t.semester_id, sem.number as semester_number, sem.name as semester_name,
            ay.label as academic_year, c.id as course_id, c.name as course_name,
            (select count(*) from public.student_enrollments e
              where e.division_id = t.id and e.status = 'active') as student_count,
            (select te_p.full_name from public.teacher_assignments ta
               join public.teachers te on te.id = ta.teacher_id
               join public.profiles te_p on te_p.id = te.profile_id
              where ta.division_id = t.id and ta.is_active
                and ta.assignment_type = 'class_teacher') as class_teacher_name
        """,
        joins="""
            join public.semesters sem on sem.id = t.semester_id
            join public.academic_years ay on ay.id = sem.academic_year_id
            join public.courses c on c.id = sem.course_id
        """,
        sorts={
            "name": "lower(t.name)",
            "code": "t.code",
            "semester": "sem.number",
            "course": "lower(c.name)",
        },
        default_sort="code",
        search=("t.name", "t.code", "c.name"),
        filters={
            "semester_id": "t.semester_id",
            "course_id": "sem.course_id",
            "academic_year_id": "sem.academic_year_id",
        },
        in_use=(
            (
                "select 1 from public.student_enrollments "
                "where division_id = %(id)s and status = 'active'",
                "Students are enrolled in it.",
            ),
            (
                "select 1 from public.teacher_assignments where division_id = %(id)s and is_active",
                "Teachers are assigned to it. End their assignments first.",
            ),
        ),
    ),
    "subjects": ResourceSpec(
        name="subjects",
        table="subjects",
        label="Subject",
        fields=(
            FieldSpec("course_id", "ref", ref_table="courses", editable=False),
            FieldSpec("semester_number", "int", minimum=1, maximum=12, editable=False),
            FieldSpec("code", "code"),
            FieldSpec("name", "text"),
            FieldSpec(
                "subject_type",
                "choice",
                choices=("theory", "practical", "tutorial", "project"),
                default="theory",
            ),
            FieldSpec("credits", "decimal", required=False, minimum=0, maximum=99),
        ),
        select="""
            t.id, t.code, t.name, t.subject_type, t.credits, t.semester_number,
            t.created_at, t.updated_at, t.course_id, c.name as course_name,
            (select count(*) from public.teacher_assignments ta
              where ta.subject_id = t.id and ta.is_active) as teacher_count
        """,
        joins="join public.courses c on c.id = t.course_id",
        sorts={
            "code": "t.code",
            "name": "lower(t.name)",
            "semester": "t.semester_number",
            "course": "lower(c.name)",
        },
        default_sort="code",
        search=("t.code", "t.name"),
        filters={"course_id": "t.course_id"},
        in_use=(
            (
                "select 1 from public.teacher_assignments where subject_id = %(id)s and is_active",
                "Teachers are assigned to it. End their assignments first.",
            ),
        ),
        validate=_validate_subject,
    ),
}


def spec_for(resource: str) -> ResourceSpec:
    spec = RESOURCES.get(resource)
    if spec is None:
        raise NotFoundError()
    return spec


# ------------------------------------------------------------------- reading


def _base_query(spec: ResourceSpec) -> sql.Composed:
    deleted = sql.SQL(" and t.deleted_at is null") if spec.soft_delete else sql.SQL("")
    return (
        sql.SQL(
            "select {select}, count(*) over () as _total from public.{table} t {joins} "
            "where t.institution_id = %(institution)s"
        ).format(
            select=sql.SQL(spec.select),
            table=sql.Identifier(spec.table),
            joins=sql.SQL(spec.joins),
        )
        + deleted
    )


def list_rows(
    user: CurrentUser,
    resource: str,
    *,
    query: str | None,
    filters: dict[str, str],
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    spec = spec_for(resource)
    order = sort_clause(spec.sorts, spec.default_sort)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        statement = _base_query(spec)
        params: dict[str, Any] = {"institution": institution}
        if query and spec.search:
            ors = sql.SQL(" or ").join(
                sql.SQL("{} ilike %(q)s").format(sql.SQL(column)) for column in spec.search
            )
            statement += sql.SQL(" and (") + ors + sql.SQL(")")
            params["q"] = like(query)
        for param, value in filters.items():
            column = spec.filters.get(param)
            if column is None:
                continue
            statement += sql.SQL(" and {} = %({})s").format(sql.SQL(column), sql.SQL(param))
            params[param] = value
        statement += (
            sql.SQL(" order by ") + order + sql.SQL(", t.id limit %(limit)s offset %(offset)s")
        )
        params.update({"limit": page_size, "offset": (page - 1) * page_size})
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(statement, params)
            rows = cur.fetchall()
    return [serialise(r) for r in rows], page_meta(page, page_size, rows)


def _fetch(
    conn: psycopg.Connection, spec: ResourceSpec, institution: str, row_id: str
) -> dict[str, Any]:
    statement = _base_query(spec) + sql.SQL(" and t.id = %(id)s")
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(statement, {"institution": institution, "id": row_id})
        row = cur.fetchone()
    if row is None:
        raise NotFoundError(f"{spec.label} not found.")
    return row


def get_row(user: CurrentUser, resource: str, row_id: str) -> dict[str, Any]:
    spec = spec_for(resource)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        return serialise(_fetch(conn, spec, institution, row_id))


# ------------------------------------------------------------------- writing


def _clean(
    spec: ResourceSpec, body: dict[str, Any], *, partial: bool, errors: Errors
) -> dict[str, Any]:
    """Validate the request body against the spec. Partial (PATCH) only reads sent fields
    and refuses changes to fields that are fixed after creation."""
    import re

    values: dict[str, Any] = {}
    for f in spec.fields:
        if partial and f.name not in body:
            continue
        if partial and not f.editable:
            errors.add(f.name, "This cannot be changed after creation.")
            continue
        required = f.required and not partial
        if f.kind == "text":
            value: Any = string_field(
                body,
                f.name,
                errors,
                required=required or (partial and f.required),
                max_length=f.max_length,
            )
            if value is not None and f.pattern and not re.match(f.pattern, value):
                errors.add(f.name, f.pattern_message)
                continue
            if (
                value is not None
                and len(value) < 2
                and f.name == "name"
                and spec.name != "divisions"
            ):
                errors.add(f.name, "Use at least 2 characters.")
                continue
        elif f.kind == "code":
            value = code_field(
                body,
                f.name,
                errors,
                required=required or (partial and f.required),
                max_length=f.max_length,
            )
        elif f.kind == "int":
            value = int_field(
                body,
                f.name,
                errors,
                required=required or (partial and f.required),
                minimum=int(f.minimum) if f.minimum is not None else None,
                maximum=int(f.maximum) if f.maximum is not None else None,
            )
        elif f.kind == "decimal":
            value = decimal_field(
                body, f.name, errors, required=required, minimum=f.minimum, maximum=f.maximum
            )
        elif f.kind == "date":
            value = date_field(body, f.name, errors, required=required or (partial and f.required))
        elif f.kind == "bool":
            value = bool_field(body, f.name, errors, default=bool(f.default))
        elif f.kind == "choice":
            if body.get(f.name) is None and f.default is not None and not partial:
                value = f.default
            else:
                value = choice_field(body, f.name, f.choices, errors)
        else:  # ref
            value = uuid_field(body, f.name, errors, required=required or (partial and f.required))
        values[f.name] = value
    return values


def _check_refs(
    conn: psycopg.Connection,
    spec: ResourceSpec,
    institution: str,
    values: dict[str, Any],
    errors: Errors,
) -> None:
    for f in spec.fields:
        if f.kind != "ref" or values.get(f.name) is None or f.ref_table is None:
            continue
        ref = RESOURCES.get(f.ref_table.replace("_", "-"))
        live_only = ref is None or ref.soft_delete
        query = sql.SQL("select 1 from public.{} where id = %s and institution_id = %s").format(
            sql.Identifier(f.ref_table)
        )
        if live_only:
            query += sql.SQL(" and deleted_at is null")
        row = conn.execute(query, (values[f.name], institution)).fetchone()
        if row is None:
            errors.add(f.name, "Choose an existing record.")


def create_row(user: CurrentUser, resource: str, body: dict[str, Any]) -> dict[str, Any]:
    spec = spec_for(resource)
    errors = Errors()
    values = _clean(spec, body, partial=False, errors=errors)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            _check_refs(conn, spec, institution, values, errors)
            if spec.validate:
                spec.validate(conn, institution, values, None, errors)
            errors.raise_if_any()
            if spec.name == "academic-years":
                _set_current_year_first(conn, institution, values)
            columns = ["institution_id", *values.keys()]
            statement = sql.SQL("insert into public.{} ({}) values ({}) returning id::text").format(
                sql.Identifier(spec.table),
                sql.SQL(", ").join(sql.Identifier(c) for c in columns),
                sql.SQL(", ").join(sql.Placeholder() for _ in columns),
            )
            row = conn.execute(statement, [institution, *values.values()]).fetchone()
            assert row is not None
            row_id = row[0]
            if spec.after_write:
                spec.after_write(conn, institution, row_id, values)
            audit_service.record(
                conn,
                f"{spec.table}.created",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type=spec.table,
                entity_id=row_id,
                metadata={k: serialise(v) for k, v in values.items()},
            )
            return serialise(_fetch(conn, spec, institution, row_id))
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc


def update_row(
    user: CurrentUser, resource: str, row_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    spec = spec_for(resource)
    errors = Errors()
    values = _clean(spec, body, partial=True, errors=errors)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            existing = _fetch(conn, spec, institution, row_id)
            if not values:
                return serialise(existing)
            _check_refs(conn, spec, institution, values, errors)
            if spec.validate:
                spec.validate(conn, institution, values, existing, errors)
            errors.raise_if_any()
            if spec.name == "academic-years" and values.get("is_current"):
                _single_current_year(conn, institution, row_id, values)
            changes = {
                k: v for k, v in values.items() if serialise(existing.get(k)) != serialise(v)
            }
            if changes:
                statement = sql.SQL(
                    "update public.{} set {} where id = %s and institution_id = %s"
                ).format(
                    sql.Identifier(spec.table),
                    sql.SQL(", ").join(
                        sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder())
                        for k in changes
                    ),
                )
                conn.execute(statement, [*changes.values(), row_id, institution])
                audit_service.record(
                    conn,
                    f"{spec.table}.updated",
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                    entity_type=spec.table,
                    entity_id=row_id,
                    metadata={
                        "changes": {
                            k: {"from": serialise(existing.get(k)), "to": serialise(v)}
                            for k, v in changes.items()
                        }
                    },
                )
            return serialise(_fetch(conn, spec, institution, row_id))
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc


def delete_row(user: CurrentUser, resource: str, row_id: str) -> None:
    spec = spec_for(resource)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        existing = _fetch(conn, spec, institution, row_id)
        reasons = [
            reason
            for query, reason in spec.in_use
            if conn.execute(query, {"id": row_id}).fetchone() is not None  # type: ignore[arg-type]
        ]
        if reasons:
            raise ConflictError(
                f"This {spec.label.lower()} is still in use. " + " ".join(reasons),
                code="in_use",
                details={"reasons": reasons},
            )
        if spec.soft_delete:
            conn.execute(
                sql.SQL("update public.{} set deleted_at = now() where id = %s").format(
                    sql.Identifier(spec.table)
                ),
                (row_id,),
            )
        else:
            conn.execute(
                sql.SQL("delete from public.{} where id = %s").format(sql.Identifier(spec.table)),
                (row_id,),
            )
        audit_service.record(
            conn,
            f"{spec.table}.deleted",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type=spec.table,
            entity_id=row_id,
            metadata={"title": existing.get(spec.title_field)},
        )


def options(user: CurrentUser) -> dict[str, list[dict[str, Any]]]:
    """Everything the admin forms need for their dropdowns, in one round trip."""
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        p = {"i": institution}
        cur.execute(
            "select id::text, name, code from public.departments "
            "where institution_id = %(i)s and deleted_at is null order by name",
            p,
        )
        departments = cur.fetchall()
        cur.execute(
            "select id::text, name, code, duration_semesters, department_id::text "
            "from public.courses where institution_id = %(i)s and deleted_at is null order by name",
            p,
        )
        courses = cur.fetchall()
        cur.execute(
            "select id::text, label, is_current, starts_on, ends_on from public.academic_years "
            "where institution_id = %(i)s order by starts_on desc",
            p,
        )
        years = cur.fetchall()
        cur.execute(
            """
            select s.id::text, s.number, s.name, s.is_current, s.course_id::text,
                   s.academic_year_id::text, ay.label as academic_year, c.code as course_code
            from public.semesters s
            join public.academic_years ay on ay.id = s.academic_year_id
            join public.courses c on c.id = s.course_id
            where s.institution_id = %(i)s
            order by ay.starts_on desc, c.code, s.number
            """,
            p,
        )
        semesters = cur.fetchall()
        cur.execute(
            """
            select d.id::text, d.name, d.code, d.semester_id::text, s.course_id::text,
                   s.number as semester_number, ay.label as academic_year
            from public.divisions d
            join public.semesters s on s.id = d.semester_id
            join public.academic_years ay on ay.id = s.academic_year_id
            where d.institution_id = %(i)s and d.deleted_at is null
            order by ay.starts_on desc, d.code
            """,
            p,
        )
        divisions = cur.fetchall()
        cur.execute(
            "select id::text, code, name, course_id::text, semester_number, subject_type "
            "from public.subjects where institution_id = %(i)s and deleted_at is null "
            "order by code",
            p,
        )
        subjects = cur.fetchall()
    return serialise(
        {
            "departments": departments,
            "courses": courses,
            "academic_years": years,
            "semesters": semesters,
            "divisions": divisions,
            "subjects": subjects,
        }
    )
