"""Examinations, examination types, grading schemes and papers (Phase 6, ADR-026).

College administrators (exams.manage), limited to their institution and audited:

* Examination types: the college's kinds of examination with default internal /
  external parts. Created with defaults for every college; edited, never deleted
  (deactivated instead). Changing a type never changes papers already created.
* Grading schemes: percentage bands (class-based by default). A scheme used by a
  published examination is locked, so a published grade can never change silently.
* Examinations: draft -> scheduled -> published, or cancelled with a reason before
  publication. Drafts are visible to administrators only; teachers and families see
  an examination once it is scheduled. Marks can be entered once it is scheduled.
* Papers (examination_subjects): a subject with its date, time, venue and an
  internal and/or external part, each with maximum and passing marks. Parts default
  from the examination type. A paper with marks cannot lose a part or drop a maximum
  below marks already entered (database trigger), and nothing changes after
  publication.
"""

from __future__ import annotations

from datetime import time
from decimal import Decimal
from typing import Any

import psycopg
from psycopg import errors as pg_errors
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import audit_service, notify
from services import exam_calc as calc
from services.admin_common import db, institution_scope, like, page_meta, serialise
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.validation import (
    Errors,
    bool_field,
    date_field,
    int_field,
    present,
    string_field,
    uuid_field,
)

STATUSES = ("draft", "scheduled", "published", "cancelled")
TYPE_CODE_CHARS = set("abcdefghijklmnopqrstuvwxyz0123456789_")


def reject_unknown(body: dict[str, Any], allowed: frozenset[str], errors: Errors) -> None:
    for key in body:
        if key not in allowed:
            errors.add(key, "Unknown field.")


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    action: str,
    entity_type: str,
    entity_id: str,
    metadata: dict[str, Any] | None = None,
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution,
        entity_type=entity_type,
        entity_id=entity_id,
        metadata=serialise(metadata or {}),
    )


def _db_error(exc: psycopg.Error) -> Exception:
    """Constraint and trigger failures as readable API errors."""
    diag = getattr(exc, "diag", None)
    constraint = getattr(diag, "constraint_name", None) or ""
    text = str(getattr(diag, "message_primary", "") or exc)
    if isinstance(exc, pg_errors.UniqueViolation):
        messages = {
            "examinations_name_key": (
                "name",
                "Another examination of this semester has this name.",
            ),
            "examination_subjects_examination_id_subject_id_key": (
                "subject_id",
                "This subject is already in the examination.",
            ),
            "examination_types_institution_id_code_key": ("code", "Another type uses this code."),
            "examination_types_name_key": ("name", "Another type has this name."),
            "grading_schemes_name_key": ("name", "Another grading scheme has this name."),
        }
        field, message = messages.get(constraint, ("", "This record already exists."))
        return ConflictError(
            message, code="duplicate", details={field: [message]} if field else None
        )
    if "is not part of the semester" in text:
        return ValidationError(
            "This subject is not taught in the examination's course and semester.",
            details={"subject_id": ["Choose a subject of the examination's semester."]},
        )
    if "do not fit the new maximum marks" in text:
        return ConflictError(
            "Marks already entered do not fit these maximum marks. Lower marks first, or keep "
            "the part.",
            code="marks_exist",
        )
    if isinstance(exc, pg_errors.ForeignKeyViolation):
        return ValidationError("A linked record does not exist or belongs elsewhere.")
    if isinstance(exc, pg_errors.CheckViolation | pg_errors.RaiseException):
        return ValidationError("Some values are not allowed.")
    return exc


# ------------------------------------------------------------------ loaders

_EXAM_SELECT = """
select ex.id::text as id, ex.name, ex.description, ex.status,
       ex.semester_id::text as semester_id, sem.number as semester_number,
       sem.name as semester_name, c.id::text as course_id, c.code as course_code,
       c.name as course_name, ay.id::text as academic_year_id, ay.label as academic_year,
       ex.examination_type_id::text as examination_type_id, t.code as exam_type,
       t.name as exam_type_name, ex.grading_scheme_id::text as grading_scheme_id,
       g.name as grading_scheme_name, ex.starts_on, ex.ends_on, ex.result_published_at,
       ex.result_version, ex.cancelled_at, ex.cancel_reason, ex.created_at, ex.updated_at,
       (select count(*) from public.examination_subjects es
         where es.examination_id = ex.id)::int as paper_count
from public.examinations ex
join public.semesters sem on sem.id = ex.semester_id
join public.courses c on c.id = sem.course_id
join public.academic_years ay on ay.id = sem.academic_year_id
join public.examination_types t on t.id = ex.examination_type_id
join public.grading_schemes g on g.id = ex.grading_scheme_id
"""

_PAPER_SELECT = """
select es.id::text as id, es.examination_id::text as examination_id,
       es.subject_id::text as subject_id, sub.code as subject_code, sub.name as subject_name,
       sub.subject_type, es.exam_date, es.start_time, es.end_time, es.venue, es.max_marks,
       es.passing_marks, es.internal_max_marks, es.internal_passing_marks,
       es.external_max_marks, es.external_passing_marks
from public.examination_subjects es
join public.subjects sub on sub.id = es.subject_id
"""


def load_exam(
    conn: psycopg.Connection, institution: str, exam_id: str, *, lock: bool = False
) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        if lock:
            cur.execute(
                "select 1 from public.examinations where id = %s and institution_id = %s"
                " for update",
                (exam_id, institution),
            )
        cur.execute(
            _EXAM_SELECT + " where ex.id = %s and ex.institution_id = %s and ex.deleted_at is null",
            (exam_id, institution),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Examination not found.")
    return row


def load_papers(conn: psycopg.Connection, exam_id: str) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _PAPER_SELECT
            + " where es.examination_id = %s order by es.exam_date nulls last, es.start_time"
            " nulls last, sub.code",
            (exam_id,),
        )
        return cur.fetchall()


def load_paper(conn: psycopg.Connection, institution: str, paper_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _PAPER_SELECT + " where es.id = %s and es.institution_id = %s", (paper_id, institution)
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Paper not found.")
    return row


def load_bands(conn: psycopg.Connection, scheme_id: str) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select label, min_percentage, grade_point, is_pass from public.grading_bands"
            " where scheme_id = %s order by min_percentage desc",
            (scheme_id,),
        )
        return cur.fetchall()


def paper_progress(conn: psycopg.Connection, exam: dict[str, Any]) -> list[dict[str, Any]]:
    """One row per paper and division with enrolled students: roster size, complete
    marks, the sheet's status and the subject teachers assigned."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select es.id::text as examination_subject_id, d.id::text as division_id,
                   d.code as division_code, d.name as division_name,
                   count(se.student_id)::int as students,
                   count(m.id) filter (
                       where (es.internal_max_marks is null or m.internal_marks is not null
                              or m.internal_absent)
                         and (es.external_max_marks is null or m.external_marks is not null
                              or m.external_absent))::int as entered,
                   coalesce(ms.status, 'draft') as status, ms.submitted_at,
                   sp.full_name as submitted_by_name, ms.reopen_count, ms.reopen_reason,
                   (select string_agg(tp.full_name, ', ' order by tp.full_name)
                      from public.teacher_assignments ta
                      join public.teachers t on t.id = ta.teacher_id
                      join public.profiles tp on tp.id = t.profile_id
                     where ta.division_id = d.id and ta.subject_id = es.subject_id
                       and ta.is_active and ta.assignment_type = 'subject') as teachers
            from public.examination_subjects es
            join public.divisions d on d.semester_id = %(sem)s and d.deleted_at is null
            join public.student_enrollments se
              on se.division_id = d.id and se.semester_id = %(sem)s and se.status <> 'withdrawn'
            join public.students s on s.id = se.student_id and s.deleted_at is null
            left join public.marks m
              on m.examination_subject_id = es.id and m.student_id = se.student_id
            left join public.mark_sheets ms
              on ms.examination_subject_id = es.id and ms.division_id = d.id
            left join public.profiles sp on sp.id = ms.submitted_by
            where es.examination_id = %(exam)s
            group by es.id, d.id, ms.id, sp.full_name
            order by d.code
            """,
            {"sem": exam["semester_id"], "exam": exam["id"]},
        )
        return cur.fetchall()


def readiness(progress: list[dict[str, Any]], papers: list[dict[str, Any]]) -> dict[str, Any]:
    """What still blocks publication."""
    issues: list[str] = []
    names = {p["id"]: p["subject_code"] for p in papers}
    if not papers:
        issues.append("Add at least one paper.")
    if papers and not progress:
        issues.append("No students are enrolled in this semester.")
    for row in progress:
        label = f"{names.get(row['examination_subject_id'], 'Paper')} {row['division_code']}"
        if row["entered"] < row["students"]:
            issues.append(
                f"{label}: marks missing for {row['students'] - row['entered']} student(s)."
            )
        elif row["status"] != "submitted":
            issues.append(f"{label}: marks not submitted yet.")
    submitted = sum(1 for r in progress if r["status"] == "submitted")
    return {
        "ready": not issues,
        "issues": issues,
        "sheets": len(progress),
        "submitted": submitted,
    }


def _scheme_row(conn: psycopg.Connection, institution: str, scheme_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, name from public.grading_schemes"
            " where id = %s and institution_id = %s and deleted_at is null",
            (scheme_id, institution),
        )
        row = cur.fetchone()
    if row is None:
        raise ValidationError(details={"grading_scheme_id": ["Choose a grading scheme."]})
    return row


def _type_row(
    conn: psycopg.Connection, institution: str, type_id: str, *, active_only: bool = True
) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select * from public.examination_types where id = %s and institution_id = %s",
            (type_id, institution),
        )
        row = cur.fetchone()
    if row is None or (active_only and not row["is_active"]):
        raise ValidationError(
            details={"examination_type_id": ["Choose an active examination type."]}
        )
    return row


# ------------------------------------------------------------------ parts

PART_FIELDS = (
    "internal_max_marks",
    "internal_passing_marks",
    "external_max_marks",
    "external_passing_marks",
)


def parse_parts(body: dict[str, Any], errors: Errors) -> dict[str, Decimal | None]:
    """The four part fields. A part is included when its maximum is given; its passing
    marks are then required and cannot exceed the maximum."""
    out: dict[str, Decimal | None] = {}
    for part in calc.PARTS:
        max_key, pass_key = f"{part}_max_marks", f"{part}_passing_marks"
        maximum = calc.marks_value(body.get(max_key), max_key, errors, allow_zero=False)
        passing = calc.marks_value(body.get(pass_key), pass_key, errors)
        if maximum is None and passing is not None and max_key not in errors.fields:
            errors.add(max_key, "Enter the maximum marks for this part, or leave both empty.")
        if maximum is not None and passing is None and pass_key not in errors.fields:
            errors.add(pass_key, "Enter the passing marks for this part.")
        if maximum is not None and passing is not None and passing > maximum:
            errors.add(pass_key, "Passing marks cannot be more than the maximum.")
        out[max_key], out[pass_key] = maximum, passing
    if (
        out["internal_max_marks"] is None
        and out["external_max_marks"] is None
        and not any(k in errors.fields for k in PART_FIELDS)
    ):
        errors.add("internal_max_marks", "Include an internal part, an external part or both.")
    return out


def _type_parts(type_row: dict[str, Any]) -> dict[str, Decimal | None]:
    return {
        key: (calc.dec(type_row[key]) if type_row[key] is not None else None) for key in PART_FIELDS
    }


def _time(body: dict[str, Any], name: str, errors: Errors) -> str | None:
    value = body.get(name)
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    try:
        return (
            time.fromisoformat(str(value).strip())
            .replace(second=0, microsecond=0)
            .isoformat(timespec="minutes")
        )
    except ValueError:
        errors.add(name, "Enter a time as HH:MM.")
        return None


# ------------------------------------------------------------------ examination types

TYPE_FIELDS = frozenset(
    {
        "code",
        "name",
        "description",
        "has_internal",
        "has_external",
        *PART_FIELDS,
        "counts_in_progress",
        "is_active",
        "sort_order",
    }
)


def list_types(user: CurrentUser) -> list[dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            """
            select t.id::text as id, t.code, t.name, t.description, t.has_internal,
                   t.has_external, t.internal_max_marks, t.internal_passing_marks,
                   t.external_max_marks, t.external_passing_marks, t.counts_in_progress,
                   t.is_active, t.sort_order,
                   (select count(*) from public.examinations e
                     where e.examination_type_id = t.id and e.deleted_at is null)::int
                       as examination_count
            from public.examination_types t
            where t.institution_id = %s
            order by t.sort_order, t.name
            """,
            (institution,),
        )
        return serialise(cur.fetchall())


def _type_values(
    body: dict[str, Any], errors: Errors, current: dict[str, Any] | None
) -> dict[str, Any]:
    def keep(key: str) -> Any:
        return current[key] if current is not None else None

    values: dict[str, Any] = {}
    if current is None:
        code = body.get("code")
        if (
            not isinstance(code, str)
            or not 2 <= len(code) <= 40
            or not set(code) <= TYPE_CODE_CHARS
        ):
            errors.add("code", "Use 2-40 lowercase letters, digits or underscores.")
        values["code"] = code
    elif "code" in body and body["code"] != current["code"]:
        errors.add("code", "The code of a type cannot change.")
    values["name"] = (
        string_field(body, "name", errors, max_length=100)
        if "name" in body or current is None
        else keep("name")
    )
    if values["name"] is not None and len(values["name"]) < 2:
        errors.add("name", "Enter at least 2 characters.")
    values["description"] = (
        string_field(body, "description", errors, required=False, max_length=500)
        if "description" in body
        else keep("description")
    )
    for flag, default in (("counts_in_progress", True), ("is_active", True)):
        values[flag] = bool_field(
            body, flag, errors, default=default if current is None else current[flag]
        )
    values["sort_order"] = (
        int_field(body, "sort_order", errors, required=False, minimum=0, maximum=999)
        if "sort_order" in body
        else keep("sort_order")
    ) or 0
    if any(k in body for k in (*PART_FIELDS, "has_internal", "has_external")) or current is None:
        merged = {k: body.get(k, keep(k)) for k in PART_FIELDS}
        has_internal = bool_field(
            body, "has_internal", errors, default=bool(keep("has_internal")) if current else False
        )
        has_external = bool_field(
            body, "has_external", errors, default=bool(keep("has_external")) if current else True
        )
        if not has_internal:
            merged["internal_max_marks"] = merged["internal_passing_marks"] = None
        if not has_external:
            merged["external_max_marks"] = merged["external_passing_marks"] = None
        parts = parse_parts(merged, errors)
        if (
            has_internal
            and parts["internal_max_marks"] is None
            and "internal_max_marks" not in errors.fields
        ):
            errors.add("internal_max_marks", "Enter the internal maximum marks.")
        if (
            has_external
            and parts["external_max_marks"] is None
            and "external_max_marks" not in errors.fields
        ):
            errors.add("external_max_marks", "Enter the external maximum marks.")
        values.update(parts, has_internal=has_internal, has_external=has_external)
    else:
        values.update({k: keep(k) for k in (*PART_FIELDS, "has_internal", "has_external")})
    return values


def create_type(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, TYPE_FIELDS, errors)
    values = _type_values(body, errors, None)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        try:
            with conn.transaction():
                row = conn.execute(
                    """
                    insert into public.examination_types
                        (institution_id, code, name, description, has_internal, has_external,
                         internal_max_marks, internal_passing_marks, external_max_marks,
                         external_passing_marks, counts_in_progress, is_active, sort_order)
                    values (%(i)s, %(code)s, %(name)s, %(description)s, %(has_internal)s,
                            %(has_external)s, %(internal_max_marks)s, %(internal_passing_marks)s,
                            %(external_max_marks)s, %(external_passing_marks)s,
                            %(counts_in_progress)s, %(is_active)s, %(sort_order)s)
                    returning id::text
                    """,
                    {**values, "i": institution},
                ).fetchone()
                assert row is not None
                _audit(
                    conn, user, institution, "exam.type_created", "examination_type", row[0], values
                )
        except psycopg.Error as exc:
            raise _db_error(exc) from exc
    return _find(list_types(user), row[0])


def update_type(user: CurrentUser, type_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, TYPE_FIELDS, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "select * from public.examination_types where id = %s and institution_id = %s",
                (type_id, institution),
            )
            current = cur.fetchone()
        if current is None:
            raise NotFoundError("Examination type not found.")
        values = _type_values(body, errors, current)
        errors.raise_if_any()
        try:
            with conn.transaction():
                conn.execute(
                    """
                    update public.examination_types
                    set name = %(name)s, description = %(description)s,
                        has_internal = %(has_internal)s, has_external = %(has_external)s,
                        internal_max_marks = %(internal_max_marks)s,
                        internal_passing_marks = %(internal_passing_marks)s,
                        external_max_marks = %(external_max_marks)s,
                        external_passing_marks = %(external_passing_marks)s,
                        counts_in_progress = %(counts_in_progress)s, is_active = %(is_active)s,
                        sort_order = %(sort_order)s
                    where id = %(id)s
                    """,
                    {**values, "id": type_id},
                )
                _audit(
                    conn,
                    user,
                    institution,
                    "exam.type_updated",
                    "examination_type",
                    type_id,
                    values,
                )
        except psycopg.Error as exc:
            raise _db_error(exc) from exc
    return _find(list_types(user), type_id)


def _find(rows: list[dict[str, Any]], row_id: str) -> dict[str, Any]:
    for row in rows:
        if row["id"] == row_id:
            return row
    raise NotFoundError()  # pragma: no cover - just written


# ------------------------------------------------------------------ grading schemes

SCHEME_FIELDS = frozenset({"name", "description", "is_default", "bands"})


def list_schemes(user: CurrentUser) -> list[dict[str, Any]]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        return serialise(_schemes(conn, institution))


def _schemes(conn: psycopg.Connection, institution: str) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select g.id::text as id, g.name, g.description, g.is_default,
                   coalesce((select jsonb_agg(jsonb_build_object(
                                 'label', b.label, 'min_percentage', b.min_percentage,
                                 'grade_point', b.grade_point, 'is_pass', b.is_pass)
                                 order by b.min_percentage desc)
                             from public.grading_bands b where b.scheme_id = g.id), '[]')
                       as bands,
                   (select count(*) from public.examinations e
                     where e.grading_scheme_id = g.id and e.deleted_at is null)::int
                       as examination_count,
                   exists (select 1 from public.examinations e
                            where e.grading_scheme_id = g.id and e.result_version > 0)
                       as locked
            from public.grading_schemes g
            where g.institution_id = %s and g.deleted_at is null
            order by g.is_default desc, g.name
            """,
            (institution,),
        )
        return cur.fetchall()


def presets() -> list[dict[str, Any]]:
    return calc.GRADING_PRESETS


def _write_bands(
    conn: psycopg.Connection, institution: str, scheme_id: str, bands: list[calc.Band]
) -> None:
    conn.execute("delete from public.grading_bands where scheme_id = %s", (scheme_id,))
    for band in bands:
        conn.execute(
            """
            insert into public.grading_bands
                (institution_id, scheme_id, label, min_percentage, grade_point, is_pass)
            values (%s, %s, %s, %s, %s, %s)
            """,
            (
                institution,
                scheme_id,
                band.label,
                band.min_percentage,
                band.grade_point,
                band.is_pass,
            ),
        )


def _band_dicts(bands: list[calc.Band]) -> list[dict[str, Any]]:
    return [
        {
            "label": b.label,
            "min_percentage": str(b.min_percentage),
            "grade_point": None if b.grade_point is None else str(b.grade_point),
            "is_pass": b.is_pass,
        }
        for b in bands
    ]


def create_scheme(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, SCHEME_FIELDS, errors)
    name = string_field(body, "name", errors, max_length=100)
    if name is not None and len(name) < 2:
        errors.add("name", "Enter at least 2 characters.")
    description = string_field(body, "description", errors, required=False, max_length=500)
    is_default = bool_field(body, "is_default", errors, default=False)
    bands = calc.validate_bands(body.get("bands"), errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        try:
            with conn.transaction():
                if is_default:
                    conn.execute(
                        "update public.grading_schemes set is_default = false"
                        " where institution_id = %s and is_default",
                        (institution,),
                    )
                row = conn.execute(
                    """
                    insert into public.grading_schemes
                        (institution_id, name, description, is_default, created_by)
                    values (%s, %s, %s, %s, %s) returning id::text
                    """,
                    (institution, name, description, is_default, user.profile_id),
                ).fetchone()
                assert row is not None
                _write_bands(conn, institution, row[0], bands)
                _audit(
                    conn,
                    user,
                    institution,
                    "exam.grading_scheme_created",
                    "grading_scheme",
                    row[0],
                    {"name": name, "is_default": is_default, "bands": _band_dicts(bands)},
                )
        except psycopg.Error as exc:
            raise _db_error(exc) from exc
        return serialise(_find(_schemes(conn, institution), row[0]))


def update_scheme(user: CurrentUser, scheme_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, SCHEME_FIELDS, errors)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        current = next((s for s in _schemes(conn, institution) if s["id"] == scheme_id), None)
        if current is None:
            raise NotFoundError("Grading scheme not found.")
        name = (
            string_field(body, "name", errors, max_length=100)
            if "name" in body
            else current["name"]
        )
        if name is not None and len(name) < 2:
            errors.add("name", "Enter at least 2 characters.")
        description = (
            string_field(body, "description", errors, required=False, max_length=500)
            if "description" in body
            else current["description"]
        )
        is_default = bool_field(body, "is_default", errors, default=current["is_default"])
        if current["is_default"] and not is_default:
            errors.add("is_default", "Make another scheme the default instead.")
        bands = calc.validate_bands(body["bands"], errors) if "bands" in body else None
        errors.raise_if_any()
        if bands is not None and current["locked"]:
            raise ConflictError(
                "This scheme has published results. Create a new scheme to change the bands.",
                code="scheme_locked",
            )
        try:
            with conn.transaction():
                if is_default and not current["is_default"]:
                    conn.execute(
                        "update public.grading_schemes set is_default = false"
                        " where institution_id = %s and is_default",
                        (institution,),
                    )
                conn.execute(
                    "update public.grading_schemes set name = %s, description = %s,"
                    " is_default = %s where id = %s",
                    (name, description, is_default, scheme_id),
                )
                if bands is not None:
                    _write_bands(conn, institution, scheme_id, bands)
                _audit(
                    conn,
                    user,
                    institution,
                    "exam.grading_scheme_updated",
                    "grading_scheme",
                    scheme_id,
                    {
                        "name": name,
                        "is_default": is_default,
                        "bands": _band_dicts(bands) if bands is not None else "unchanged",
                    },
                )
        except psycopg.Error as exc:
            raise _db_error(exc) from exc
        return serialise(_find(_schemes(conn, institution), scheme_id))


def delete_scheme(user: CurrentUser, scheme_id: str) -> None:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        current = next((s for s in _schemes(conn, institution) if s["id"] == scheme_id), None)
        if current is None:
            raise NotFoundError("Grading scheme not found.")
        if current["is_default"]:
            raise ConflictError("The default scheme cannot be deleted.", code="scheme_default")
        if current["examination_count"]:
            raise ConflictError("Examinations use this scheme.", code="scheme_in_use")
        with conn.transaction():
            conn.execute(
                "update public.grading_schemes set deleted_at = now() where id = %s", (scheme_id,)
            )
            _audit(
                conn,
                user,
                institution,
                "exam.grading_scheme_deleted",
                "grading_scheme",
                scheme_id,
                {"name": current["name"]},
            )


# ------------------------------------------------------------------ examinations

EXAM_FIELDS = frozenset(
    {
        "semester_id",
        "name",
        "examination_type_id",
        "grading_scheme_id",
        "starts_on",
        "ends_on",
        "description",
    }
)


def list_exams(
    user: CurrentUser,
    *,
    status: str | None,
    semester_id: str | None,
    course_id: str | None,
    academic_year_id: str | None,
    examination_type_id: str | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        where = ["ex.institution_id = %(i)s", "ex.deleted_at is null"]
        params: dict[str, Any] = {
            "i": institution,
            "limit": page_size,
            "offset": (page - 1) * page_size,
        }
        for column, key, value in (
            ("ex.status", "status", status),
            ("ex.semester_id", "semester", semester_id),
            ("sem.course_id", "course", course_id),
            ("sem.academic_year_id", "year", academic_year_id),
            ("ex.examination_type_id", "type", examination_type_id),
        ):
            if value:
                where.append(f"{column} = %({key})s")
                params[key] = value
        if q:
            where.append("(ex.name ilike %(q)s or c.code ilike %(q)s)")
            params["q"] = like(q)
        cur.execute(
            sql.SQL(
                "select *, count(*) over () as _total from ({inner}) x"
                " order by x.starts_on desc nulls first, x.created_at desc"
                " limit %(limit)s offset %(offset)s"
            ).format(inner=sql.SQL(_EXAM_SELECT + " where " + " and ".join(where))),
            params,
        )
        rows = cur.fetchall()
    return serialise(rows), page_meta(page, page_size, rows)


def exam_detail(conn: psycopg.Connection, institution: str, exam_id: str) -> dict[str, Any]:
    exam = load_exam(conn, institution, exam_id)
    papers = load_papers(conn, exam_id)
    progress = paper_progress(conn, exam)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select rp.id::text as id, rp.version, rp.action, rp.reason, rp.student_count,
                   rp.passed_count, rp.failed_count, cardinality(rp.affected_students) as
                   affected_count, rp.notification_count, rp.published_at,
                   p.full_name as published_by_name
            from public.result_publications rp
            left join public.profiles p on p.id = rp.published_by
            where rp.examination_id = %s
            order by rp.version desc
            """,
            (exam_id,),
        )
        publications = cur.fetchall()
    by_paper: dict[str, list[dict[str, Any]]] = {}
    for row in progress:
        by_paper.setdefault(row["examination_subject_id"], []).append(row)
    for paper in papers:
        paper["sheets"] = by_paper.get(paper["id"], [])
    return serialise(
        {
            **exam,
            "papers": papers,
            "bands": load_bands(conn, exam["grading_scheme_id"]),
            "readiness": readiness(progress, papers),
            "publications": publications,
        }
    )


def get_exam(user: CurrentUser, exam_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        return exam_detail(conn, institution, exam_id)


def _check_dates(errors: Errors, starts: str | None, ends: str | None) -> None:
    if starts and ends and ends < starts:
        errors.add("ends_on", "The last day cannot be before the first day.")


def create_exam(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, EXAM_FIELDS, errors)
    semester = uuid_field(body, "semester_id", errors)
    name = string_field(body, "name", errors, max_length=200)
    if name is not None and len(name) < 2:
        errors.add("name", "Enter at least 2 characters.")
    type_id = uuid_field(body, "examination_type_id", errors)
    scheme_id = uuid_field(body, "grading_scheme_id", errors, required=False)
    starts = date_field(body, "starts_on", errors, required=False)
    ends = date_field(body, "ends_on", errors, required=False)
    description = string_field(body, "description", errors, required=False, max_length=2000)
    _check_dates(errors, starts, ends)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        if not conn.execute(
            "select 1 from public.semesters where id = %s and institution_id = %s",
            (semester, institution),
        ).fetchone():
            raise ValidationError(details={"semester_id": ["Choose a semester."]})
        _type_row(conn, institution, present(type_id))
        if scheme_id is None:
            default = conn.execute(
                "select id::text from public.grading_schemes where institution_id = %s"
                " and is_default and deleted_at is null",
                (institution,),
            ).fetchone()
            if default is None:  # pragma: no cover - every college has a default scheme
                raise ValidationError(details={"grading_scheme_id": ["Choose a grading scheme."]})
            scheme_id = default[0]
        else:
            _scheme_row(conn, institution, scheme_id)
        try:
            with conn.transaction():
                row = conn.execute(
                    """
                    insert into public.examinations
                        (institution_id, semester_id, name, examination_type_id,
                         grading_scheme_id, starts_on, ends_on, description, status, created_by)
                    values (%s, %s, %s, %s, %s, %s, %s, %s, 'draft', %s)
                    returning id::text
                    """,
                    (
                        institution,
                        semester,
                        name,
                        type_id,
                        scheme_id,
                        starts,
                        ends,
                        description,
                        user.profile_id,
                    ),
                ).fetchone()
                assert row is not None
                _audit(
                    conn,
                    user,
                    institution,
                    "exam.created",
                    "examination",
                    row[0],
                    {
                        "name": name,
                        "semester_id": semester,
                        "examination_type_id": type_id,
                        "grading_scheme_id": scheme_id,
                        "starts_on": starts,
                        "ends_on": ends,
                    },
                )
        except psycopg.Error as exc:
            raise _db_error(exc) from exc
        return exam_detail(conn, institution, row[0])


def update_exam(user: CurrentUser, exam_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, EXAM_FIELDS, errors)
    if "semester_id" in body:
        errors.add("semester_id", "The semester of an examination cannot change.")
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            exam = load_exam(conn, institution, exam_id, lock=True)
            if exam["status"] == "cancelled":
                raise ConflictError("This examination is cancelled.", code="exam_cancelled")
            published = exam["status"] == "published"
            changes: dict[str, Any] = {}
            if "name" in body:
                changes["name"] = string_field(body, "name", errors, max_length=200)
                if changes["name"] is not None and len(changes["name"]) < 2:
                    errors.add("name", "Enter at least 2 characters.")
            if "description" in body:
                changes["description"] = string_field(
                    body, "description", errors, required=False, max_length=2000
                )
            for key in ("starts_on", "ends_on"):
                if key in body:
                    if published:
                        errors.add(key, "Dates cannot change after publication.")
                    changes[key] = date_field(body, key, errors, required=False)
            if "grading_scheme_id" in body:
                if published:
                    errors.add(
                        "grading_scheme_id", "The grading scheme cannot change after publication."
                    )
                scheme = uuid_field(body, "grading_scheme_id", errors)
                if scheme:
                    _scheme_row(conn, institution, scheme)
                changes["grading_scheme_id"] = scheme
            if "examination_type_id" in body:
                if exam["status"] != "draft" or exam["paper_count"]:
                    errors.add(
                        "examination_type_id",
                        "The type can change only while the examination is a draft without papers.",
                    )
                type_id = uuid_field(body, "examination_type_id", errors)
                if type_id:
                    _type_row(conn, institution, type_id)
                changes["examination_type_id"] = type_id
            starts = changes.get("starts_on", exam["starts_on"])
            ends = changes.get("ends_on", exam["ends_on"])
            _check_dates(errors, str(starts) if starts else None, str(ends) if ends else None)
            if ("starts_on" in changes or "ends_on" in changes) and (starts or ends):
                outside = conn.execute(
                    """
                    select count(*) from public.examination_subjects
                    where examination_id = %s and exam_date is not null
                      and ((%s::date is not null and exam_date < %s::date)
                           or (%s::date is not null and exam_date > %s::date))
                    """,
                    (exam_id, starts, starts, ends, ends),
                ).fetchone()
                if outside and outside[0]:
                    errors.add("starts_on", "Some papers are scheduled outside these dates.")
            errors.raise_if_any()
            if not changes:
                return exam_detail(conn, institution, exam_id)
            try:
                conn.execute(
                    sql.SQL("update public.examinations set {} where id = %(id)s").format(
                        sql.SQL(", ").join(
                            sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder(k))
                            for k in changes
                        )
                    ),
                    {**changes, "id": exam_id},
                )
            except psycopg.Error as exc:
                raise _db_error(exc) from exc
            _audit(conn, user, institution, "exam.updated", "examination", exam_id, changes)
        return exam_detail(conn, institution, exam_id)


def schedule_exam(user: CurrentUser, exam_id: str) -> dict[str, Any]:
    """Draft -> scheduled: teachers and families now see the timetable, and marks entry
    opens. Every paper needs a date."""
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            exam = load_exam(conn, institution, exam_id, lock=True)
            if exam["status"] != "draft":
                raise ConflictError(
                    "Only a draft examination can be scheduled.", code="exam_not_draft"
                )
            papers = load_papers(conn, exam_id)
            if not papers:
                raise ValidationError("Add at least one paper before scheduling.", code="no_papers")
            undated = [p["subject_code"] for p in papers if p["exam_date"] is None]
            if undated:
                raise ValidationError(
                    f"Set the date of every paper first: {', '.join(undated)}.",
                    code="papers_undated",
                )
            conn.execute(
                "update public.examinations set status = 'scheduled' where id = %s", (exam_id,)
            )
            _audit(
                conn,
                user,
                institution,
                "exam.scheduled",
                "examination",
                exam_id,
                {"name": exam["name"], "papers": len(papers)},
            )
        return exam_detail(conn, institution, exam_id)


def cancel_exam(user: CurrentUser, exam_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, frozenset({"reason"}), errors)
    reason = string_field(body, "reason", errors, max_length=500)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            exam = load_exam(conn, institution, exam_id, lock=True)
            if exam["status"] not in ("draft", "scheduled"):
                raise ConflictError(
                    "Published or cancelled examinations cannot be cancelled.", code="exam_locked"
                )
            conn.execute(
                "update public.examinations set status = 'cancelled', cancelled_at = now(),"
                " cancelled_by = %s, cancel_reason = %s where id = %s",
                (user.profile_id, reason, exam_id),
            )
            _audit(
                conn,
                user,
                institution,
                "exam.cancelled",
                "examination",
                exam_id,
                {"name": exam["name"], "reason": reason, "previous_status": exam["status"]},
            )
        return exam_detail(conn, institution, exam_id)


def delete_exam(user: CurrentUser, exam_id: str) -> None:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            exam = load_exam(conn, institution, exam_id, lock=True)
            if exam["status"] != "draft":
                raise ConflictError(
                    "Only a draft can be deleted. Cancel a scheduled examination instead.",
                    code="exam_not_draft",
                )
            conn.execute(
                "update public.examinations set deleted_at = now() where id = %s", (exam_id,)
            )
            _audit(
                conn,
                user,
                institution,
                "exam.deleted",
                "examination",
                exam_id,
                {"name": exam["name"]},
            )


# ------------------------------------------------------------------ papers

PAPER_FIELDS = frozenset(
    {"subject_id", "exam_date", "start_time", "end_time", "venue", "passing_marks", *PART_FIELDS}
)


def _editable(exam: dict[str, Any]) -> None:
    if exam["status"] == "published":
        raise ConflictError(
            "Papers cannot change after the results are published.", code="exam_published"
        )
    if exam["status"] == "cancelled":
        raise ConflictError("This examination is cancelled.", code="exam_cancelled")


def _paper_values(
    body: dict[str, Any],
    errors: Errors,
    exam: dict[str, Any],
    defaults: dict[str, Decimal | None],
    current: dict[str, Any] | None,
) -> dict[str, Any]:
    values: dict[str, Any] = {}
    if any(k in body for k in PART_FIELDS):
        merged = {k: body.get(k, current[k] if current else None) for k in PART_FIELDS}
        parts = parse_parts(merged, errors)
    elif current is not None:
        parts = {k: current[k] for k in PART_FIELDS}
    else:
        parts = defaults
    values.update(parts)
    maximum = calc.dec(parts["internal_max_marks"]) + calc.dec(parts["external_max_marks"])
    part_passing = calc.dec(parts["internal_passing_marks"]) + calc.dec(
        parts["external_passing_marks"]
    )
    if "passing_marks" in body and body["passing_marks"] not in (None, ""):
        passing = calc.marks_value(body["passing_marks"], "passing_marks", errors, maximum=maximum)
    elif current is not None and not any(k in body for k in PART_FIELDS):
        passing = calc.dec(current["passing_marks"])
    else:
        passing = part_passing
    values["max_marks"] = maximum
    values["passing_marks"] = passing
    for key in ("exam_date",):
        values[key] = (
            date_field(body, key, errors, required=False)
            if key in body
            else (current or {}).get(key)
        )
    for key in ("start_time", "end_time"):
        values[key] = _time(body, key, errors) if key in body else (current or {}).get(key)
    values["venue"] = (
        string_field(body, "venue", errors, required=False, max_length=200)
        if "venue" in body
        else (current or {}).get("venue")
    )
    start, end = values["start_time"], values["end_time"]
    if start and end and str(end) <= str(start):
        errors.add("end_time", "The end time must be after the start time.")
    day = values["exam_date"]
    if day:
        day_text = str(day)
        if exam["starts_on"] and day_text < str(exam["starts_on"]):
            errors.add("exam_date", "This date is before the examination starts.")
        if exam["ends_on"] and day_text > str(exam["ends_on"]):
            errors.add("exam_date", "This date is after the examination ends.")
    return values


def add_paper(user: CurrentUser, exam_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, PAPER_FIELDS, errors)
    subject = uuid_field(body, "subject_id", errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            exam = load_exam(conn, institution, exam_id, lock=True)
            _editable(exam)
            type_row = _type_row(conn, institution, exam["examination_type_id"], active_only=False)
            values = _paper_values(body, errors, exam, _type_parts(type_row), None)
            errors.raise_if_any()
            try:
                with conn.transaction():
                    row = conn.execute(
                        """
                        insert into public.examination_subjects
                            (institution_id, examination_id, subject_id, exam_date, start_time,
                             end_time, venue, max_marks, passing_marks, internal_max_marks,
                             internal_passing_marks, external_max_marks, external_passing_marks)
                        values (%(i)s, %(exam)s, %(subject)s, %(exam_date)s, %(start_time)s,
                                %(end_time)s, %(venue)s, %(max_marks)s, %(passing_marks)s,
                                %(internal_max_marks)s, %(internal_passing_marks)s,
                                %(external_max_marks)s, %(external_passing_marks)s)
                        returning id::text
                        """,
                        {**values, "i": institution, "exam": exam_id, "subject": subject},
                    ).fetchone()
            except psycopg.Error as exc:
                raise _db_error(exc) from exc
            assert row is not None
            _audit(
                conn,
                user,
                institution,
                "exam.paper_added",
                "examination_subject",
                row[0],
                {"examination_id": exam_id, "subject_id": subject, **values},
            )
        return exam_detail(conn, institution, exam_id)


def add_all_papers(user: CurrentUser, exam_id: str) -> dict[str, Any]:
    """Add every subject of the semester that is not a paper yet, with the type's parts."""
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            exam = load_exam(conn, institution, exam_id, lock=True)
            _editable(exam)
            type_row = _type_row(conn, institution, exam["examination_type_id"], active_only=False)
            parts = _type_parts(type_row)
            maximum = calc.dec(parts["internal_max_marks"]) + calc.dec(parts["external_max_marks"])
            passing = calc.dec(parts["internal_passing_marks"]) + calc.dec(
                parts["external_passing_marks"]
            )
            rows = conn.execute(
                """
                insert into public.examination_subjects
                    (institution_id, examination_id, subject_id, max_marks, passing_marks,
                     internal_max_marks, internal_passing_marks, external_max_marks,
                     external_passing_marks)
                select %(i)s, %(exam)s, sub.id, %(max)s, %(pass)s, %(internal_max_marks)s,
                       %(internal_passing_marks)s, %(external_max_marks)s,
                       %(external_passing_marks)s
                from public.subjects sub
                join public.semesters sem on sem.id = %(sem)s
                where sub.institution_id = %(i)s and sub.deleted_at is null
                  and sub.course_id = sem.course_id and sub.semester_number = sem.number
                  and not exists (select 1 from public.examination_subjects es
                                  where es.examination_id = %(exam)s and es.subject_id = sub.id)
                returning subject_id::text
                """,
                {
                    **parts,
                    "i": institution,
                    "exam": exam_id,
                    "sem": exam["semester_id"],
                    "max": maximum,
                    "pass": passing,
                },
            ).fetchall()
            if rows:
                _audit(
                    conn,
                    user,
                    institution,
                    "exam.papers_added",
                    "examination",
                    exam_id,
                    {"subject_ids": [r[0] for r in rows]},
                )
        detail = exam_detail(conn, institution, exam_id)
        detail["added"] = len(rows)
        return detail


def update_paper(user: CurrentUser, paper_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reject_unknown(body, PAPER_FIELDS - {"subject_id"}, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            current = load_paper(conn, institution, paper_id)
            exam = load_exam(conn, institution, current["examination_id"], lock=True)
            _editable(exam)
            values = _paper_values(body, errors, exam, {}, current)
            errors.raise_if_any()
            try:
                with conn.transaction():
                    conn.execute(
                        """
                        update public.examination_subjects
                        set exam_date = %(exam_date)s, start_time = %(start_time)s,
                            end_time = %(end_time)s, venue = %(venue)s,
                            max_marks = %(max_marks)s, passing_marks = %(passing_marks)s,
                            internal_max_marks = %(internal_max_marks)s,
                            internal_passing_marks = %(internal_passing_marks)s,
                            external_max_marks = %(external_max_marks)s,
                            external_passing_marks = %(external_passing_marks)s
                        where id = %(id)s
                        """,
                        {**values, "id": paper_id},
                    )
            except psycopg.Error as exc:
                raise _db_error(exc) from exc
            told = 0
            if exam["status"] == "scheduled" and any(
                values.get(k) != current.get(k) for k in _TIMETABLE_FIELDS
            ):
                told = notify_timetable_change(conn, user, institution, exam, paper_id)
            _audit(
                conn,
                user,
                institution,
                "exam.paper_updated",
                "examination_subject",
                paper_id,
                {
                    "examination_id": exam["id"],
                    "before": {k: current[k] for k in values},
                    "after": values,
                    "notifications": told,
                },
            )
        return exam_detail(conn, institution, exam["id"])


_TIMETABLE_FIELDS = ("exam_date", "start_time", "end_time", "venue")


def _clock(value: time | None) -> str:
    return value.strftime("%I:%M %p").lstrip("0") if value else ""


def notify_timetable_change(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    exam: dict[str, Any],
    paper_id: str,
) -> int:
    """Tell the semester's students and their guardians that a paper of a scheduled
    examination moved (date, time or venue). Once per distinct new timetable."""
    paper = load_paper(conn, institution, paper_id)
    students = [
        r[0]
        for r in conn.execute(
            """
            select distinct s.id::text
            from public.student_enrollments se
            join public.students s on s.id = se.student_id
            where se.semester_id = %s and se.status <> 'withdrawn'
              and s.deleted_at is null and s.status = 'active'
            """,
            (exam["semester_id"],),
        ).fetchall()
    ]
    if not students:
        return 0
    college = notify.college_name(conn, institution)
    subject = f"{paper['subject_code']} {paper['subject_name']}"
    day = (
        paper["exam_date"].strftime("%d %b %Y").lstrip("0")
        if paper["exam_date"]
        else "a date to be announced"
    )
    start, end = _clock(paper["start_time"]), _clock(paper["end_time"])
    hours = f"{start} to {end}" if start and end else start or "time to be announced"
    venue = paper["venue"] or "the venue to be announced"
    version = "|".join(str(paper[k]) for k in _TIMETABLE_FIELDS)
    return notify.send(
        conn,
        institution=institution,
        category="exam",
        template_code="exam_timetable_changed",
        recipients=notify.students_and_guardians(conn, students),
        key=lambda r: f"exam_timetable:{paper_id}:{version}:{r.student_id}:{r.key}",
        message=lambda r: (
            f"Timetable changed: {exam['name']}",
            f"Dear {r.name}, the {subject} paper of {exam['name']} is now on {day}, {hours}, "
            f"at {venue}. - {college}",
        ),
        data=lambda r: {
            "examination_id": exam["id"],
            "examination_name": exam["name"],
            "paper_id": paper_id,
            "subject_name": subject,
            "exam_date": day,
            "exam_time": hours,
            "venue": venue,
            "student_id": r.student_id,
            "student_name": r.student_name,
        },
        source_type="examination_subject",
        source_id=paper_id,
        created_by=user.profile_id,
        priority="important",
    )


def delete_paper(user: CurrentUser, paper_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            current = load_paper(conn, institution, paper_id)
            exam = load_exam(conn, institution, current["examination_id"], lock=True)
            _editable(exam)
            entered = conn.execute(
                "select count(*) from public.marks where examination_subject_id = %s"
                " and (internal_marks is not null or external_marks is not null"
                "      or internal_absent or external_absent)",
                (paper_id,),
            ).fetchone()
            if entered and entered[0]:
                raise ConflictError(
                    "Marks have been entered for this paper, so it cannot be removed.",
                    code="marks_exist",
                )
            conn.execute("delete from public.examination_subjects where id = %s", (paper_id,))
            _audit(
                conn,
                user,
                institution,
                "exam.paper_removed",
                "examination_subject",
                paper_id,
                {"examination_id": exam["id"], "subject_code": current["subject_code"]},
            )
        return exam_detail(conn, institution, exam["id"])


def snapshot_bands(bands: list[dict[str, Any]]) -> Jsonb:
    return Jsonb(serialise(bands))
