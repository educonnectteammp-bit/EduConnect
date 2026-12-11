"""Teacher dashboard: live figures for the signed-in teacher's own classes only.

* assigned subjects and divisions (active teacher_assignments)
* total assigned students (distinct students with an active enrollment in them)
* today's classes and whether attendance has been taken for each. EduConnect has no
  timetable (register A-53), so "today's classes" are the teacher's subject
  assignments, with the lectures recorded today for each (marked / cancelled) and
  those not recorded yet
* students short of the threshold (attendance_reports.shortages: overall for their
  class-teacher divisions, per subject for subjects they teach)
* recent academic updates in their classes (attendance saved or corrected, shortage
  alerts raised)
* published announcements addressed to teachers or staff (institution-wide, their
  department or one of their divisions)
"""

from __future__ import annotations

from typing import Any

from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import attendance_reports
from services.admin_common import db, serialise
from services.attendance_service import local_clock
from utils.errors import NotFoundError


def dashboard(user: CurrentUser) -> dict[str, Any]:
    if not user.institution_id or not user.teacher_id:
        raise NotFoundError("Teacher record not found.")
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        today, _ = local_clock(conn, user.institution_id)
        cur.execute(
            """
            select ta.id::text as id, ta.assignment_type,
                   d.id::text as division_id, d.name as division_name, d.code as division_code,
                   sem.id::text as semester_id, sem.number as semester_number,
                   c.code as course_code, c.name as course_name, ay.label as academic_year,
                   sub.id::text as subject_id, sub.code as subject_code, sub.name as subject_name,
                   (select count(*) from public.student_enrollments e
                     join public.students s on s.id = e.student_id
                     where e.division_id = d.id and e.status = 'active'
                       and s.status = 'active' and s.deleted_at is null) as student_count
            from public.teacher_assignments ta
            join public.teachers t on t.id = ta.teacher_id
            join public.divisions d on d.id = ta.division_id
            join public.semesters sem on sem.id = d.semester_id
            join public.courses c on c.id = sem.course_id
            join public.academic_years ay on ay.id = sem.academic_year_id
            left join public.subjects sub on sub.id = ta.subject_id
            where t.profile_id = %s and ta.is_active and t.deleted_at is null
              and t.status = 'active'
            order by c.code, sem.number, d.name, ta.assignment_type desc, sub.code
            """,
            (user.profile_id,),
        )
        assignments = cur.fetchall()
        division_ids = sorted({a["division_id"] for a in assignments})

        cur.execute(
            """
            select count(distinct e.student_id) as total
            from public.student_enrollments e
            join public.students s on s.id = e.student_id
            where e.division_id = any(%s::uuid[]) and e.status = 'active'
              and s.status = 'active' and s.deleted_at is null
            """,
            (division_ids,),
        )
        total_students = int((cur.fetchone() or {}).get("total") or 0)

        cur.execute(
            """
            select ses.id::text as id, ses.division_id::text as division_id,
                   ses.subject_id::text as subject_id, ses.period_no, ses.status,
                   count(ar.id) filter (where ar.status = 'present') as present,
                   count(ar.id) as marked
            from public.attendance_sessions ses
            left join public.attendance_records ar on ar.session_id = ses.id
            where ses.division_id = any(%s::uuid[]) and ses.session_date = %s
            group by ses.id
            order by ses.period_no
            """,
            (division_ids, today),
        )
        todays_sessions = cur.fetchall()

        teaching = [a for a in assignments if a["subject_id"]]
        classes = []
        for a in teaching:
            sessions = [
                s
                for s in todays_sessions
                if s["division_id"] == a["division_id"] and s["subject_id"] == a["subject_id"]
            ]
            held = [s for s in sessions if s["status"] != "cancelled"]
            classes.append(
                {
                    **a,
                    "sessions": sessions,
                    "status": ("marked" if held else "cancelled" if sessions else "not_marked"),
                }
            )

        cur.execute(
            """
            select ses.id::text as id, ses.session_date, ses.period_no, ses.status,
                   ses.edit_count, coalesce(ses.last_edited_at, ses.submitted_at) as at,
                   case when ses.status = 'cancelled' then 'cancelled'
                        when ses.edit_count > 0 then 'corrected' else 'marked' end as kind,
                   d.code as division_code, sub.code as subject_code, sub.name as subject_name,
                   coalesce(pe.full_name, pc.full_name) as by_name
            from public.attendance_sessions ses
            join public.divisions d on d.id = ses.division_id
            join public.subjects sub on sub.id = ses.subject_id
            left join public.profiles pc on pc.id = ses.created_by
            left join public.profiles pe on pe.id = ses.last_edited_by
            where ses.division_id = any(%(divisions)s::uuid[])
              and exists (
                select 1 from public.teacher_assignments ta
                join public.teachers t on t.id = ta.teacher_id
                where ta.division_id = ses.division_id and ta.is_active
                  and t.profile_id = %(me)s
                  and (ta.assignment_type = 'class_teacher' or ta.subject_id = ses.subject_id))
            order by coalesce(ses.last_edited_at, ses.submitted_at) desc nulls last
            limit 8
            """,
            {"divisions": division_ids, "me": user.profile_id},
        )
        updates = cur.fetchall()

        cur.execute(
            """
            select a.id::text as id, a.title, a.body, a.category, a.priority, a.published_at
            from public.announcements a
            where a.institution_id = %(inst)s and a.status = 'published' and a.deleted_at is null
              and (a.expires_at is null or a.expires_at > now())
              and exists (
                select 1 from public.announcement_targets at
                where at.announcement_id = a.id
                  and at.audience in ('all', 'teachers', 'staff')
                  and (at.target_type = 'institution'
                       or (at.target_type = 'division'
                           and at.target_id = any(%(divisions)s::uuid[]))
                       or (at.target_type = 'department' and at.target_id = (
                             select department_id from public.teachers where id = %(teacher)s))))
            order by case a.priority when 'urgent' then 0 when 'important' then 1 else 2 end,
                     a.published_at desc
            limit 5
            """,
            {"inst": user.institution_id, "divisions": division_ids, "teacher": user.teacher_id},
        )
        announcements = cur.fetchall()

    short = attendance_reports.shortages(user, limit=10)
    marked = sum(1 for c in classes if c["status"] != "not_marked")
    subjects = {(a["subject_id"]) for a in teaching}
    return serialise(
        {
            "today": today.isoformat(),
            "assignments": assignments,
            "counts": {
                "subjects": len(subjects),
                "divisions": len(division_ids),
                "students": total_students,
                "classes_today": len(classes),
                "classes_marked": marked,
                "short_students": short["student_count"],
                "shortages": short["total"],
            },
            "todays_classes": classes,
            "shortages": short["students"],
            "policy": short["policy"],
            "recent_updates": updates,
            "announcements": announcements,
        }
    )
