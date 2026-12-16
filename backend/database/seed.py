"""Development seed data.

    python -m database.seed            (needs SEED_USER_PASSWORD; see below)

Creates a small, fictional dataset for local development and demos: two
institutions (so cross-institution isolation can be tried), one department,
course, academic year, semesters, divisions, subjects, teachers with subject and
class-teacher assignments, students with enrollments, and guardians (one parent
with two children, one child with two guardians).

Safety:
* Refuses to run when APP_ENV=production. There are no production accounts here.
* Login accounts are created through the identity provider (Supabase Auth admin
  API). Their password comes from the SEED_USER_PASSWORD environment variable; it is
  never stored in the repository. Emails use SEED_EMAIL_DOMAIN (default
  educonnect.test, a reserved domain that cannot receive mail).
* Idempotent: running it again updates the same rows instead of duplicating them.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg

from config import ConfigError, Settings, load_settings
from database.connection import connection_kwargs
from services import attendance_alerts
from services.auth.provider import AuthProvider, UserAlreadyExistsError

DEFAULT_DOMAIN = "educonnect.test"

# Fifty fictional students for staging demos (``--extra-students``): student name,
# gender, guardian name, relationship. Invented names; any match with a real person
# is coincidental. They have no login; guardians get educonnect.test addresses.
EXTRA_STUDENTS: tuple[tuple[str, str, str, str], ...] = (
    ("Aarav Patil", "male", "Sanjay Patil", "father"),
    ("Ananya Kulkarni", "female", "Meena Kulkarni", "mother"),
    ("Vihaan Deshmukh", "male", "Rajesh Deshmukh", "father"),
    ("Isha Joshi", "female", "Prakash Joshi", "father"),
    ("Arjun Pawar", "male", "Sunita Pawar", "mother"),
    ("Sakshi Jadhav", "female", "Ramesh Jadhav", "father"),
    ("Aditya Shinde", "male", "Vijay Shinde", "father"),
    ("Pooja Chavan", "female", "Lata Chavan", "mother"),
    ("Rohan More", "male", "Ashok More", "father"),
    ("Sneha Gaikwad", "female", "Dilip Gaikwad", "father"),
    ("Omkar Kale", "male", "Shobha Kale", "mother"),
    ("Tanvi Mane", "female", "Santosh Mane", "father"),
    ("Siddharth Bhosale", "male", "Anil Bhosale", "father"),
    ("Pranali Salunkhe", "female", "Vandana Salunkhe", "mother"),
    ("Yash Kadam", "male", "Mahesh Kadam", "father"),
    ("Rutuja Nikam", "female", "Sharad Nikam", "father"),
    ("Kunal Thorat", "male", "Manisha Thorat", "mother"),
    ("Shravani Sawant", "female", "Uday Sawant", "father"),
    ("Pratik Lokhande", "male", "Balasaheb Lokhande", "father"),
    ("Aishwarya Mohite", "female", "Kavita Mohite", "mother"),
    ("Harsh Sharma", "male", "Rakesh Sharma", "father"),
    ("Priya Verma", "female", "Neelam Verma", "mother"),
    ("Rahul Gupta", "male", "Sunil Gupta", "father"),
    ("Neha Singh", "female", "Ajay Singh", "father"),
    ("Karan Mehta", "male", "Hemal Mehta", "mother"),
    ("Riya Shah", "female", "Jignesh Shah", "father"),
    ("Aniket Naik", "male", "Gopal Naik", "father"),
    ("Divya Nair", "female", "Lakshmi Nair", "mother"),
    ("Varun Iyer", "male", "Srinivasan Iyer", "father"),
    ("Kavya Reddy", "female", "Venkat Reddy", "father"),
    ("Abhishek Rao", "male", "Padma Rao", "mother"),
    ("Shruti Hegde", "female", "Ganesh Hegde", "father"),
    ("Nikhil Kamble", "male", "Suresh Kamble", "father"),
    ("Mrunal Waghmare", "female", "Sangita Waghmare", "mother"),
    ("Saurabh Mali", "male", "Dattatray Mali", "father"),
    ("Komal Khot", "female", "Prabhakar Khot", "father"),
    ("Akash Chougule", "male", "Rekha Chougule", "mother"),
    ("Vaishnavi Magdum", "female", "Shivaji Magdum", "father"),
    ("Tejas Ingale", "male", "Nandkumar Ingale", "father"),
    ("Gauri Patankar", "female", "Smita Patankar", "mother"),
    ("Mohammed Shaikh", "male", "Rafiq Shaikh", "father"),
    ("Ayesha Mulla", "female", "Shabana Mulla", "mother"),
    ("Harpreet Kaur", "female", "Gurdeep Singh", "father"),
    ("Joel D'Souza", "male", "Maria D'Souza", "mother"),
    ("Arnav Banerjee", "male", "Subhash Banerjee", "father"),
    ("Ishita Das", "female", "Rina Das", "mother"),
    ("Manav Bhatt", "male", "Kiran Bhatt", "father"),
    ("Simran Malhotra", "female", "Vikram Malhotra", "father"),
    ("Chaitanya Sutar", "male", "Jyoti Sutar", "mother"),
    ("Nandini Pujari", "female", "Mohan Pujari", "father"),
)


class SeedError(RuntimeError):
    pass


@dataclass
class SeedResult:
    ids: dict[str, str] = field(default_factory=dict)
    accounts: list[tuple[str, str, str]] = field(default_factory=list)  # handle, email, role

    def __getitem__(self, handle: str) -> str:
        return self.ids[handle]


def _id(conn: psycopg.Connection, query: str, params: dict[str, Any]) -> str:
    row = conn.execute(query, params).fetchone()
    if row is None:  # pragma: no cover - every statement below returns a row
        raise SeedError(f"no id returned for {params}")
    return str(row[0])


def _validate_password(password: str | None) -> str:
    if not password:
        raise SeedError("Set SEED_USER_PASSWORD to the password the seeded accounts should use.")
    if len(password) < 10 or not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise SeedError("SEED_USER_PASSWORD must be 10+ characters with a letter and a number.")
    return password


class _Seeder:
    def __init__(
        self, conn: psycopg.Connection, provider: AuthProvider | None, password: str, domain: str
    ) -> None:
        self.conn = conn
        self.provider = provider
        self.password = password
        self.domain = domain
        self.result = SeedResult()

    # ---------------------------------------------------------------- accounts
    def account(self, handle: str, full_name: str, role: str, institution: str | None) -> str:
        email = f"{handle}@{self.domain}"
        if self.provider is None:
            raise SeedError("An identity provider is required to create login accounts.")
        user_id = self.provider.admin_find_user_id(email)
        if user_id is None:
            try:
                user_id = self.provider.admin_create_user(email, self.password)
            except UserAlreadyExistsError:
                user_id = self.provider.admin_find_user_id(email)
        if user_id is None:  # pragma: no cover - provider inconsistency
            raise SeedError(f"could not create or find auth user {email}")

        profile_id = _id(
            self.conn,
            """
            insert into public.profiles (id, institution_id, role, email, full_name, status)
            values (%(id)s, %(institution)s, %(role)s, %(email)s, %(name)s, 'active')
            on conflict ((lower(email))) do update set full_name = excluded.full_name
            returning id
            """,
            {
                "id": user_id,
                "institution": institution,
                "role": role,
                "email": email,
                "name": full_name,
            },
        )
        if profile_id != user_id:
            raise SeedError(
                f"profile for {email} points at auth user {profile_id}, but the identity "
                f"provider has {user_id}. Remove the stale profile or auth user first."
            )
        self.result.ids[handle] = profile_id
        self.result.accounts.append((handle, email, role))
        return profile_id

    # --------------------------------------------------------------- structure
    def institution(self, key: str, name: str, code: str, city: str) -> str:
        self.result.ids[key] = _id(
            self.conn,
            """
            insert into public.institutions (name, code, city, state)
            values (%(name)s, %(code)s, %(city)s, 'Maharashtra')
            on conflict (code) do update set name = excluded.name, city = excluded.city
            returning id
            """,
            {"name": name, "code": code, "city": city},
        )
        return self.result.ids[key]

    def academics(self, prefix: str, institution: str) -> None:
        ids = self.result.ids
        p = {"inst": institution}
        ids[f"{prefix}.dept"] = _id(
            self.conn,
            """
            insert into public.departments (institution_id, name, code)
            values (%(inst)s, 'Computer Engineering', 'CO')
            on conflict (institution_id, code) where deleted_at is null
            do update set name = excluded.name returning id
            """,
            p,
        )
        ids[f"{prefix}.course"] = _id(
            self.conn,
            """
            insert into public.courses
                (institution_id, department_id, name, code, level, duration_semesters)
            values (%(inst)s, %(dept)s, 'Diploma in Computer Engineering', 'CO-DIP', 'diploma', 6)
            on conflict (institution_id, code) where deleted_at is null
            do update set name = excluded.name returning id
            """,
            {**p, "dept": ids[f"{prefix}.dept"]},
        )
        ids[f"{prefix}.year"] = _id(
            self.conn,
            """
            insert into public.academic_years
                (institution_id, label, starts_on, ends_on, is_current)
            values (%(inst)s, '2026-27', '2026-06-15', '2027-05-31', true)
            on conflict (institution_id, label) do update set starts_on = excluded.starts_on
            returning id
            """,
            p,
        )
        for number in (3, 5):
            ids[f"{prefix}.sem{number}"] = _id(
                self.conn,
                """
                insert into public.semesters
                    (institution_id, academic_year_id, course_id, number, name, is_current)
                values (%(inst)s, %(year)s, %(course)s, %(number)s, %(name)s, true)
                on conflict (academic_year_id, course_id, number)
                do update set name = excluded.name returning id
                """,
                {
                    **p,
                    "year": ids[f"{prefix}.year"],
                    "course": ids[f"{prefix}.course"],
                    "number": number,
                    "name": f"Semester {number}",
                },
            )
        for key, sem, name in (("co3a", 3, "A"), ("co3b", 3, "B"), ("co5a", 5, "A")):
            ids[f"{prefix}.{key}"] = _id(
                self.conn,
                """
                insert into public.divisions (institution_id, semester_id, name, code, capacity)
                values (%(inst)s, %(sem)s, %(name)s, %(code)s, 60)
                on conflict (semester_id, name) where deleted_at is null
                do update set code = excluded.code returning id
                """,
                {
                    **p,
                    "sem": ids[f"{prefix}.sem{sem}"],
                    "name": name,
                    "code": f"{prefix.upper()}-CO{sem}{name}",
                },
            )
        for key, sem, code, name, kind in (
            ("dsu", 3, "DSU", "Data Structures Using C", "theory"),
            ("dbm", 3, "DBM", "Database Management", "theory"),
            ("dbm_lab", 3, "DBM-LAB", "Database Management Lab", "practical"),
            ("ajp", 5, "AJP", "Advanced Java Programming", "theory"),
        ):
            ids[f"{prefix}.{key}"] = _id(
                self.conn,
                """
                insert into public.subjects
                    (institution_id, course_id, semester_number, code, name, subject_type, credits)
                values (%(inst)s, %(course)s, %(sem)s, %(code)s, %(name)s, %(kind)s, 4)
                on conflict (institution_id, course_id, code) where deleted_at is null
                do update set name = excluded.name returning id
                """,
                {
                    **p,
                    "course": ids[f"{prefix}.course"],
                    "sem": sem,
                    "code": code,
                    "name": name,
                    "kind": kind,
                },
            )

    # ------------------------------------------------------------------ people
    def admin(self, handle: str, name: str, role: str, institution: str | None, title: str) -> None:
        profile = self.account(handle, name, role, institution)
        self.conn.execute(
            """
            insert into public.admin_users (profile_id, institution_id, designation)
            values (%s, %s, %s)
            on conflict (profile_id) do update set designation = excluded.designation
            """,
            (profile, institution, title),
        )

    def teacher(self, handle: str, name: str, institution: str, dept: str, employee_no: str) -> str:
        profile = self.account(handle, name, "TEACHER", institution)
        self.result.ids[f"{handle}.teacher"] = _id(
            self.conn,
            """
            insert into public.teachers
                (institution_id, profile_id, department_id, employee_no, designation)
            values (%s, %s, %s, %s, 'Lecturer')
            on conflict (institution_id, employee_no)
            do update set designation = excluded.designation
            returning id
            """,
            (institution, profile, dept, employee_no),
        )
        return self.result.ids[f"{handle}.teacher"]

    def assign(self, teacher: str, division: str, subject: str | None, institution: str) -> None:
        if subject is None:
            self.conn.execute(
                """
                insert into public.teacher_assignments
                    (institution_id, teacher_id, division_id, assignment_type)
                values (%s, %s, %s, 'class_teacher')
                on conflict (division_id) where is_active and assignment_type = 'class_teacher'
                do update set teacher_id = excluded.teacher_id
                """,
                (institution, teacher, division),
            )
        else:
            self.conn.execute(
                """
                insert into public.teacher_assignments
                    (institution_id, teacher_id, division_id, subject_id, assignment_type)
                values (%s, %s, %s, %s, 'subject')
                on conflict (teacher_id, division_id, subject_id)
                    where is_active and assignment_type = 'subject'
                do nothing
                """,
                (institution, teacher, division, subject),
            )

    def student(
        self,
        handle: str,
        name: str,
        institution: str,
        course: str,
        enrollment_no: str,
        *,
        login: bool,
    ) -> str:
        profile = self.account(handle, name, "STUDENT", institution) if login else None
        student_id = _id(
            self.conn,
            """
            insert into public.students
                (institution_id, profile_id, course_id, enrollment_no, full_name, admission_year)
            values (%s, %s, %s, %s, %s, 2025)
            on conflict (institution_id, enrollment_no)
            do update set full_name = excluded.full_name, profile_id = excluded.profile_id
            returning id
            """,
            (institution, profile, course, enrollment_no, name),
        )
        self.result.ids[f"{handle}.student"] = student_id
        return student_id

    def enroll(
        self, student: str, semester: str, division: str, roll_no: int, institution: str
    ) -> None:
        self.conn.execute(
            """
            insert into public.student_enrollments
                (institution_id, student_id, semester_id, division_id, roll_no)
            values (%s, %s, %s, %s, %s)
            on conflict (student_id, semester_id)
            do update set division_id = excluded.division_id, roll_no = excluded.roll_no
            """,
            (institution, student, semester, division, roll_no),
        )

    def parent(self, handle: str, name: str, institution: str, phone: str, *, login: bool) -> str:
        profile = self.account(handle, name, "PARENT", institution) if login else None
        parent_id = _id(
            self.conn,
            """
            insert into public.parents
                (institution_id, profile_id, full_name, email, phone, whatsapp_phone)
            values (%s, %s, %s, %s, %s, %s)
            on conflict (institution_id, lower(email))
                where email is not null and deleted_at is null
            do update set full_name = excluded.full_name, profile_id = excluded.profile_id
            returning id
            """,
            (institution, profile, name, f"{handle}@{self.domain}", phone, phone),
        )
        self.result.ids[f"{handle}.parent"] = parent_id
        return parent_id

    def link(
        self, student: str, parent: str, relationship: str, institution: str, *, primary: bool
    ) -> None:
        self.conn.execute(
            """
            insert into public.student_parents
                (institution_id, student_id, parent_id, relationship, is_primary)
            values (%s, %s, %s, %s, %s)
            on conflict (student_id, parent_id)
            do update set relationship = excluded.relationship, is_primary = excluded.is_primary
            """,
            (institution, student, parent, relationship, primary),
        )


def seed(
    conn: psycopg.Connection,
    provider: AuthProvider | None,
    password: str,
    domain: str = DEFAULT_DOMAIN,
) -> SeedResult:
    """Create or update the development dataset inside the caller's transaction."""
    password = _validate_password(password)
    s = _Seeder(conn, provider, password, domain)
    ids = s.result.ids

    a = s.institution("inst_a", "EduConnect Demo Polytechnic", "DEMO-POLY", "Ichalkaranji")
    b = s.institution("inst_b", "Second Demo Institute", "DEMO-B", "Kolhapur")
    s.academics("a", a)
    s.academics("b", b)

    s.admin("superadmin", "Platform Super Admin", "SUPER_ADMIN", None, "Platform administrator")
    s.admin("admin.a", "Demo College Admin", "COLLEGE_ADMIN", a, "Office superintendent")
    s.admin("admin.b", "Second Institute Admin", "COLLEGE_ADMIN", b, "Office superintendent")

    # Teachers: t1 teaches DSU in CO3-A and is its class teacher; t2 teaches DBM in
    # CO3-B; t3 has no assignment (sees no students); tb belongs to institution B.
    t1 = s.teacher("teacher1", "Demo Teacher One", a, ids["a.dept"], "EMP-001")
    t2 = s.teacher("teacher2", "Demo Teacher Two", a, ids["a.dept"], "EMP-002")
    s.teacher("teacher3", "Demo Teacher Three", a, ids["a.dept"], "EMP-003")
    tb = s.teacher("teacher.b", "Second Institute Teacher", b, ids["b.dept"], "EMP-001")
    s.assign(t1, ids["a.co3a"], ids["a.dsu"], a)
    s.assign(t1, ids["a.co3a"], None, a)
    s.assign(t2, ids["a.co3b"], ids["a.dbm"], a)
    s.assign(tb, ids["b.co3a"], ids["b.dsu"], b)

    # Students: s1, s2 in CO3-A; s3 in CO3-B; sb in institution B.
    s1 = s.student("student1", "Demo Student One", a, ids["a.course"], "2501001", login=True)
    s2 = s.student("student2", "Demo Student Two", a, ids["a.course"], "2501002", login=False)
    s3 = s.student("student3", "Demo Student Three", a, ids["a.course"], "2501003", login=True)
    sb = s.student(
        "student.b", "Second Institute Student", b, ids["b.course"], "2501001", login=True
    )
    s.enroll(s1, ids["a.sem3"], ids["a.co3a"], 1, a)
    s.enroll(s2, ids["a.sem3"], ids["a.co3a"], 2, a)
    s.enroll(s3, ids["a.sem3"], ids["a.co3b"], 1, a)
    s.enroll(sb, ids["b.sem3"], ids["b.co3a"], 1, b)

    # Guardians: parent1 has two children (s1, s3); s1 also has parent2; parent3 has
    # no login yet; parent.b belongs to institution B.
    p1 = s.parent("parent1", "Demo Parent One", a, "+919800000001", login=True)
    p2 = s.parent("parent2", "Demo Parent Two", a, "+919800000002", login=True)
    p3 = s.parent("parent3", "Demo Parent Three", a, "+919800000003", login=False)
    pb = s.parent("parent.b", "Second Institute Parent", b, "+919800000009", login=True)
    s.link(s1, p1, "father", a, primary=True)
    s.link(s1, p2, "mother", a, primary=False)
    s.link(s3, p1, "father", a, primary=True)
    s.link(s2, p3, "guardian", a, primary=True)
    s.link(sb, pb, "mother", b, primary=True)
    # Parent link codes are made by the API on the student's first visit: they are
    # stored as an HMAC and an encrypted copy under the server key (migration 0031).
    return s.result


def seed_activity(conn: psycopg.Connection, result: SeedResult) -> None:
    """Development activity for institution A, dated relative to today so the admin
    dashboard has something real to count: attendance for the last two weeks, a fee
    structure with pending fees, an upcoming unit test, a published form (one submission
    waiting for review), a published notice and event, and a few notifications (one with
    a failed WhatsApp delivery). Idempotent."""
    ids = result.ids
    a = ids["inst_a"]
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    t1_profile = ids["teacher1"]
    admin_profile = ids["admin.a"]

    # Attendance: DSU in CO3-A, one period on each of the last 10 weekdays.
    # student1 attends every class; student2 misses most (below the 75% threshold).
    days = conn.execute(
        """
        select d::date from generate_series(%s::date - 13, %s::date, interval '1 day') d
        where extract(isodow from d) < 6 order by d
        """,
        (today, today),
    ).fetchall()
    for index, (day,) in enumerate(days):
        session_id = _id(
            conn,
            """
            insert into public.attendance_sessions
                (institution_id, division_id, subject_id, teacher_id, session_date, period_no,
                 status, submitted_at, created_by)
            values (%(i)s, %(div)s, %(sub)s, %(teacher)s, %(day)s, 1, 'submitted',
                    %(saved_at)s, %(by)s)
            on conflict (division_id, subject_id, session_date, period_no)
            do update set status = excluded.status
            returning id
            """,
            {
                "i": a,
                "div": ids["a.co3a"],
                "sub": ids["a.dsu"],
                "teacher": ids["teacher1.teacher"],
                "day": day,
                "saved_at": datetime.combine(day, time(10, 0), tzinfo=ZoneInfo("Asia/Kolkata")),
                "by": t1_profile,
            },
        )
        # student1 attends every class (one approved leave); student2 misses most.
        for student, status in (
            (ids["student1.student"], "approved_leave" if index == 2 else "present"),
            (ids["student2.student"], "present" if index % 3 == 0 else "absent"),
        ):
            conn.execute(
                """
                insert into public.attendance_records
                    (institution_id, session_id, student_id, status, marked_by)
                values (%s, %s, %s, %s, %s)
                on conflict (session_id, student_id) do update set status = excluded.status
                """,
                (a, session_id, student, status, t1_profile),
            )

    # Shortage status from those records (attendance_alerts): student2 is short, so
    # their guardian gets a low-attendance notification. Re-running finds nothing new.
    attendance_alerts.evaluate(
        conn,
        institution_id=a,
        semester_id=ids["a.sem3"],
        student_ids=[ids["student1.student"], ids["student2.student"]],
        subject_ids=None,
        source_session_id=None,
        actor_profile_id=None,
        today=today,
    )

    # Fees: semester 3 tuition due in 5 days.
    fee_structure = conn.execute(
        "select id from public.fee_structures where institution_id = %s and name = %s",
        (a, "Semester 3 tuition fee"),
    ).fetchone()
    if fee_structure is None:
        fee_structure = conn.execute(
            """
            insert into public.fee_structures
                (institution_id, academic_year_id, course_id, semester_number, name, category,
                 amount, due_date)
            values (%s, %s, %s, 3, 'Semester 3 tuition fee', 'tuition', 15000, %s::date + 5)
            returning id
            """,
            (a, ids["a.year"], ids["a.course"], today),
        ).fetchone()
    assert fee_structure is not None
    for student in ("student1", "student2", "student3"):
        conn.execute(
            """
            insert into public.student_fees
                (institution_id, student_id, fee_structure_id, academic_year_id, semester_number,
                 name, category, amount_due, due_date, assigned_by)
            values (%s, %s, %s, %s, 3, 'Semester 3 tuition fee', 'tuition', 15000,
                    %s::date + 5, %s)
            on conflict (student_id, fee_structure_id) do nothing
            """,
            (a, ids[f"{student}.student"], fee_structure[0], ids["a.year"], today, admin_profile),
        )
    for student, amount, receipt in (
        ("student1", 5000, "DEV-R-0001"),
        ("student3", 15000, "DEV-R-0002"),
    ):
        fee = conn.execute(
            "select id from public.student_fees where student_id = %s and fee_structure_id = %s",
            (ids[f"{student}.student"], fee_structure[0]),
        ).fetchone()
        assert fee is not None
        conn.execute(
            """
            insert into public.fee_payments
                (institution_id, student_fee_id, amount, method, receipt_no, recorded_by)
            values (%s, %s, %s, 'upi', %s, %s)
            on conflict (institution_id, receipt_no) do nothing
            """,
            (a, fee[0], amount, receipt, admin_profile),
        )

    # Examination: unit test in 10 days with DSU.
    exam = conn.execute(
        "select id from public.examinations where semester_id = %s and name = %s",
        (ids["a.sem3"], "Unit Test 1"),
    ).fetchone()
    if exam is None:
        exam = conn.execute(
            """
            insert into public.examinations
                (institution_id, semester_id, name, examination_type_id, grading_scheme_id,
                 starts_on, ends_on, status, created_by)
            select %s, %s, 'Unit Test 1', t.id, g.id, %s::date + 10, %s::date + 12,
                   'scheduled', %s
            from public.examination_types t
            join public.grading_schemes g
              on g.institution_id = t.institution_id and g.is_default and g.deleted_at is null
            where t.institution_id = %s and t.code = 'unit_test'
            returning id
            """,
            (a, ids["a.sem3"], today, today, admin_profile, a),
        ).fetchone()
    assert exam is not None
    conn.execute(
        """
        insert into public.examination_subjects
            (institution_id, examination_id, subject_id, exam_date, max_marks, passing_marks,
             internal_max_marks, internal_passing_marks)
        values (%s, %s, %s, %s::date + 10, 20, 8, 20, 8)
        on conflict (examination_id, subject_id) do nothing
        """,
        (a, exam[0], ids["a.dsu"], today),
    )

    # Form: scholarship documents, published, due in 7 days.
    form = conn.execute(
        "select id from public.forms where institution_id = %s and title = %s",
        (a, "Scholarship documents"),
    ).fetchone()
    if form is None:
        form = conn.execute(
            """
            insert into public.forms
                (institution_id, title, description, form_type, due_at, status, published_at,
                 created_by)
            values (%s, 'Scholarship documents', 'Upload the income certificate.',
                    'document_upload', now() + interval '7 days', 'published', now(), %s)
            returning id
            """,
            (a, admin_profile),
        ).fetchone()
    assert form is not None
    for student, status in (
        ("student1", "pending"),
        ("student2", "submitted"),
        ("student3", "pending"),
    ):
        conn.execute(
            """
            insert into public.student_form_assignments
                (institution_id, form_id, student_id, status, submitted_at)
            values (%s, %s, %s, %s, case when %s = 'submitted' then now() end)
            on conflict (form_id, student_id) do nothing
            """,
            (a, form[0], ids[f"{student}.student"], status, status),
        )
    # The form is for Semester 3, so students enrolled later are added by the reminder job.
    conn.execute(
        "insert into public.form_targets (institution_id, form_id, target_type, target_id) "
        "values (%s, %s, 'semester', %s) on conflict do nothing",
        (a, form[0], ids["a.sem3"]),
    )
    # student2 has no login and parent3 none either: the office entered their paper form,
    # so the "waiting for review" row has a real submission version and history.
    assignment = conn.execute(
        "select id from public.student_form_assignments where form_id = %s and student_id = %s",
        (form[0], ids["student2.student"]),
    ).fetchone()
    assert assignment is not None
    submission = conn.execute(
        """
        insert into public.form_submissions
            (institution_id, assignment_id, version, response, submitted_by, submitted_by_role)
        values (%s, %s, 1, '{}'::jsonb, %s, 'COLLEGE_ADMIN')
        on conflict (assignment_id, version) do nothing
        returning id
        """,
        (a, assignment[0], admin_profile),
    ).fetchone()
    if submission is not None:  # first run only
        conn.execute(
            "update public.student_form_assignments set submission_count = 1, submitted_by = %s "
            "where id = %s",
            (admin_profile, assignment[0]),
        )
        conn.execute(
            """
            insert into public.form_submission_events
                (institution_id, assignment_id, submission_id, action, actor_id, actor_role)
            values (%s, %s, null, 'assigned', null, null),
                   (%s, %s, %s, 'submitted', %s, 'COLLEGE_ADMIN')
            """,
            (a, assignment[0], a, assignment[0], submission[0], admin_profile),
        )

    # Announcements: a college notice and an upcoming event, already published. Seeded
    # rows send no messages; publishing from the app or the scheduler does (ADR-032).
    def announcement(title: str, body: str, kind: str, extra: dict[str, Any]) -> str:
        existing = conn.execute(
            "select id from public.announcements where institution_id = %s and title = %s",
            (a, title),
        ).fetchone()
        if existing:
            return str(existing[0])
        return _id(
            conn,
            """
            insert into public.announcements
                (institution_id, title, body, kind, category, priority, status, published_at,
                 published_by, event_starts_at, event_venue, created_by)
            values (%s, %s, %s, %s, %s, %s, 'published', now(), %s, %s, %s, %s)
            returning id
            """,
            (
                a,
                title,
                body,
                kind,
                extra["category"],
                extra["priority"],
                admin_profile,
                extra.get("starts"),
                extra.get("venue"),
                admin_profile,
            ),
        )

    notice = announcement(
        "Library timings during examinations",
        "The library stays open from 8 am to 8 pm on weekdays until the end of the term "
        "examinations.",
        "notice",
        {"category": "academic", "priority": "normal"},
    )
    event = announcement(
        "Annual sports day",
        "Sports day for Semester 3 on the college ground. Students report by 8:30 am in "
        "sports uniform; parents are welcome.",
        "event",
        {
            "category": "event",
            "priority": "important",
            "starts": datetime.now(ZoneInfo("Asia/Kolkata")).replace(
                hour=9, minute=0, second=0, microsecond=0
            )
            + timedelta(days=5),
            "venue": "College ground",
        },
    )
    for announcement_id, target_type, target_id in (
        (notice, "institution", None),
        (event, "semester", ids["a.sem3"]),
    ):
        for audience in ("students", "parents"):
            conn.execute(
                "insert into public.announcement_targets "
                "(institution_id, announcement_id, target_type, target_id, audience) "
                "values (%s, %s, %s, %s, %s) on conflict do nothing",
                (a, announcement_id, target_type, target_id, audience),
            )

    # Notifications (already delivered history, so the worker never sends them): a fee
    # reminder to parent1 (email delivered, WhatsApp failed), an absence alert to parent3
    # (no login, WhatsApp failed), and an in-app note for the college admin's bell.
    def notification(
        key: str, category: str, code: str, trigger: str, title: str, body: str, status: str
    ) -> str:
        return _id(
            conn,
            """
            insert into public.notifications
                (institution_id, category, template_code, trigger_code, title, body, status,
                 dedupe_key, created_by, planned_at)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, now())
            on conflict (dedupe_key) do update set status = excluded.status
            returning id
            """,
            (a, category, code, trigger, title, body, status, f"dev-seed:{key}", admin_profile),
        )

    def recipient(notification_id: str, *, profile: str | None, parent: str | None) -> str:
        existing = conn.execute(
            """
            select id from public.notification_recipients
            where notification_id = %s and profile_id is not distinct from %s
              and parent_id is not distinct from %s
            """,
            (notification_id, profile, parent),
        ).fetchone()
        if existing:
            return str(existing[0])
        return _id(
            conn,
            """
            insert into public.notification_recipients
                (institution_id, notification_id, profile_id, parent_id)
            values (%s, %s, %s, %s) returning id
            """,
            (a, notification_id, profile, parent),
        )

    def delivery(
        notification_id: str,
        recipient_id: str,
        *,
        parent: str,
        name: str,
        trigger: str,
        channel: str,
        destination: str,
        delivered: bool,
    ) -> None:
        message_id = f"dev-seed-{notification_id}-{channel}"
        delivery_id = _id(
            conn,
            """
            insert into public.notification_deliveries
                (institution_id, notification_id, recipient_id, channel, trigger_code,
                 parent_id, recipient_kind, recipient_name, destination, subject, body,
                 status, failure_code, failure_reason, attempt_count, provider,
                 provider_message_id, provider_status, idempotency_key, accepted_at,
                 delivered_at, failed_at)
            values (%(i)s, %(n)s, %(r)s, %(ch)s, %(t)s, %(p)s, 'guardian', %(name)s, %(dest)s,
                    %(subject)s, 'Development seed message.', %(status)s, %(code)s,
                    %(reason)s, 1, 'mock', %(mid)s, %(pstatus)s, %(key)s,
                    case when %(ok)s then now() - interval '2 hours' end,
                    case when %(ok)s then now() - interval '2 hours' end,
                    case when not %(ok)s then now() - interval '2 hours' end)
            on conflict (notification_id, channel) do update set status = excluded.status
            returning id
            """,
            {
                "i": a,
                "n": notification_id,
                "r": recipient_id,
                "ch": channel,
                "t": trigger,
                "p": parent,
                "name": name,
                "dest": destination,
                "subject": "Development seed" if channel == "email" else None,
                "status": "delivered" if delivered else "failed",
                "code": None if delivered else "131026",
                "reason": None
                if delivered
                else "Development seed: message undeliverable (not a WhatsApp number)",
                "mid": message_id if delivered else None,
                "pstatus": "delivered" if delivered else "failed",
                "key": f"dev-seed:{notification_id}:{channel}",
                "ok": delivered,
            },
        )
        conn.execute(
            """
            insert into public.notification_attempts
                (institution_id, recipient_id, channel, destination, status, provider,
                 provider_message_id, error_code, error_message, sent_at, failed_at,
                 delivery_id, http_status, retryable)
            values (%s, %s, %s, %s, %s, 'mock', %s, %s, %s,
                    case when %s then now() - interval '2 hours' end,
                    case when not %s then now() - interval '2 hours' end, %s, %s, false)
            on conflict (recipient_id, channel, attempt_no) do nothing
            """,
            (
                a,
                recipient_id,
                channel,
                destination,
                "sent" if delivered else "failed",
                message_id if delivered else None,
                None if delivered else "131026",
                None if delivered else "Development seed: not a WhatsApp number",
                delivered,
                delivered,
                delivery_id,
                201 if channel == "email" else 400 if not delivered else 200,
            ),
        )

    fee_note = notification(
        "fee-reminder-parent1",
        "fee",
        "fee_upcoming",
        "fee_due_soon",
        "Fee due soon",
        "Semester 3 tuition fee is due in 5 days.",
        "partially_sent",
    )
    fee_recipient = recipient(fee_note, profile=ids["parent1"], parent=ids["parent1.parent"])
    for channel, destination, ok in (
        ("email", "parent1@educonnect.test", True),
        ("whatsapp", "+919800000001", False),
    ):
        delivery(
            fee_note,
            fee_recipient,
            parent=ids["parent1.parent"],
            name="Demo Parent One",
            trigger="fee_due_soon",
            channel=channel,
            destination=destination,
            delivered=ok,
        )

    absent_note = notification(
        "absence-student2",
        "attendance",
        "attendance_low",
        "attendance_shortage",
        "Absent today",
        "Demo Student Two was marked absent in Data Structures Using C.",
        "failed",
    )
    absent_recipient = recipient(absent_note, profile=None, parent=ids["parent3.parent"])
    delivery(
        absent_note,
        absent_recipient,
        parent=ids["parent3.parent"],
        name="Demo Parent Three",
        trigger="attendance_shortage",
        channel="whatsapp",
        destination="+919800000003",
        delivered=False,
    )

    admin_note = notification(
        "admin-low-attendance",
        "attendance",
        "attendance_low",
        "attendance_shortage",
        "Low attendance",
        "A student in CO3-A is below the attendance threshold.",
        "sent",
    )
    recipient(admin_note, profile=admin_profile, parent=None)


def seed_extra_students(
    conn: psycopg.Connection, result: SeedResult, count: int, domain: str = DEFAULT_DOMAIN
) -> int:
    """Add up to 50 students to Semester 3 of institution A, each with one guardian.

    Alternate students go to CO3-A (roll 3 upwards) and CO3-B (roll 2 upwards). When
    the activity data exists, CO3-A students also get marks in its DSU sessions (most
    attend well, two fall short) and everyone gets the Semester 3 tuition fee. No login
    accounts are created. Idempotent: enrollment numbers 2501101-2501150 are reused.
    """
    if not 0 <= count <= len(EXTRA_STUDENTS):
        raise SeedError(f"--extra-students must be between 0 and {len(EXTRA_STUDENTS)}.")
    ids = result.ids
    a, admin_profile = ids["inst_a"], ids["admin.a"]
    t1_profile, today = ids["teacher1"], datetime.now(ZoneInfo("Asia/Kolkata")).date()
    sessions = conn.execute(
        "select id from public.attendance_sessions where division_id = %s and subject_id = %s "
        "order by session_date, period_no",
        (ids["a.co3a"], ids["a.dsu"]),
    ).fetchall()
    fee_structure = conn.execute(
        "select id from public.fee_structures where institution_id = %s and name = %s",
        (a, "Semester 3 tuition fee"),
    ).fetchone()
    co3a_students: list[str] = []
    for index, (name, gender, guardian, relationship) in enumerate(EXTRA_STUDENTS[:count]):
        enrollment_no = str(2501101 + index)
        student_id = _id(
            conn,
            """
            insert into public.students (institution_id, course_id, enrollment_no, full_name,
                                         gender, admission_year)
            values (%(i)s, %(course)s, %(no)s, %(name)s, %(gender)s, 2025)
            on conflict (institution_id, enrollment_no)
            do update set full_name = excluded.full_name, gender = excluded.gender
            returning id
            """,
            {
                "i": a,
                "course": ids["a.course"],
                "no": enrollment_no,
                "name": name,
                "gender": gender,
            },
        )
        in_a = index % 2 == 0
        division, roll_no = (
            (ids["a.co3a"], 3 + index // 2) if in_a else (ids["a.co3b"], 2 + index // 2)
        )
        conn.execute(
            """
            insert into public.student_enrollments
                (institution_id, student_id, semester_id, division_id, roll_no)
            values (%s, %s, %s, %s, %s)
            on conflict (student_id, semester_id)
            do update set division_id = excluded.division_id, roll_no = excluded.roll_no
            """,
            (a, student_id, ids["a.sem3"], division, roll_no),
        )
        # Fictional numbers in the same block as the other seed guardians; no WhatsApp
        # number is stored, and the staging notification providers are mocks.
        parent_id = _id(
            conn,
            """
            insert into public.parents (institution_id, full_name, email, phone)
            values (%(i)s, %(name)s, %(email)s, %(phone)s)
            on conflict (institution_id, lower(email))
                where email is not null and deleted_at is null
            do update set full_name = excluded.full_name
            returning id
            """,
            {
                "i": a,
                "name": guardian,
                "email": f"guardian.{enrollment_no}@{domain}",
                "phone": f"+91980001{index:04d}",
            },
        )
        conn.execute(
            """
            insert into public.student_parents
                (institution_id, student_id, parent_id, relationship, is_primary)
            values (%s, %s, %s, %s, true)
            on conflict (student_id, parent_id) do update set relationship = excluded.relationship
            """,
            (a, student_id, parent_id, relationship),
        )
        if fee_structure is not None:
            conn.execute(
                """
                insert into public.student_fees
                    (institution_id, student_id, fee_structure_id, academic_year_id,
                     semester_number, name, category, amount_due, due_date, assigned_by)
                values (%s, %s, %s, %s, 3, 'Semester 3 tuition fee', 'tuition', 15000,
                        %s::date + 5, %s)
                on conflict (student_id, fee_structure_id) do nothing
                """,
                (a, student_id, fee_structure[0], ids["a.year"], today, admin_profile),
            )
        if in_a:
            co3a_students.append(student_id)
            short = index in (4, 10)  # two students fall below the 75% threshold
            for day, (session_id,) in enumerate(sessions):
                absent = day % 2 == 1 if short else (index * 7 + day) % 11 == 0
                conn.execute(
                    """
                    insert into public.attendance_records
                        (institution_id, session_id, student_id, status, marked_by)
                    values (%s, %s, %s, %s, %s)
                    on conflict (session_id, student_id) do nothing
                    """,
                    (a, session_id, student_id, "absent" if absent else "present", t1_profile),
                )
        ids[f"extra{index + 1}.student"] = student_id
    if sessions and co3a_students:
        attendance_alerts.evaluate(
            conn,
            institution_id=a,
            semester_id=ids["a.sem3"],
            student_ids=co3a_students,
            subject_ids=None,
            source_session_id=None,
            actor_profile_id=None,
            today=today,
        )
    return count


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Load EduConnect development seed data.")
    parser.add_argument("--domain", default=os.environ.get("SEED_EMAIL_DOMAIN", DEFAULT_DOMAIN))
    parser.add_argument(
        "--no-activity",
        action="store_true",
        help="Skip the sample attendance, fees, exam, form and notification records.",
    )
    parser.add_argument(
        "--extra-students",
        type=int,
        default=0,
        metavar="N",
        help=f"Also add N (0-{len(EXTRA_STUDENTS)}) fictional students without logins.",
    )
    args = parser.parse_args(argv)

    try:
        settings: Settings = load_settings()
    except ConfigError as exc:
        print(exc, file=sys.stderr)
        return 2
    if settings.is_production:
        print("Refusing to seed: APP_ENV=production.", file=sys.stderr)
        return 2
    if not settings.database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 2

    from app import build_auth

    provider, _ = build_auth(settings)
    if provider is None:
        print(
            "Supabase Auth is not configured (SUPABASE_URL, SUPABASE_ANON_KEY, "
            "SUPABASE_SERVICE_ROLE_KEY). Login accounts cannot be created.",
            file=sys.stderr,
        )
        return 2
    try:
        password = _validate_password(os.environ.get("SEED_USER_PASSWORD"))
        with psycopg.connect(settings.database_url, **connection_kwargs(settings)) as conn:
            result = seed(conn, provider, password, args.domain)
            if not args.no_activity:
                seed_activity(conn, result)
            extra = seed_extra_students(conn, result, args.extra_students, args.domain)
    except SeedError as exc:
        print(f"Seed failed: {exc}", file=sys.stderr)
        return 1

    print("Seeded development data. Login accounts (password = SEED_USER_PASSWORD):")
    for handle, email, role in result.accounts:
        print(f"  {role:<14} {email}  ({handle})")
    if extra:
        print(f"Added {extra} extra students (no logins) to Semester 3, CO3-A and CO3-B.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
