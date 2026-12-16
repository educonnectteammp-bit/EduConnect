"""Forms for staff (Phase 7, ADR-030).

Who may do what
    College administrators   every form of their college: create, target, publish,
                             close, archive, review, and reopen one student's form.
    Teachers with forms.manage
                             forms they created, targeted only at divisions they teach
                             and their students; they review submissions to those forms.
    Teachers with forms.read submission status (read-only) of the students in their
                             divisions, for every published form.
    Anything outside these rules answers 404, like a form that does not exist.

Lifecycle: draft -> published -> closed -> archived (closed can be reopened to
published). Publishing resolves the targets into one assignment per active student
and notifies each student and guardian. Answers and documents of a form that already
has submissions cannot be redefined (it would orphan the answers already given).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import audience, audit_service, form_rules, scope
from services.admin_common import db, institution_scope, like, page_meta, serialise
from services.fee_calc import institution_zone
from services.permissions import Permission, Role
from utils.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from utils.validation import Errors, bool_field, datetime_field, string_field

STATUSES = ("draft", "published", "closed", "archived")
ASSIGNMENT_STATUSES = ("pending", "submitted", "approved", "rejected", "resubmission_requested")
P = Permission

_FORM_SQL = """
    select f.id::text as id, f.institution_id::text as institution_id, f.title, f.description,
           f.form_type, f.fields, f.required_documents, f.opens_at, f.due_at, f.status,
           f.allow_resubmission, f.published_at, f.closed_at, f.archived_at,
           f.created_by::text as created_by, cp.full_name as created_by_name,
           cp.role as created_by_role, f.created_at, f.updated_at, f.deleted_at
    from public.forms f
    left join public.profiles cp on cp.id = f.created_by
"""

_LIST_SQL = """
    select f.id::text as id, f.title, f.description, f.form_type, f.opens_at, f.due_at,
           f.status, f.allow_resubmission, f.published_at, f.closed_at, f.archived_at,
           f.created_by::text as created_by, cp.full_name as created_by_name,
           cp.role as created_by_role, f.created_at, f.updated_at, f.deleted_at,
           c.assigned, c.to_review, c.incomplete, c.approved, count(*) over () as _total
    from public.forms f
    left join public.profiles cp on cp.id = f.created_by
    cross join lateral (
        select count(*) as assigned,
               count(*) filter (where a.status = 'submitted') as to_review,
               count(*) filter (where a.status in ('pending', 'resubmission_requested'))
                   as incomplete,
               count(*) filter (where a.status = 'approved') as approved
        from public.student_form_assignments a where a.form_id = f.id
    ) c
    where f.institution_id = %(i)s and f.deleted_at is null
      and (%(status)s::text is null or f.status = %(status)s)
      and (%(q)s::text is null or f.title ilike %(q)s)
      and """

_COUNTS_SQL = """
    select count(*) as total,
           count(*) filter (where a.status = 'pending') as pending,
           count(*) filter (where a.status = 'submitted') as submitted,
           count(*) filter (where a.status = 'approved') as approved,
           count(*) filter (where a.status = 'rejected') as rejected,
           count(*) filter (where a.status = 'resubmission_requested') as resubmission_requested,
           count(*) filter (where a.is_late) as late
    from public.student_form_assignments a
    join public.students s on s.id = a.student_id and s.deleted_at is null
    where a.form_id = %(form)s
"""


def _now() -> datetime:
    return datetime.now(UTC)


def _can_read(user: CurrentUser) -> None:
    if not (user.has(P.FORMS_READ) or user.has(P.FORMS_MANAGE)):
        raise ForbiddenError()


def _scoped(user: CurrentUser) -> tuple[sql.Composable, dict[str, Any]]:
    """Student predicate (alias s) for a teacher reading another person's form."""
    return scope.student_filter(user)


def _load(
    conn: psycopg.Connection, user: CurrentUser, form_id: str, *, manage: bool = False
) -> tuple[dict[str, Any], bool]:
    """The form and whether the caller manages it. 404 outside the caller's scope."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_FORM_SQL + " where f.id = %s and f.deleted_at is null", (form_id,))
        form = cur.fetchone()
    if form is None:
        raise NotFoundError("Form not found.")
    if user.is_admin:
        if form["institution_id"] != institution_scope(user, conn):
            raise NotFoundError("Form not found.")
        return form, True
    if user.role is not Role.TEACHER or form["institution_id"] != user.institution_id:
        raise NotFoundError("Form not found.")
    if form["created_by"] == user.profile_id and user.has(P.FORMS_MANAGE):
        return form, True
    if manage or not user.has(P.FORMS_READ) or form["status"] == "draft":
        raise NotFoundError("Form not found.")
    predicate, params = _scoped(user)
    query = (
        sql.SQL(
            "select exists (select 1 from public.student_form_assignments a "
            "join public.students s on s.id = a.student_id where a.form_id = %(form)s and "
        )
        + predicate
        + sql.SQL(")")
    )
    row = conn.execute(query, {**params, "form": form_id}).fetchone()
    if not (row and row[0]):
        raise NotFoundError("Form not found.")
    return form, False


def _targets(conn: psycopg.Connection, form: dict[str, Any]) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select target_type, target_id from public.form_targets where form_id = %s "
            "order by created_at, target_type",
            (form["id"],),
        )
        rows = cur.fetchall()
    return audience.describe(conn, form["institution_id"], rows)


def _counts(
    conn: psycopg.Connection, user: CurrentUser, form_id: str, managed: bool
) -> dict[str, int]:
    query: sql.Composable = sql.SQL(_COUNTS_SQL)
    params: dict[str, Any] = {"form": form_id}
    if not managed:
        predicate, extra = _scoped(user)
        query = query + sql.SQL(" and ") + predicate
        params.update(extra)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(query, params)
        row = cur.fetchone() or {}
    return {k: int(v or 0) for k, v in row.items()}


def _shape(form: dict[str, Any], *, managed: bool, now: datetime) -> dict[str, Any]:
    out = {k: v for k, v in form.items() if k not in ("deleted_at", "institution_id")}
    out["can_manage"] = managed
    out["is_open"] = form["status"] == "published" and (
        form["opens_at"] is None or form["opens_at"] <= now
    )
    out["is_overdue"] = form["due_at"] is not None and now > form["due_at"]
    return out


# ------------------------------------------------------------------ listing and options


def list_forms(
    user: CurrentUser, *, status: str | None, q: str | None, page: int, page_size: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    _can_read(user)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        params: dict[str, Any] = {
            "i": institution,
            "status": status,
            "q": like(q),
            "me": user.profile_id,
            "limit": page_size,
            "offset": (page - 1) * page_size,
        }
        visibility: sql.Composable = sql.SQL("true")
        if user.role is Role.TEACHER:
            own = sql.SQL("(f.created_by = %(me)s and %(manage)s)")
            params["manage"] = user.has(P.FORMS_MANAGE)
            if user.has(P.FORMS_READ):
                predicate, extra = _scoped(user)
                params.update(extra)
                others = (
                    sql.SQL(
                        "(f.status <> 'draft' and exists (select 1 from "
                        "public.student_form_assignments a join public.students s "
                        "on s.id = a.student_id where a.form_id = f.id and "
                    )
                    + predicate
                    + sql.SQL("))")
                )
                visibility = sql.SQL("(") + own + sql.SQL(" or ") + others + sql.SQL(")")
            else:
                visibility = own
        query = (
            sql.SQL(_LIST_SQL)
            + visibility
            + sql.SQL(
                " order by case f.status when 'published' then 0 when 'draft' then 1 "
                "when 'closed' then 2 else 3 end, f.due_at nulls last, f.created_at desc "
                "limit %(limit)s offset %(offset)s"
            )
        )
        cur.execute(query, params)
        rows = cur.fetchall()
    now = _now()
    out = []
    for row in rows:
        managed = user.is_admin or (
            row["created_by"] == user.profile_id and user.has(P.FORMS_MANAGE)
        )
        shaped = _shape(row, managed=managed, now=now)
        if not managed:
            # Counts of the whole form are not the teacher's to see.
            for key in ("assigned", "to_review", "incomplete", "approved"):
                shaped.pop(key, None)
        out.append(shaped)
    return serialise(out), page_meta(page, page_size, rows)


def options(user: CurrentUser) -> dict[str, Any]:
    """Targets the caller may choose (admins: the whole structure; teachers: their
    divisions and students) and the definition vocabulary."""
    if not user.has(P.FORMS_MANAGE):
        raise ForbiddenError()
    return target_options(user) | {
        "field_types": list(form_rules.FIELD_TYPES),
        "form_types": list(form_rules.FORM_TYPES),
    }


def target_options(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        if user.role is Role.TEACHER:
            divisions = audience.teacher_division_ids(conn, user)
            cur.execute(
                """
                select d.id::text, d.code, d.name, s.number as semester_number,
                       c.code as course_code
                from public.divisions d
                join public.semesters s on s.id = d.semester_id
                join public.courses c on c.id = s.course_id
                where d.id = any(%s::uuid[]) and d.deleted_at is null order by d.code
                """,
                (divisions,),
            )
            division_rows = cur.fetchall()
            cur.execute(
                """
                select s.id::text, s.full_name, s.enrollment_no, d.code as division_code
                from public.student_enrollments e
                join public.students s on s.id = e.student_id and s.deleted_at is null
                join public.divisions d on d.id = e.division_id
                where e.division_id = any(%s::uuid[]) and e.status = 'active'
                order by d.code, e.roll_no
                """,
                (divisions,),
            )
            return serialise(
                {
                    "target_types": list(audience.TEACHER_TARGET_TYPES),
                    "departments": [],
                    "courses": [],
                    "semesters": [],
                    "divisions": division_rows,
                    "students": cur.fetchall(),
                }
            )
        p = {"i": institution}
        cur.execute(
            "select id::text, name, code from public.departments "
            "where institution_id = %(i)s and deleted_at is null order by name",
            p,
        )
        departments = cur.fetchall()
        cur.execute(
            "select id::text, name, code, department_id::text from public.courses "
            "where institution_id = %(i)s and deleted_at is null order by code",
            p,
        )
        courses = cur.fetchall()
        cur.execute(
            """
            select s.id::text, s.number, s.name, s.is_current, s.course_id::text,
                   c.code as course_code, ay.label as academic_year
            from public.semesters s
            join public.courses c on c.id = s.course_id
            join public.academic_years ay on ay.id = s.academic_year_id
            where s.institution_id = %(i)s
            order by s.is_current desc, ay.starts_on desc, c.code, s.number
            """,
            p,
        )
        semesters = cur.fetchall()
        cur.execute(
            """
            select d.id::text, d.code, d.name, s.number as semester_number,
                   c.code as course_code, s.is_current
            from public.divisions d
            join public.semesters s on s.id = d.semester_id
            join public.courses c on c.id = s.course_id
            where d.institution_id = %(i)s and d.deleted_at is null
            order by s.is_current desc, d.code
            """,
            p,
        )
        divisions = cur.fetchall()
    return serialise(
        {
            "target_types": list(audience.TARGET_TYPES),
            "departments": departments,
            "courses": courses,
            "semesters": semesters,
            "divisions": divisions,
            # Admins pick individual students with the student search.
            "students": [],
        }
    )


# ------------------------------------------------------------------ create and edit


def _definition(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    body: dict[str, Any],
    current: dict[str, Any] | None,
    locked: bool,
) -> tuple[dict[str, Any], list[tuple[str, str | None]] | None]:
    errors = Errors()
    zone = institution_zone(conn, institution)
    values: dict[str, Any] = {}
    partial = current is not None

    def wanted(name: str) -> bool:
        return not partial or name in body

    if wanted("title"):
        title = string_field(body, "title", errors, max_length=200)
        if title is not None and len(title) < 2:
            errors.add("title", "Use at least 2 characters.")
        values["title"] = title
    if wanted("description"):
        values["description"] = string_field(
            body, "description", errors, required=False, max_length=4000
        )
    if wanted("form_type"):
        form_type = body.get("form_type") or "document_upload"
        if form_type not in form_rules.FORM_TYPES:
            errors.add("form_type", "Choose a form type.")
        values["form_type"] = form_type
    for name, validator in (
        ("fields", form_rules.validate_fields),
        ("required_documents", form_rules.validate_documents),
    ):
        if wanted(name):
            if locked and current is not None and body.get(name) != current[name]:
                errors.add(
                    name, "Questions and documents cannot change once students have submitted."
                )
                continue
            values[name] = validator(body.get(name), errors, name)
    if wanted("opens_at"):
        values["opens_at"] = datetime_field(body, "opens_at", errors, required=False, zone=zone)
    if wanted("due_at"):
        values["due_at"] = datetime_field(body, "due_at", errors, required=False, zone=zone)
    if wanted("allow_resubmission"):
        values["allow_resubmission"] = bool_field(body, "allow_resubmission", errors, default=True)
    targets: list[tuple[str, str | None]] | None = None
    if wanted("targets") and ("targets" in body or not partial):
        if body.get("targets") in (None, []) and not partial:
            targets = []
        else:
            targets = audience.parse_targets(body.get("targets"), errors)
            if targets:
                audience.check_targets(conn, user, institution, targets, errors)
    errors.raise_if_any()
    merged = {**(current or {}), **values}
    fields = merged.get("fields") or []
    documents = merged.get("required_documents") or []
    if (
        not fields
        and not documents
        and (not partial or {"fields", "required_documents"} & set(body))
    ):
        errors.add("fields", "Add at least one question or one document.")
    opens, due = merged.get("opens_at"), merged.get("due_at")
    if opens is not None and due is not None and due <= opens:
        errors.add("due_at", "The closing date must be after the opening date.")
    if user.role is Role.TEACHER and targets == [] and not partial:
        errors.add("targets", "Choose at least one of your divisions or students.")
    errors.raise_if_any()
    return values, targets


def _write_targets(
    conn: psycopg.Connection, institution: str, form_id: str, targets: list[tuple[str, str | None]]
) -> None:
    conn.execute("delete from public.form_targets where form_id = %s", (form_id,))
    for kind, target_id in targets:
        conn.execute(
            "insert into public.form_targets (institution_id, form_id, target_type, target_id) "
            "values (%s, %s, %s, %s)",
            (institution, form_id, kind, target_id),
        )


def create_form(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    if not user.has(P.FORMS_MANAGE):
        raise ForbiddenError()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        values, targets = _definition(conn, user, institution, body, None, False)
        row = conn.execute(
            """
            insert into public.forms
                (institution_id, title, description, form_type, fields, required_documents,
                 opens_at, due_at, allow_resubmission, status, created_by)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'draft', %s)
            returning id::text
            """,
            (
                institution,
                values["title"],
                values["description"],
                values["form_type"],
                Jsonb(values["fields"]),
                Jsonb(values["required_documents"]),
                values["opens_at"],
                values["due_at"],
                values["allow_resubmission"],
                user.profile_id,
            ),
        ).fetchone()
        assert row is not None
        _write_targets(conn, institution, row[0], targets or [])
        audit_service.record(
            conn,
            "form.created",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="form",
            entity_id=row[0],
            metadata={"title": values["title"]},
        )
    return get_form(user, row[0])


def get_form(user: CurrentUser, form_id: str) -> dict[str, Any]:
    _can_read(user)
    with db().connection() as conn:
        form, managed = _load(conn, user, form_id)
        out = _shape(form, managed=managed, now=_now())
        out["targets"] = _targets(conn, form) if managed else []
        out["counts"] = _counts(conn, user, form_id, managed)
        out["can_reopen_students"] = managed and user.is_admin
        has_submissions = conn.execute(
            "select exists (select 1 from public.student_form_assignments "
            "where form_id = %s and submission_count > 0)",
            (form_id,),
        ).fetchone()
        out["definition_locked"] = bool(has_submissions and has_submissions[0])
        if managed:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    select n.template_code, count(*) as count, max(n.created_at) as last_at
                    from public.notifications n
                    where n.source_type = 'form' and n.source_id = %s
                    group by n.template_code order by n.template_code
                    """,
                    (form_id,),
                )
                out["notifications"] = cur.fetchall()
    return serialise(out)


def update_form(user: CurrentUser, form_id: str, body: dict[str, Any]) -> dict[str, Any]:
    with db().connection() as conn:
        form, _ = _load(conn, user, form_id, manage=True)
        if form["status"] == "archived":
            raise ConflictError("An archived form cannot be changed.", code="form_archived")
        locked_row = conn.execute(
            "select exists (select 1 from public.student_form_assignments "
            "where form_id = %s and submission_count > 0)",
            (form_id,),
        ).fetchone()
        locked = bool(locked_row and locked_row[0])
        values, targets = _definition(conn, user, form["institution_id"], body, form, locked)
        if values:
            assignments = sql.SQL(", ").join(
                sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder(k)) for k in values
            )
            params = {
                k: Jsonb(v) if k in ("fields", "required_documents") else v
                for k, v in values.items()
            }
            conn.execute(
                sql.SQL("update public.forms set ") + assignments + sql.SQL(" where id = %(id)s"),
                {**params, "id": form_id},
            )
        sync: dict[str, int] = {}
        if targets is not None:
            if form["status"] != "draft" and not targets:
                raise ValidationError(
                    details={"targets": ["Choose at least one group of students."]}
                )
            _write_targets(conn, form["institution_id"], form_id, targets)
            if form["status"] in ("published", "closed"):
                sync = sync_assignments(conn, user.profile_id, form_id, remove_unmatched=True)
        audit_service.record(
            conn,
            "form.updated",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=form["institution_id"],
            entity_type="form",
            entity_id=form_id,
            metadata={
                "fields": sorted(values) + (["targets"] if targets is not None else []),
                **sync,
            },
        )
    return get_form(user, form_id)


def delete_form(user: CurrentUser, form_id: str) -> None:
    with db().connection() as conn:
        form, _ = _load(conn, user, form_id, manage=True)
        if form["status"] != "draft":
            raise ConflictError(
                "Only draft forms can be deleted. Close or archive a published form instead.",
                code="form_not_draft",
            )
        conn.execute("update public.forms set deleted_at = now() where id = %s", (form_id,))
        audit_service.record(
            conn,
            "form.deleted",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=form["institution_id"],
            entity_type="form",
            entity_id=form_id,
        )


# ------------------------------------------------------------------ assignments


def _form_targets(conn: psycopg.Connection, form_id: str) -> list[tuple[str, str | None]]:
    rows = conn.execute(
        "select target_type, target_id::text from public.form_targets where form_id = %s",
        (form_id,),
    ).fetchall()
    return [(r[0], r[1]) for r in rows]


def sync_assignments(
    conn: psycopg.Connection,
    actor: str | None,
    form_id: str,
    *,
    remove_unmatched: bool = False,
) -> dict[str, int]:
    """Create an assignment for every active student the targets match. With
    remove_unmatched, untouched assignments (never submitted) of students no longer
    targeted are removed. Returns counts; new assignees are notified by the caller."""
    row = conn.execute(
        "select institution_id::text, created_by::text from public.forms where id = %s",
        (form_id,),
    ).fetchone()
    assert row is not None
    institution, owner = row
    targets = _form_targets(conn, form_id)
    students = audience.resolve_students(conn, institution, targets)
    if owner:
        owner_role = conn.execute(
            "select role from public.profiles where id = %s", (owner,)
        ).fetchone()
        if owner_role and owner_role[0] == "TEACHER":
            # A teacher's form follows the teacher's current divisions.
            allowed = conn.execute(
                """
                select distinct e.student_id::text
                from public.student_enrollments e
                join public.teacher_assignments ta
                  on ta.division_id = e.division_id and ta.is_active
                join public.teachers t on t.id = ta.teacher_id
                where t.profile_id = %s and e.status = 'active' and e.student_id = any(%s::uuid[])
                """,
                (owner, students),
            ).fetchall()
            permitted = {r[0] for r in allowed}
            students = [s for s in students if s in permitted]
    added = conn.execute(
        """
        insert into public.student_form_assignments (institution_id, form_id, student_id)
        select %s, %s, sid from unnest(%s::uuid[]) as sid
        on conflict (form_id, student_id) do nothing
        returning id
        """,
        (institution, form_id, students),
    ).fetchall()
    for (assignment_id,) in added:
        conn.execute(
            "insert into public.form_submission_events "
            "(institution_id, assignment_id, action, actor_id) values (%s, %s, 'assigned', %s)",
            (institution, assignment_id, actor),
        )
    removed = 0
    if remove_unmatched:
        removed_rows = conn.execute(
            """
            delete from public.student_form_assignments a
            where a.form_id = %s and a.submission_count = 0 and a.status = 'pending'
              and not (a.student_id = any(%s::uuid[]))
              and not exists (select 1 from public.documents d where d.assignment_id = a.id)
            returning a.id
            """,
            (form_id, students),
        ).fetchall()
        removed = len(removed_rows)
    return {"assigned": len(added), "unassigned": removed}


def publish(user: CurrentUser, form_id: str) -> dict[str, Any]:
    from services import communication_jobs

    with db().connection() as conn:
        form, _ = _load(conn, user, form_id, manage=True)
        if form["status"] != "draft":
            raise ConflictError("This form is already published.", code="form_not_draft")
        errors = Errors()
        if not _form_targets(conn, form_id):
            errors.add("targets", "Choose who must fill in the form before publishing.")
        if not form["fields"] and not form["required_documents"]:
            errors.add("fields", "Add at least one question or one document.")
        if form["due_at"] is not None and form["due_at"] <= _now():
            errors.add("due_at", "The closing date has passed. Choose a later date.")
        errors.raise_if_any()
        conn.execute(
            "update public.forms set status = 'published', published_at = now(), "
            "published_by = %s where id = %s",
            (user.profile_id, form_id),
        )
        result = sync_assignments(conn, user.profile_id, form_id)
        if result["assigned"] == 0:
            raise ValidationError(
                "No active student matches the chosen groups.",
                details={"targets": ["No active student matches the chosen groups."]},
            )
        sent = communication_jobs.notify_assigned(conn, form_id, user.profile_id)
        audit_service.record(
            conn,
            "form.published",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=form["institution_id"],
            entity_type="form",
            entity_id=form_id,
            metadata={**result, "notifications": sent},
        )
    out = get_form(user, form_id)
    out["published"] = {**result, "notifications": sent}
    return out


def _transition(
    user: CurrentUser, form_id: str, allowed: tuple[str, ...], target: str, action: str
) -> dict[str, Any]:
    with db().connection() as conn:
        form, _ = _load(conn, user, form_id, manage=True)
        if form["status"] not in allowed:
            raise ConflictError(f"A {form['status']} form cannot be {action}.", code="form_status")
        if target == "closed":
            conn.execute(
                "update public.forms set status = 'closed', closed_at = now(), closed_by = %s "
                "where id = %s",
                (user.profile_id, form_id),
            )
        elif target == "published":
            conn.execute(
                "update public.forms set status = 'published', closed_at = null, closed_by = null "
                "where id = %s",
                (form_id,),
            )
        else:
            conn.execute(
                "update public.forms set status = 'archived', archived_at = now() where id = %s",
                (form_id,),
            )
        audit_service.record(
            conn,
            f"form.{action}",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=form["institution_id"],
            entity_type="form",
            entity_id=form_id,
        )
    return get_form(user, form_id)


def close(user: CurrentUser, form_id: str) -> dict[str, Any]:
    return _transition(user, form_id, ("published",), "closed", "closed")


def reopen_form(user: CurrentUser, form_id: str) -> dict[str, Any]:
    return _transition(user, form_id, ("closed",), "published", "reopened")


def archive(user: CurrentUser, form_id: str) -> dict[str, Any]:
    return _transition(user, form_id, ("closed",), "archived", "archived")


def sync(user: CurrentUser, form_id: str) -> dict[str, Any]:
    from services import communication_jobs

    with db().connection() as conn:
        form, _ = _load(conn, user, form_id, manage=True)
        if form["status"] not in ("published", "closed"):
            raise ConflictError("Publish the form first.", code="form_not_published")
        result = sync_assignments(conn, user.profile_id, form_id)
        sent = communication_jobs.notify_assigned(conn, form_id, user.profile_id)
    return {**result, "notifications": sent}


def remind(user: CurrentUser, form_id: str) -> dict[str, Any]:
    """Remind every student (and guardians) who has not completed the form, now. At most
    once per student per day."""
    from services import communication_jobs

    with db().connection() as conn:
        form, _ = _load(conn, user, form_id, manage=True)
        if form["status"] != "published":
            raise ConflictError("Only an open form can be reminded about.", code="form_not_open")
        sent = communication_jobs.manual_form_reminder(conn, form_id, user.profile_id)
        audit_service.record(
            conn,
            "form.reminded",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=form["institution_id"],
            entity_type="form",
            entity_id=form_id,
            metadata={"notifications": sent},
        )
    return {"notifications": sent}


_ASSIGNMENTS_SQL = """
    select a.id::text as id, a.status, a.is_late, a.submission_count, a.submitted_at,
           a.reviewed_at, a.review_notes, a.reopened_until, a.assigned_at,
           s.id::text as student_id, s.full_name as student_name, s.enrollment_no,
           d.code as division_code, e.roll_no,
           sp.full_name as submitted_by_name, sp.role as submitted_by_role,
           rp.full_name as reviewed_by_name,
           (select count(*) from public.documents doc
             where doc.assignment_id = a.id and doc.deleted_at is null
               and doc.verification_status <> 'superseded') as document_count,
           count(*) over () as _total
    from public.student_form_assignments a
    join public.students s on s.id = a.student_id and s.deleted_at is null
    left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
    left join public.divisions d on d.id = e.division_id
    left join public.profiles sp on sp.id = a.submitted_by
    left join public.profiles rp on rp.id = a.reviewed_by
    where a.form_id = %(form)s
      and (%(status)s::text is null or a.status = %(status)s
           or (%(status)s = 'incomplete' and a.status in ('pending', 'resubmission_requested')))
      and (%(late)s::boolean is null or a.is_late = %(late)s)
      and (%(division)s::uuid is null or e.division_id = %(division)s)
      and (%(q)s::text is null or s.full_name ilike %(q)s or s.enrollment_no ilike %(q)s)
"""


def assignments(
    user: CurrentUser,
    form_id: str,
    *,
    status: str | None,
    late: bool | None,
    division_id: str | None,
    q: str | None,
    page: int,
    page_size: int | None,
) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    _can_read(user)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        form, managed = _load(conn, user, form_id)
        params: dict[str, Any] = {
            "form": form_id,
            "status": status,
            "late": late,
            "division": division_id,
            "q": like(q),
        }
        query: sql.Composable = sql.SQL(_ASSIGNMENTS_SQL)
        if not managed:
            predicate, extra = _scoped(user)
            query = query + sql.SQL(" and ") + predicate
            params.update(extra)
        query = query + sql.SQL(" order by d.code nulls last, e.roll_no nulls last, s.full_name")
        if page_size is not None:
            query = query + sql.SQL(" limit %(limit)s offset %(offset)s")
            params.update(limit=page_size, offset=(page - 1) * page_size)
        cur.execute(query, params)
        rows = cur.fetchall()
    meta = page_meta(page, page_size or max(len(rows), 1), rows)
    return serialise(rows), meta, serialise(_shape(form, managed=managed, now=_now()))


STATUS_LABELS = {
    "pending": "Not submitted",
    "submitted": "Waiting for review",
    "approved": "Approved",
    "rejected": "Rejected",
    "resubmission_requested": "Returned for correction",
}


def report_table(user: CurrentUser, form_id: str, status: str | None) -> dict[str, Any]:
    rows, _meta, form = assignments(
        user, form_id, status=status, late=None, division_id=None, q=None, page=1, page_size=None
    )
    return {
        "title": f"Submissions: {form['title']}",
        "subtitle": "Closing date: "
        + (form["due_at"][:16].replace("T", " ") if form.get("due_at") else "none"),
        "columns": [
            "Enrollment",
            "Student",
            "Division",
            "Status",
            "Late",
            "Submitted",
            "Reviewed by",
            "Remarks",
        ],
        "rows": [
            [
                r["enrollment_no"],
                r["student_name"],
                r["division_code"] or "",
                STATUS_LABELS.get(r["status"], r["status"]),
                "Yes" if r["is_late"] else "",
                (r["submitted_at"] or "")[:16].replace("T", " "),
                r["reviewed_by_name"] or "",
                r["review_notes"] or "",
            ]
            for r in rows
        ],
    }


def _load_assignment(
    conn: psycopg.Connection, user: CurrentUser, assignment_id: str, *, manage: bool = False
) -> tuple[dict[str, Any], dict[str, Any], bool]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select a.id::text as id, a.form_id::text as form_id, a.student_id::text as student_id,
                   a.status, a.is_late, a.submission_count, a.submitted_at, a.reviewed_at,
                   a.review_notes, a.reopened_until, a.reopen_reason, a.reopened_at,
                   a.assigned_at, a.institution_id::text as institution_id,
                   a.review_started_at
            from public.student_form_assignments a where a.id = %s
            """,
            (assignment_id,),
        )
        assignment = cur.fetchone()
    if assignment is None:
        raise NotFoundError("Submission not found.")
    form, managed = _load(conn, user, assignment["form_id"], manage=manage)
    if not managed and not scope.can_access_student(conn, user, assignment["student_id"]):
        raise NotFoundError("Submission not found.")
    return assignment, form, managed


def assignment_history(conn: psycopg.Connection, assignment_id: str) -> dict[str, Any]:
    """Versions, documents (current and earlier) and the event timeline."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select fs.id::text as id, fs.version, fs.response, fs.submitted_at, fs.is_late,
                   fs.status, fs.submitted_by_role, sp.full_name as submitted_by_name,
                   fs.reviewed_at, fs.review_remarks, rp.full_name as reviewed_by_name
            from public.form_submissions fs
            left join public.profiles sp on sp.id = fs.submitted_by
            left join public.profiles rp on rp.id = fs.reviewed_by
            where fs.assignment_id = %s order by fs.version desc
            """,
            (assignment_id,),
        )
        versions = cur.fetchall()
        cur.execute(
            """
            select d.id::text as id, d.document_key, d.title, d.original_name, d.mime_type,
                   d.size_bytes, d.version, d.verification_status, d.verification_remarks,
                   d.verified_at, vp.full_name as verified_by_name, d.created_at,
                   up.full_name as uploaded_by_name, d.uploaded_by_role,
                   d.submission_id::text as submission_id
            from public.documents d
            left join public.profiles vp on vp.id = d.verified_by
            left join public.profiles up on up.id = d.uploaded_by
            where d.assignment_id = %s and d.deleted_at is null
            order by d.document_key, d.version desc
            """,
            (assignment_id,),
        )
        documents = cur.fetchall()
        cur.execute(
            """
            select ev.action, ev.remarks, ev.created_at, ev.actor_role,
                   p.full_name as actor_name, ev.submission_id::text as submission_id
            from public.form_submission_events ev
            left join public.profiles p on p.id = ev.actor_id
            where ev.assignment_id = %s order by ev.created_at, ev.id
            """,
            (assignment_id,),
        )
        events = cur.fetchall()
    return {"versions": versions, "documents": documents, "events": events}


def assignment_detail(user: CurrentUser, assignment_id: str) -> dict[str, Any]:
    _can_read(user)
    with db().connection() as conn:
        assignment, form, managed = _load_assignment(conn, user, assignment_id)
        if managed and assignment["status"] == "submitted" and not assignment["review_started_at"]:
            # A reviewer opened it: the family now sees "Under review" and can no longer
            # change it unless asked to (S-50, A-203).
            started = conn.execute(
                "update public.student_form_assignments set review_started_at = now(), "
                "review_started_by = %s where id = %s and review_started_at is null "
                "returning review_started_at",
                (user.profile_id, assignment_id),
            ).fetchone()
            if started is not None:
                assignment["review_started_at"] = started[0]
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select s.id::text as id, s.full_name, s.enrollment_no, d.code as division_code,
                       e.roll_no
                from public.students s
                left join public.student_enrollments e
                  on e.student_id = s.id and e.status = 'active'
                left join public.divisions d on d.id = e.division_id
                where s.id = %s
                """,
                (assignment["student_id"],),
            )
            student = cur.fetchone()
        history = assignment_history(conn, assignment_id)
    shaped_form = _shape(form, managed=managed, now=_now())
    return serialise(
        {
            **{k: v for k, v in assignment.items() if k != "institution_id"},
            "student": student,
            "form": shaped_form,
            "can_review": managed and assignment["status"] == "submitted",
            "can_reopen": managed and user.is_admin,
            **history,
        }
    )


def review(user: CurrentUser, assignment_id: str, body: dict[str, Any]) -> dict[str, Any]:
    from services import communication_jobs

    errors = Errors()
    decision = body.get("decision")
    if decision not in ("approve", "reject"):
        errors.add("decision", "Choose approve or reject.")
    remarks = string_field(body, "remarks", errors, required=decision == "reject", max_length=2000)
    if decision == "reject" and remarks is None and "remarks" not in errors.fields:
        errors.add("remarks", "Explain what must be corrected.")
    raw_docs = body.get("documents") or []
    if not isinstance(raw_docs, list):
        errors.add("documents", "Must be a list.")
        raw_docs = []
    errors.raise_if_any()
    with db().connection() as conn:
        assignment, form, _ = _load_assignment(conn, user, assignment_id, manage=True)
        if assignment["status"] != "submitted":
            raise ConflictError(
                "Only a submission waiting for review can be approved or rejected.",
                code="not_reviewable",
            )
        allow = bool_field(body, "allow_resubmission", errors, default=form["allow_resubmission"])
        errors.raise_if_any()
        submission = conn.execute(
            "select id::text from public.form_submissions where assignment_id = %s "
            "and status = 'submitted' order by version desc limit 1",
            (assignment_id,),
        ).fetchone()
        if submission is None:  # pragma: no cover - status says there is one
            raise ConflictError("There is no submission to review.", code="not_reviewable")
        submission_id = submission[0]
        current_docs = {
            r[0]: r[1]
            for r in conn.execute(
                "select id::text, verification_status from public.documents "
                "where assignment_id = %s and deleted_at is null "
                "and verification_status <> 'superseded'",
                (assignment_id,),
            ).fetchall()
        }
        decisions: dict[str, tuple[str, str | None]] = {}
        for item in raw_docs:
            if not isinstance(item, dict) or item.get("id") not in current_docs:
                errors.add(
                    "documents", "A document in the review does not belong to this submission."
                )
                break
            status = item.get("status")
            note = (item.get("remarks") or "").strip()[:1000] or None
            if status not in ("verified", "rejected"):
                errors.add("documents", "Mark each document verified or rejected.")
                break
            if status == "rejected" and note is None:
                errors.add(f"documents.{item['id']}", "Say what is wrong with this document.")
            decisions[item["id"]] = (status, note)
        if decision == "approve" and any(s == "rejected" for s, _ in decisions.values()):
            errors.add("decision", "A submission with a rejected document cannot be approved.")
        errors.raise_if_any()
        if decision == "approve":
            for doc_id, status in current_docs.items():
                if status == "pending" and doc_id not in decisions:
                    decisions[doc_id] = ("verified", None)
        for doc_id, (status, note) in decisions.items():
            conn.execute(
                "update public.documents set verification_status = %s, verification_remarks = %s, "
                "verified_by = %s, verified_at = now() where id = %s",
                (status, note, user.profile_id, doc_id),
            )
            conn.execute(
                "insert into public.form_submission_events "
                "(institution_id, assignment_id, submission_id, action, actor_id, actor_role, "
                "remarks) "
                "values (%s, %s, %s, %s, %s, %s, %s)",
                (
                    assignment["institution_id"],
                    assignment_id,
                    submission_id,
                    "document_verified" if status == "verified" else "document_rejected",
                    user.profile_id,
                    user.role.value,
                    note,
                ),
            )
        new_status = (
            "approved"
            if decision == "approve"
            else ("resubmission_requested" if allow else "rejected")
        )
        conn.execute(
            "update public.form_submissions set status = %s, reviewed_by = %s, "
            "reviewed_at = now(), "
            "review_remarks = %s where id = %s",
            (new_status, user.profile_id, remarks, submission_id),
        )
        conn.execute(
            "update public.student_form_assignments set status = %s, reviewed_by = %s, "
            "reviewed_at = now(), review_notes = %s where id = %s",
            (new_status, user.profile_id, remarks, assignment_id),
        )
        conn.execute(
            "insert into public.form_submission_events "
            "(institution_id, assignment_id, submission_id, action, actor_id, actor_role, "
            "remarks) "
            "values (%s, %s, %s, %s, %s, %s, %s)",
            (
                assignment["institution_id"],
                assignment_id,
                submission_id,
                new_status,
                user.profile_id,
                user.role.value,
                remarks,
            ),
        )
        sent = communication_jobs.notify_review(conn, assignment_id, new_status, user.profile_id)
        audit_service.record(
            conn,
            f"form.submission_{new_status}",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=assignment["institution_id"],
            entity_type="form_submission",
            entity_id=submission_id,
            metadata={
                "form_id": form["id"],
                "student_id": assignment["student_id"],
                "documents": {k: v[0] for k, v in decisions.items()},
                "notifications": sent,
            },
        )
    detail = assignment_detail(user, assignment_id)
    detail["notifications"] = sent
    return detail


def reopen_assignment(
    user: CurrentUser, assignment_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    """An administrator lets one student submit again (after approval, a final
    rejection, or the form's closing), until a chosen time, with a reason."""
    from services import communication_jobs

    if not user.is_admin:
        raise ForbiddenError("Only college administrators can reopen a student's form.")
    errors = Errors()
    reason = string_field(body, "reason", errors, max_length=500)
    with db().connection() as conn:
        assignment, form, _ = _load_assignment(conn, user, assignment_id, manage=True)
        zone = institution_zone(conn, assignment["institution_id"])
        until = datetime_field(body, "until", errors, zone=zone)
        errors.raise_if_any()
        assert until is not None
        now = _now()
        if until <= now:
            errors.add("until", "Choose a time in the future.")
        elif until > now + timedelta(days=90):
            errors.add("until", "Reopen for at most 90 days.")
        if form["status"] == "archived":
            errors.add("until", "An archived form cannot be reopened.")
        errors.raise_if_any()
        new_status = (
            "resubmission_requested"
            if assignment["status"] in ("approved", "rejected")
            else assignment["status"]
        )
        conn.execute(
            """
            update public.student_form_assignments
            set reopened_until = %s, reopened_at = now(), reopened_by = %s, reopen_reason = %s,
                status = %s,
                review_notes = case when %s = 'resubmission_requested' then %s else review_notes end
            where id = %s
            """,
            (until, user.profile_id, reason, new_status, new_status, reason, assignment_id),
        )
        conn.execute(
            "insert into public.form_submission_events "
            "(institution_id, assignment_id, action, actor_id, actor_role, remarks) "
            "values (%s, %s, 'reopened', %s, %s, %s)",
            (assignment["institution_id"], assignment_id, user.profile_id, user.role.value, reason),
        )
        sent = communication_jobs.notify_reopened(conn, assignment_id, until, user.profile_id)
        audit_service.record(
            conn,
            "form.assignment_reopened",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=assignment["institution_id"],
            entity_type="form_assignment",
            entity_id=assignment_id,
            metadata={"until": until.isoformat(), "reason": reason, "notifications": sent},
        )
    return assignment_detail(user, assignment_id)
