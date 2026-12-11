"""Who a form or announcement is for (ADR-030, ADR-032).

A target is the whole college, a department, a course, a semester, a division or one
student. Administrators may use any target of their college. Teachers who were granted
forms.manage or announcements.manage may target only divisions they are assigned to
(as subject or class teacher) and students enrolled in those divisions (register §8).

Students are resolved from active students and their active enrollment. Every id is
a UUID, so a viewer's context (their student, division, semester, course and
department ids) can be matched against target ids in one array comparison.
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services.permissions import Role
from utils.validation import Errors

TARGET_TYPES = ("institution", "department", "course", "semester", "division", "student")
TEACHER_TARGET_TYPES = ("division", "student")
AUDIENCES = ("all", "students", "parents", "teachers", "staff")
LEARNER_AUDIENCES = ("all", "students", "parents")
MAX_TARGETS = 50

_LOOKUP = {
    "department": (
        "select id::text, name || ' (' || code || ')' as label from public.departments "
        "where id = any(%(ids)s::uuid[]) and institution_id = %(i)s and deleted_at is null"
    ),
    "course": (
        "select id::text, name || ' (' || code || ')' as label from public.courses "
        "where id = any(%(ids)s::uuid[]) and institution_id = %(i)s and deleted_at is null"
    ),
    "semester": (
        "select s.id::text, c.code || ' semester ' || s.number || ' (' || ay.label || ')' as label "
        "from public.semesters s join public.courses c on c.id = s.course_id "
        "join public.academic_years ay on ay.id = s.academic_year_id "
        "where s.id = any(%(ids)s::uuid[]) and s.institution_id = %(i)s"
    ),
    "division": (
        "select id::text, code as label from public.divisions "
        "where id = any(%(ids)s::uuid[]) and institution_id = %(i)s and deleted_at is null"
    ),
    "student": (
        "select id::text, full_name || ' (' || enrollment_no || ')' as label from public.students "
        "where id = any(%(ids)s::uuid[]) and institution_id = %(i)s and deleted_at is null"
    ),
}


def parse_targets(raw: Any, errors: Errors, field: str = "targets") -> list[tuple[str, str | None]]:
    """[{target_type, target_id?}] -> [(type, id)], de-duplicated, shape-checked only."""
    import uuid

    if not isinstance(raw, list) or not raw:
        errors.add(field, "Choose at least one group of students.")
        return []
    if len(raw) > MAX_TARGETS:
        errors.add(field, f"Choose at most {MAX_TARGETS} groups.")
        return []
    out: list[tuple[str, str | None]] = []
    for item in raw:
        if not isinstance(item, dict) or item.get("target_type") not in TARGET_TYPES:
            errors.add(field, "Each group needs a valid type.")
            return []
        kind = str(item["target_type"])
        if kind == "institution":
            target: tuple[str, str | None] = (kind, None)
        else:
            try:
                target = (kind, str(uuid.UUID(str(item.get("target_id")))))
            except ValueError:
                errors.add(field, "Each group needs a valid choice.")
                return []
        if target not in out:
            out.append(target)
    return out


def teacher_division_ids(conn: psycopg.Connection, user: CurrentUser) -> list[str]:
    rows = conn.execute(
        """
        select distinct ta.division_id::text
        from public.teacher_assignments ta
        join public.teachers t on t.id = ta.teacher_id
        where t.profile_id = %s and ta.is_active and t.status = 'active' and t.deleted_at is null
        """,
        (user.profile_id,),
    ).fetchall()
    return [r[0] for r in rows]


def check_targets(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    targets: list[tuple[str, str | None]],
    errors: Errors,
    field: str = "targets",
) -> list[dict[str, Any]]:
    """Existence in the college and the caller's right to use each target. Returns the
    targets with labels."""
    teacher = user.role is Role.TEACHER
    divisions = set(teacher_division_ids(conn, user)) if teacher else set()
    labelled: list[dict[str, Any]] = []
    by_type: dict[str, list[str]] = {}
    for kind, target_id in targets:
        if teacher and kind not in TEACHER_TARGET_TYPES:
            errors.add(field, "Teachers can choose only their own divisions or students.")
            return []
        if target_id is not None:
            by_type.setdefault(kind, []).append(target_id)
    labels: dict[str, str] = {}
    for kind, ids in by_type.items():
        rows = conn.execute(_LOOKUP[kind], {"ids": ids, "i": institution}).fetchall()
        found = {r[0]: r[1] for r in rows}
        if len(found) != len(set(ids)):
            errors.add(field, f"A chosen {kind} does not exist in this college.")
            return []
        labels.update(found)
    if teacher:
        outside = [d for d in by_type.get("division", []) if d not in divisions]
        students = by_type.get("student", [])
        if students:
            rows = conn.execute(
                """
                select distinct e.student_id::text from public.student_enrollments e
                where e.student_id = any(%s::uuid[]) and e.status = 'active'
                  and e.division_id = any(%s::uuid[])
                """,
                (students, list(divisions)),
            ).fetchall()
            allowed = {r[0] for r in rows}
            outside += [s for s in students if s not in allowed]
        if outside:
            errors.add(field, "Teachers can choose only divisions they teach and their students.")
            return []
    for kind, target_id in targets:
        labelled.append(
            {
                "target_type": kind,
                "target_id": target_id,
                "label": "Whole college" if target_id is None else labels[target_id],
            }
        )
    return labelled


def describe(
    conn: psycopg.Connection, institution: str, rows: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Add labels to stored target rows ({target_type, target_id, ...})."""
    by_type: dict[str, list[str]] = {}
    for row in rows:
        if row["target_id"] is not None:
            by_type.setdefault(row["target_type"], []).append(str(row["target_id"]))
    labels: dict[str, str] = {}
    for kind, ids in by_type.items():
        labels.update(dict(conn.execute(_LOOKUP[kind], {"ids": ids, "i": institution}).fetchall()))
    out = []
    for row in rows:
        target_id = None if row["target_id"] is None else str(row["target_id"])
        label = "Whole college" if target_id is None else labels.get(target_id, "(removed)")
        out.append({**row, "target_id": target_id, "label": label})
    return out


def resolve_students(
    conn: psycopg.Connection, institution: str, targets: list[tuple[str, str | None]]
) -> list[str]:
    """Active students of the college matching any target."""
    if not targets:
        return []
    everyone = any(kind == "institution" for kind, _ in targets)
    ids = [t for _, t in targets if t is not None]
    rows = conn.execute(
        """
        select s.id::text
        from public.students s
        left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
        left join public.semesters sem on sem.id = e.semester_id
        left join public.courses c on c.id = sem.course_id
        where s.institution_id = %(i)s and s.deleted_at is null and s.status = 'active'
          and (%(everyone)s
               or s.id = any(%(ids)s::uuid[]) or e.division_id = any(%(ids)s::uuid[])
               or e.semester_id = any(%(ids)s::uuid[]) or sem.course_id = any(%(ids)s::uuid[])
               or c.department_id = any(%(ids)s::uuid[]))
        group by s.id
        order by s.id
        """,
        {"i": institution, "everyone": everyone, "ids": ids},
    ).fetchall()
    return [r[0] for r in rows]


def resolve_teachers(
    conn: psycopg.Connection, institution: str, targets: list[tuple[str, str | None]]
) -> list[str]:
    """Profile ids of active teachers concerned by the targets (department members and
    teachers assigned to a targeted division, semester or course)."""
    everyone = any(kind == "institution" for kind, _ in targets)
    ids = [t for kind, t in targets if t is not None and kind != "student"]
    if not everyone and not ids:
        return []
    rows = conn.execute(
        """
        select distinct t.profile_id::text
        from public.teachers t
        join public.profiles p on p.id = t.profile_id and p.status <> 'disabled'
        where t.institution_id = %(i)s and t.status = 'active' and t.deleted_at is null
          and (%(everyone)s or t.department_id = any(%(ids)s::uuid[])
               or exists (select 1 from public.teacher_assignments ta
                          join public.divisions d on d.id = ta.division_id
                          join public.semesters sem on sem.id = d.semester_id
                          where ta.teacher_id = t.id and ta.is_active
                            and (d.id = any(%(ids)s::uuid[]) or sem.id = any(%(ids)s::uuid[])
                                 or sem.course_id = any(%(ids)s::uuid[]))))
        """,
        {"i": institution, "everyone": everyone, "ids": ids},
    ).fetchall()
    return [r[0] for r in rows]


def resolve_admins(conn: psycopg.Connection, institution: str) -> list[str]:
    rows = conn.execute(
        """
        select p.id::text from public.profiles p
        join public.admin_users au on au.profile_id = p.id and au.deleted_at is null
        where p.institution_id = %s and p.role = 'COLLEGE_ADMIN' and p.status <> 'disabled'
        """,
        (institution,),
    ).fetchall()
    return [r[0] for r in rows]


def viewer_context(conn: psycopg.Connection, user: CurrentUser) -> dict[str, Any]:
    """The ids a viewer's announcements can be targeted at, and their audiences."""
    if user.role in (Role.STUDENT, Role.PARENT):
        if user.role is Role.STUDENT:
            students = [user.student_id] if user.student_id else []
            audiences = ["all", "students"]
        else:
            rows = conn.execute(
                """
                select sp.student_id::text from public.student_parents sp
                join public.students s on s.id = sp.student_id and s.deleted_at is null
                where sp.parent_id = %s
                """,
                (user.parent_id,),
            ).fetchall()
            students = [r[0] for r in rows]
            audiences = ["all", "parents"]
        ids: set[str] = set(students)
        if students:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    select e.division_id::text as division, e.semester_id::text as semester,
                           sem.course_id::text as course, c.department_id::text as department
                    from public.student_enrollments e
                    join public.semesters sem on sem.id = e.semester_id
                    join public.courses c on c.id = sem.course_id
                    where e.student_id = any(%s::uuid[]) and e.status = 'active'
                    """,
                    (students,),
                )
                for row in cur.fetchall():
                    ids.update(v for v in row.values() if v)
        return {"ids": sorted(ids), "audiences": audiences, "students": students}
    if user.role is Role.TEACHER:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select t.department_id::text as department, d.id::text as division,
                       sem.id::text as semester, sem.course_id::text as course
                from public.teachers t
                left join public.teacher_assignments ta on ta.teacher_id = t.id and ta.is_active
                left join public.divisions d on d.id = ta.division_id
                left join public.semesters sem on sem.id = d.semester_id
                where t.profile_id = %s
                """,
                (user.profile_id,),
            )
            ids = {v for row in cur.fetchall() for v in row.values() if v}
        return {"ids": sorted(ids), "audiences": ["all", "teachers", "staff"], "students": []}
    return {"ids": [], "audiences": list(AUDIENCES), "students": []}
