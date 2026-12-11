"""Mark sheets: entering, submitting, reopening and correcting marks (Phase 6, ADR-028).

A mark sheet is one paper for one division. Who may do what:

    stage             when                                   who                  reason
    entry             sheet is a draft, not published        subject teacher*     no
                                                             or administrator
    correction        sheet submitted, not published         administrator        required
                                                             (exams.manage)
    post_publication  results published                     administrator        required
                                                             (exams.manage +
                                                              marks.publish)

    * only a teacher actively assigned to that subject in that division. Class
      teachers and other teachers of the division may read the sheet, not change it.

Submitting needs complete marks (each part of each student entered or marked absent).
An administrator can reopen a submitted sheet with a reason, which returns it to the
teacher. A correction after publication recomputes the affected students' results and
writes a revised publication with "revised result" notifications (result_service).

Every change is written to mark_changes (append-only) with the old and new values;
saving, submitting, reopening and corrections are audited. Marks entry opens once an
examination is scheduled; drafts are invisible to teachers.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import exam_calc as calc
from services import exam_service as exams
from services.admin_common import db, institution_scope, serialise
from services.permissions import Permission, Role
from utils.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from utils.validation import Errors, string_field

ENTRY_FIELDS = frozenset(
    {
        "student_id",
        "internal_marks",
        "external_marks",
        "internal_absent",
        "external_absent",
        "remarks",
    }
)
MAX_ENTRIES = 500


# ------------------------------------------------------------------ access


def _is_subject_teacher(
    conn: psycopg.Connection, user: CurrentUser, division_id: str, subject_id: str
) -> bool:
    row = conn.execute(
        """
        select exists (
            select 1 from public.teacher_assignments ta
            join public.teachers t on t.id = ta.teacher_id
            where ta.division_id = %s and ta.subject_id = %s and ta.is_active
              and ta.assignment_type = 'subject'
              and t.profile_id = %s and t.status = 'active' and t.deleted_at is null
        )
        """,
        (division_id, subject_id, user.profile_id),
    ).fetchone()
    return bool(row and row[0])


def _is_class_teacher(conn: psycopg.Connection, user: CurrentUser, division_id: str) -> bool:
    row = conn.execute(
        """
        select exists (
            select 1 from public.teacher_assignments ta
            join public.teachers t on t.id = ta.teacher_id
            where ta.division_id = %s and ta.is_active and ta.assignment_type = 'class_teacher'
              and t.profile_id = %s and t.status = 'active' and t.deleted_at is null
        )
        """,
        (division_id, user.profile_id),
    ).fetchone()
    return bool(row and row[0])


def _context(
    conn: psycopg.Connection, user: CurrentUser, paper_id: str, division_id: str
) -> dict[str, Any]:
    """Paper, examination, division and what the caller may do. Anything outside the
    caller's scope answers 404, like a record that does not exist."""
    institution = institution_scope(user, conn)
    paper = exams.load_paper(conn, institution, paper_id)
    exam = exams.load_exam(conn, institution, paper["examination_id"])
    is_admin = user.role in (Role.SUPER_ADMIN, Role.COLLEGE_ADMIN)
    if exam["status"] == "draft" and not is_admin:
        raise NotFoundError("Paper not found.")
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, code, name from public.divisions"
            " where id = %s and semester_id = %s and deleted_at is null",
            (division_id, exam["semester_id"]),
        )
        division = cur.fetchone()
    if division is None:
        raise NotFoundError("Class not found.")
    subject_teacher = (not is_admin) and _is_subject_teacher(
        conn, user, division_id, paper["subject_id"]
    )
    if not is_admin and not subject_teacher and not _is_class_teacher(conn, user, division_id):
        raise NotFoundError("Paper not found.")
    return {
        "institution": institution,
        "paper": paper,
        "exam": exam,
        "division": division,
        "is_admin": is_admin,
        "subject_teacher": subject_teacher,
    }


_SHEET_SQL = """
select ms.id::text as id, ms.status, ms.submitted_at, sp.full_name as submitted_by_name,
       ms.reopened_at, rp.full_name as reopened_by_name, ms.reopen_reason, ms.reopen_count
from public.mark_sheets ms
left join public.profiles sp on sp.id = ms.submitted_by
left join public.profiles rp on rp.id = ms.reopened_by
where ms.examination_subject_id = %s and ms.division_id = %s
"""
_SHEET_SQL_LOCKED = _SHEET_SQL + "for update of ms"


def _sheet_row(conn: psycopg.Connection, paper_id: str, division_id: str, *, lock: bool = False):
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SHEET_SQL_LOCKED if lock else _SHEET_SQL, (paper_id, division_id))
        return cur.fetchone()


def _ensure_sheet(
    conn: psycopg.Connection, institution: str, paper_id: str, division_id: str
) -> dict[str, Any]:
    conn.execute(
        """
        insert into public.mark_sheets (institution_id, examination_subject_id, division_id)
        values (%s, %s, %s)
        on conflict (examination_subject_id, division_id) do nothing
        """,
        (institution, paper_id, division_id),
    )
    row = _sheet_row(conn, paper_id, division_id, lock=True)
    assert row is not None
    return row


def _mode(
    ctx: dict[str, Any], sheet: dict[str, Any] | None, user: CurrentUser
) -> tuple[str, str | None]:
    """(mode, why read-only). Modes: entry, correction, post_publication, read."""
    exam = ctx["exam"]
    status = (sheet or {}).get("status", "draft")
    if exam["status"] == "cancelled":
        return "read", "This examination is cancelled."
    if exam["status"] == "draft":
        return "read", "Marks entry opens when the examination is scheduled."
    if exam["status"] == "published":
        if (
            ctx["is_admin"]
            and user.has(Permission.EXAMS_MANAGE)
            and user.has(Permission.MARKS_PUBLISH)
        ):
            return "post_publication", None
        return "read", "The results are published. Ask the college office to correct a mark."
    if status == "submitted":
        if ctx["is_admin"] and user.has(Permission.EXAMS_MANAGE):
            return "correction", None
        return "read", "These marks are submitted. Ask the college office to reopen the sheet."
    if ctx["is_admin"] or (ctx["subject_teacher"] and user.has(Permission.MARKS_ENTER)):
        return "entry", None
    return "read", "Only the subject teacher enters these marks."


def _roster(conn: psycopg.Connection, ctx: dict[str, Any]) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as student_id, s.full_name, s.enrollment_no, se.roll_no,
                   m.id::text as mark_id, m.internal_marks, m.external_marks, m.internal_absent,
                   m.external_absent, m.remarks, m.change_count, m.updated_at
            from public.student_enrollments se
            join public.students s on s.id = se.student_id and s.deleted_at is null
            left join public.marks m
              on m.examination_subject_id = %s and m.student_id = s.id
            where se.division_id = %s and se.semester_id = %s and se.status <> 'withdrawn'
            order by se.roll_no, s.full_name
            """,
            (ctx["paper"]["id"], ctx["division"]["id"], ctx["exam"]["semester_id"]),
        )
        return cur.fetchall()


def _sheet_view(conn: psycopg.Connection, user: CurrentUser, ctx: dict[str, Any]) -> dict[str, Any]:
    sheet = _sheet_row(conn, ctx["paper"]["id"], ctx["division"]["id"])
    mode, why = _mode(ctx, sheet, user)
    paper = calc.Paper.of(ctx["paper"])
    bands = [calc.Band.of(b) for b in exams.load_bands(conn, ctx["exam"]["grading_scheme_id"])]
    students = []
    results = []
    for row in _roster(conn, ctx):
        has_row = row["mark_id"] is not None
        result = calc.subject_result(paper, calc.Mark.of(row) if has_row else None, bands)
        results.append(result)
        students.append(
            {
                **row,
                "total": float(result.total) if result.complete else None,
                "complete": result.complete,
                "passed": result.passed if result.complete else None,
                "grade": result.grade if result.complete else None,
            }
        )
    status = (sheet or {}).get("status", "draft")
    complete = bool(students) and all(s["complete"] for s in students)
    can_submit = (
        ctx["exam"]["status"] == "scheduled"
        and status == "draft"
        and (ctx["is_admin"] or (ctx["subject_teacher"] and user.has(Permission.MARKS_ENTER)))
    )
    return serialise(
        {
            "exam": {
                k: ctx["exam"][k]
                for k in (
                    "id",
                    "name",
                    "status",
                    "exam_type",
                    "exam_type_name",
                    "course_code",
                    "semester_number",
                    "academic_year",
                    "result_published_at",
                    "result_version",
                    "grading_scheme_name",
                )
            },
            "paper": ctx["paper"],
            "division": ctx["division"],
            "sheet": sheet or {"status": "draft", "reopen_count": 0},
            "mode": mode,
            "read_only_reason": why,
            "reason_required": mode in ("correction", "post_publication"),
            "can_submit": can_submit,
            "complete": complete,
            "can_reopen": (
                ctx["is_admin"]
                and user.has(Permission.EXAMS_MANAGE)
                and ctx["exam"]["status"] == "scheduled"
                and status == "submitted"
            ),
            "students": students,
            "summary": calc.statistics(results),
        }
    )


def get_sheet(user: CurrentUser, paper_id: str, division_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        ctx = _context(conn, user, paper_id, division_id)
        return _sheet_view(conn, user, ctx)


# ------------------------------------------------------------------ list


def list_sheets(
    user: CurrentUser, *, examination_id: str | None, status: str | None
) -> list[dict[str, Any]]:
    """Papers x divisions of scheduled and published examinations: every one for an
    administrator, the caller's assigned subjects for a teacher."""
    is_admin = user.role in (Role.SUPER_ADMIN, Role.COLLEGE_ADMIN)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            """
            select ex.id::text as examination_id, ex.name as examination_name, ex.status as
                   examination_status, t.name as exam_type_name, c.code as course_code,
                   sem.number as semester_number, es.id::text as examination_subject_id,
                   sub.code as subject_code, sub.name as subject_name, es.exam_date,
                   d.id::text as division_id, d.code as division_code, d.name as division_name,
                   coalesce(ms.status, 'draft') as status, ms.submitted_at, ms.reopen_count,
                   ms.reopen_reason,
                   (select count(*) from public.student_enrollments se
                      join public.students s on s.id = se.student_id and s.deleted_at is null
                     where se.division_id = d.id and se.semester_id = ex.semester_id
                       and se.status <> 'withdrawn')::int as students,
                   (select count(*) from public.student_enrollments se
                      join public.students s on s.id = se.student_id and s.deleted_at is null
                      join public.marks m on m.examination_subject_id = es.id
                                         and m.student_id = se.student_id
                     where se.division_id = d.id and se.semester_id = ex.semester_id
                       and se.status <> 'withdrawn'
                       and (es.internal_max_marks is null or m.internal_marks is not null
                            or m.internal_absent)
                       and (es.external_max_marks is null or m.external_marks is not null
                            or m.external_absent))::int as entered
            from public.examination_subjects es
            join public.examinations ex on ex.id = es.examination_id
            join public.examination_types t on t.id = ex.examination_type_id
            join public.semesters sem on sem.id = ex.semester_id
            join public.courses c on c.id = sem.course_id
            join public.subjects sub on sub.id = es.subject_id
            join public.divisions d on d.semester_id = ex.semester_id and d.deleted_at is null
            left join public.mark_sheets ms
              on ms.examination_subject_id = es.id and ms.division_id = d.id
            where ex.institution_id = %(i)s and ex.deleted_at is null
              and ex.status in ('scheduled', 'published')
              and (%(exam)s::uuid is null or ex.id = %(exam)s::uuid)
              and (%(admin)s or exists (
                    select 1 from public.teacher_assignments ta
                    join public.teachers tt on tt.id = ta.teacher_id
                    where ta.division_id = d.id and ta.subject_id = es.subject_id
                      and ta.is_active and ta.assignment_type = 'subject'
                      and tt.profile_id = %(profile)s and tt.status = 'active'
                      and tt.deleted_at is null))
            order by (ex.status = 'published'), es.exam_date nulls last, ex.name, sub.code, d.code
            """,
            {
                "i": institution,
                "exam": examination_id,
                "admin": is_admin,
                "profile": user.profile_id,
            },
        )
        rows = [r for r in cur.fetchall() if r["students"] > 0]
    if status:
        rows = [r for r in rows if r["status"] == status]
    return serialise(rows)


# ------------------------------------------------------------------ save


def _parse_entries(
    body: dict[str, Any], paper: calc.Paper, roster: dict[str, dict[str, Any]], errors: Errors
) -> list[dict[str, Any]]:
    raw = body.get("entries")
    if not isinstance(raw, list) or not raw:
        errors.add("entries", "Send at least one student's marks.")
        return []
    if len(raw) > MAX_ENTRIES:
        errors.add("entries", f"Send at most {MAX_ENTRIES} students at a time.")
        return []
    seen: set[str] = set()
    entries: list[dict[str, Any]] = []
    for index, item in enumerate(raw):
        prefix = f"entries.{index}"
        if not isinstance(item, dict):
            errors.add(prefix, "Each entry must be an object.")
            continue
        for key in item:
            if key not in ENTRY_FIELDS:
                errors.add(f"{prefix}.{key}", "Unknown field.")
        student = str(item.get("student_id") or "")
        if student not in roster:
            errors.add(f"{prefix}.student_id", "This student is not on this class's sheet.")
            continue
        if student in seen:
            errors.add(f"{prefix}.student_id", "This student appears twice.")
            continue
        seen.add(student)
        entry: dict[str, Any] = {"student_id": student}
        for part in calc.PARTS:
            value_key, absent_key = f"{part}_marks", f"{part}_absent"
            absent = item.get(absent_key, False)
            if absent is None:
                absent = False
            if not isinstance(absent, bool):
                errors.add(f"{prefix}.{absent_key}", "Must be true or false.")
                absent = False
            maximum = paper.part_max(part)
            if maximum is None:
                if item.get(value_key) not in (None, "") or absent:
                    errors.add(f"{prefix}.{value_key}", f"This paper has no {part} part.")
                entry[value_key], entry[absent_key] = None, False
                continue
            value = calc.marks_value(
                item.get(value_key), f"{prefix}.{value_key}", errors, maximum=maximum
            )
            if absent and value is not None:
                errors.add(f"{prefix}.{value_key}", "Leave the marks empty for an absent student.")
            entry[value_key], entry[absent_key] = value, absent
        remarks = item.get("remarks")
        if remarks is not None and not isinstance(remarks, str):
            errors.add(f"{prefix}.remarks", "Must be text.")
            remarks = None
        remarks = (remarks or "").strip() or None
        if remarks and len(remarks) > 500:
            errors.add(f"{prefix}.remarks", "Use at most 500 characters.")
        entry["remarks"] = remarks
        entries.append(entry)
    return entries


def _same(existing: dict[str, Any], entry: dict[str, Any]) -> bool:
    def norm(v: Any) -> Decimal | None:
        return None if v is None else calc.dec(v).quantize(calc.CENT)

    return (
        norm(existing.get("internal_marks")) == norm(entry["internal_marks"])
        and norm(existing.get("external_marks")) == norm(entry["external_marks"])
        and bool(existing.get("internal_absent")) == entry["internal_absent"]
        and bool(existing.get("external_absent")) == entry["external_absent"]
        and (existing.get("remarks") or None) == entry["remarks"]
    )


def _blank(entry: dict[str, Any]) -> bool:
    return (
        entry["internal_marks"] is None
        and entry["external_marks"] is None
        and not entry["internal_absent"]
        and not entry["external_absent"]
    )


def save_marks(
    user: CurrentUser, paper_id: str, division_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    errors = Errors()
    for key in body:
        if key not in ("entries", "reason"):
            errors.add(key, "Unknown field.")
    with db().connection() as conn:
        ctx = _context(conn, user, paper_id, division_id)
        institution, exam_id = ctx["institution"], ctx["exam"]["id"]
        with conn.transaction():
            # Publication takes the examination row FOR UPDATE: this waits for it, so
            # marks never change underneath a publication.
            status_row = conn.execute(
                "select status from public.examinations where id = %s for share", (exam_id,)
            ).fetchone()
            ctx["exam"]["status"] = status_row[0] if status_row else ctx["exam"]["status"]
            sheet = _ensure_sheet(conn, institution, paper_id, division_id)
            mode, why = _mode(ctx, sheet, user)
            if mode == "read":
                if ctx["subject_teacher"] or ctx["is_admin"]:
                    raise ConflictError(
                        why or "These marks cannot be changed.", code="sheet_locked"
                    )
                raise ForbiddenError(why or "Only the subject teacher enters these marks.")
            reason = None
            if mode in ("correction", "post_publication"):
                reason = string_field(body, "reason", errors, max_length=500)
                if reason is not None and len(reason) < 5:
                    errors.add("reason", "Explain the correction in a few words.")
            roster = {r["student_id"]: r for r in _roster(conn, ctx)}
            paper = calc.Paper.of(ctx["paper"])
            entries = _parse_entries(body, paper, roster, errors)
            if mode != "entry":
                for index, entry in enumerate(entries):
                    if not calc.is_complete(paper, calc.Mark.of(entry)):
                        errors.add(
                            f"entries.{index}.student_id",
                            "After submission every part needs marks or absent.",
                        )
            errors.raise_if_any()
            changed = _write(conn, user, ctx, mode, reason, entries, roster)
            if changed:
                action = "marks.saved" if mode == "entry" else "marks.corrected"
                exams._audit(
                    conn,
                    user,
                    institution,
                    action,
                    "mark_sheet",
                    sheet["id"],
                    {
                        "examination_id": exam_id,
                        "examination_subject_id": paper_id,
                        "division_id": division_id,
                        "stage": mode,
                        "reason": reason,
                        "students": len(changed),
                        "changes": changed if mode != "entry" else None,
                    },
                )
            revision = None
            if mode == "post_publication" and changed:
                from services import result_service

                revision = result_service.revise(
                    conn,
                    user,
                    institution,
                    exam_id,
                    [c["student_id"] for c in changed],
                    present_reason(reason),
                )
        view = _sheet_view(conn, user, _context(conn, user, paper_id, division_id))
        view["saved"] = len(changed)
        view["revision"] = revision
        return view


def present_reason(reason: str | None) -> str:
    if reason is None:  # pragma: no cover - validated before
        raise ValidationError(details={"reason": ["This field is required."]})
    return reason


def _write(
    conn: psycopg.Connection,
    user: CurrentUser,
    ctx: dict[str, Any],
    stage: str,
    reason: str | None,
    entries: list[dict[str, Any]],
    roster: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    changed: list[dict[str, Any]] = []
    for entry in entries:
        existing = roster[entry["student_id"]]
        has_row = existing["mark_id"] is not None
        if has_row and _same(existing, entry):
            continue
        if not has_row and _blank(entry) and not entry["remarks"]:
            continue
        row = conn.execute(
            """
            insert into public.marks
                (institution_id, examination_subject_id, student_id, internal_marks,
                 external_marks, internal_absent, external_absent, remarks, entered_by,
                 last_changed_by, change_count)
            values (%(i)s, %(paper)s, %(student)s, %(internal_marks)s, %(external_marks)s,
                    %(internal_absent)s, %(external_absent)s, %(remarks)s, %(actor)s, %(actor)s, 1)
            on conflict (examination_subject_id, student_id) do update
            set internal_marks = excluded.internal_marks,
                external_marks = excluded.external_marks,
                internal_absent = excluded.internal_absent,
                external_absent = excluded.external_absent,
                remarks = excluded.remarks,
                last_changed_by = excluded.last_changed_by,
                change_count = public.marks.change_count + 1
            returning id::text
            """,
            {
                **entry,
                "i": ctx["institution"],
                "paper": ctx["paper"]["id"],
                "student": entry["student_id"],
                "actor": user.profile_id,
            },
        ).fetchone()
        assert row is not None
        conn.execute(
            """
            insert into public.mark_changes
                (institution_id, mark_id, examination_subject_id, student_id, stage,
                 old_internal_marks, new_internal_marks, old_external_marks, new_external_marks,
                 old_internal_absent, new_internal_absent, old_external_absent,
                 new_external_absent, old_remarks, new_remarks, reason, changed_by)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                ctx["institution"],
                row[0],
                ctx["paper"]["id"],
                entry["student_id"],
                stage,
                existing["internal_marks"],
                entry["internal_marks"],
                existing["external_marks"],
                entry["external_marks"],
                existing["internal_absent"] if has_row else None,
                entry["internal_absent"],
                existing["external_absent"] if has_row else None,
                entry["external_absent"],
                existing["remarks"],
                entry["remarks"],
                reason,
                user.profile_id,
            ),
        )
        changed.append(
            {
                "student_id": entry["student_id"],
                "before": {
                    k: existing[k]
                    for k in (
                        "internal_marks",
                        "external_marks",
                        "internal_absent",
                        "external_absent",
                    )
                }
                if has_row
                else None,
                "after": {
                    k: entry[k]
                    for k in (
                        "internal_marks",
                        "external_marks",
                        "internal_absent",
                        "external_absent",
                    )
                },
            }
        )
    return serialise(changed)


# ------------------------------------------------------------------ submit / reopen


def submit(user: CurrentUser, paper_id: str, division_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        ctx = _context(conn, user, paper_id, division_id)
        if not ctx["is_admin"] and not (
            ctx["subject_teacher"] and user.has(Permission.MARKS_ENTER)
        ):
            raise ForbiddenError("Only the subject teacher submits these marks.")
        with conn.transaction():
            conn.execute(
                "select 1 from public.examinations where id = %s for share", (ctx["exam"]["id"],)
            )
            exam = exams.load_exam(conn, ctx["institution"], ctx["exam"]["id"])
            if exam["status"] != "scheduled":
                raise ConflictError(
                    "Marks can be submitted only for a scheduled examination.",
                    code="exam_not_scheduled",
                )
            sheet = _ensure_sheet(conn, ctx["institution"], paper_id, division_id)
            if sheet["status"] == "submitted":
                raise ConflictError("These marks are already submitted.", code="already_submitted")
            roster = _roster(conn, ctx)
            paper = calc.Paper.of(ctx["paper"])
            missing = [
                r["full_name"]
                for r in roster
                if r["mark_id"] is None or not calc.is_complete(paper, calc.Mark.of(r))
            ]
            if not roster:
                raise ValidationError("No students are enrolled in this class.", code="no_students")
            if missing:
                raise ValidationError(
                    f"Enter marks or mark absent for every student first ({len(missing)} missing).",
                    code="marks_incomplete",
                    details={"students": missing[:50]},
                )
            conn.execute(
                "update public.mark_sheets set status = 'submitted', submitted_by = %s,"
                " submitted_at = now() where id = %s",
                (user.profile_id, sheet["id"]),
            )
            exams._audit(
                conn,
                user,
                ctx["institution"],
                "marks.submitted",
                "mark_sheet",
                sheet["id"],
                {
                    "examination_id": exam["id"],
                    "examination_subject_id": paper_id,
                    "division_id": division_id,
                    "students": len(roster),
                },
            )
        return _sheet_view(conn, user, _context(conn, user, paper_id, division_id))


def reopen(
    user: CurrentUser, paper_id: str, division_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    errors = Errors()
    for key in body:
        if key != "reason":
            errors.add(key, "Unknown field.")
    reason = string_field(body, "reason", errors, max_length=500)
    if reason is not None and len(reason) < 5:
        errors.add("reason", "Explain why in a few words.")
    errors.raise_if_any()
    with db().connection() as conn:
        ctx = _context(conn, user, paper_id, division_id)
        if not ctx["is_admin"]:  # pragma: no cover - route requires exams.manage
            raise ForbiddenError()
        with conn.transaction():
            conn.execute(
                "select 1 from public.examinations where id = %s for share", (ctx["exam"]["id"],)
            )
            exam = exams.load_exam(conn, ctx["institution"], ctx["exam"]["id"])
            if exam["status"] != "scheduled":
                raise ConflictError(
                    "Published results are corrected with a reason, not reopened.",
                    code="exam_not_scheduled",
                )
            sheet = _sheet_row(conn, paper_id, division_id, lock=True)
            if sheet is None or sheet["status"] != "submitted":
                raise ConflictError("These marks are not submitted.", code="not_submitted")
            conn.execute(
                "update public.mark_sheets set status = 'draft', submitted_at = null,"
                " submitted_by = null, reopened_by = %s, reopened_at = now(), reopen_reason = %s,"
                " reopen_count = reopen_count + 1 where id = %s",
                (user.profile_id, reason, sheet["id"]),
            )
            exams._audit(
                conn,
                user,
                ctx["institution"],
                "marks.reopened",
                "mark_sheet",
                sheet["id"],
                {
                    "examination_id": exam["id"],
                    "examination_subject_id": paper_id,
                    "division_id": division_id,
                    "reason": reason,
                },
            )
        return _sheet_view(conn, user, _context(conn, user, paper_id, division_id))


# ------------------------------------------------------------------ history


def history(user: CurrentUser, paper_id: str, division_id: str) -> list[dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        ctx = _context(conn, user, paper_id, division_id)
        cur.execute(
            """
            select mc.id::text as id, mc.student_id::text as student_id, s.full_name,
                   s.enrollment_no, mc.stage, mc.old_internal_marks, mc.new_internal_marks,
                   mc.old_external_marks, mc.new_external_marks, mc.old_internal_absent,
                   mc.new_internal_absent, mc.old_external_absent, mc.new_external_absent,
                   mc.old_remarks, mc.new_remarks, mc.reason, mc.changed_at,
                   p.full_name as changed_by_name
            from public.mark_changes mc
            join public.students s on s.id = mc.student_id
            left join public.profiles p on p.id = mc.changed_by
            where mc.examination_subject_id = %s
              and exists (select 1 from public.student_enrollments se
                          where se.student_id = mc.student_id and se.division_id = %s
                            and se.semester_id = %s)
            order by mc.changed_at desc
            limit 500
            """,
            (paper_id, division_id, ctx["exam"]["semester_id"]),
        )
        return serialise(cur.fetchall())
