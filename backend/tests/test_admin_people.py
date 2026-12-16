"""Phase 3: teachers, assignments, students, guardians, parents, grants, audit and search."""

from __future__ import annotations

from typing import Any

import psycopg
import pytest

from services.auth.provider import AuthProviderError
from tests.support.api import ApiHarness

pytestmark = pytest.mark.database


def data(response: Any) -> Any:
    body = response.get_json()
    assert body["success"], body
    return body["data"]


def error(response: Any) -> dict[str, Any]:
    return response.get_json()["error"]


NEW_TEACHER = {
    "full_name": "Meera Joshi",
    "email": "meera.joshi@educonnect.test",
    "phone": "98220 11111",
    "employee_no": "EMP-100",
    "designation": "Lecturer",
    "joined_on": "2026-07-01",
}


# -------------------------------------------------------------------- teachers


def test_create_teacher_provisions_login_and_sends_invite(api: ApiHarness) -> None:
    payload = {**NEW_TEACHER, "department_id": api.id("a.dept")}
    response = api.post("/admin/teachers", "admin.a", payload)
    assert response.status_code == 201, response.get_json()
    teacher = data(response)
    assert teacher["account_status"] == "invited"
    assert teacher["phone"] == "+919822011111"
    assert teacher["invite_sent"] is True
    assert teacher["department_name"] == "Computer Engineering"
    # The identity provider has the user (no password) and a set-password email went out
    # to the staff app's reset page.
    user = api.provider.users[NEW_TEACHER["email"]]
    assert user.password is None
    assert api.provider.sent_resets[-1][0] == NEW_TEACHER["email"]
    assert api.provider.sent_resets[-1][1].endswith("/reset-password")
    listed = data(api.get("/admin/teachers?q=meera", "admin.a"))
    assert [t["employee_no"] for t in listed] == ["EMP-100"]


def test_invited_teacher_can_set_password_and_sign_in(api: ApiHarness) -> None:
    api.post("/admin/teachers", "admin.a", NEW_TEACHER)
    token_hash = api.provider.sent_resets[-1][2]
    reset = api.client.post(
        "/api/v1/auth/password/reset",
        json={"token_hash": token_hash, "new_password": "Brand-New-Pass-9"},
    )
    assert reset.status_code == 200, reset.get_json()
    login = api.client.post(
        "/api/v1/auth/login",
        json={"email": NEW_TEACHER["email"], "password": "Brand-New-Pass-9", "app": "staff"},
    )
    assert login.status_code == 200
    assert login.get_json()["data"]["user"]["role"] == "TEACHER"


def test_duplicate_teacher_email_and_employee_number(api: ApiHarness) -> None:
    dup_email = api.post(
        "/admin/teachers", "admin.a", {**NEW_TEACHER, "email": "teacher1@educonnect.test"}
    )
    assert dup_email.status_code == 409
    assert "email" in error(dup_email)["details"]
    dup_emp = api.post("/admin/teachers", "admin.a", {**NEW_TEACHER, "employee_no": "emp-001"})
    assert dup_emp.status_code == 409
    assert "employee_no" in error(dup_emp)["details"]
    assert "admin_create_user" not in api.provider.calls  # refused before touching auth


def test_provider_outage_creates_nothing(api: ApiHarness, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(email: str, password: str | None, *, email_confirmed: bool = True) -> str:
        raise AuthProviderError("down")

    monkeypatch.setattr(api.provider, "admin_create_user", broken)
    response = api.post("/admin/teachers", "admin.a", NEW_TEACHER)
    assert response.status_code == 503
    with api.db.connect() as conn:
        assert conn.execute(
            "select count(*) from public.teachers where employee_no = 'EMP-100'"
        ).fetchone() == (0,)


def test_database_failure_removes_the_new_login(
    api: ApiHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    from services import accounts_service

    def broken(*args: Any, **kwargs: Any) -> str:
        raise RuntimeError("database write failed")

    monkeypatch.setattr(accounts_service, "insert_profile", broken)
    response = api.post("/admin/teachers", "admin.a", NEW_TEACHER)
    assert response.status_code == 500
    assert NEW_TEACHER["email"] not in api.provider.users  # compensated
    assert "admin_delete_user" in api.provider.calls


def test_update_teacher_and_resend_invite(api: ApiHarness) -> None:
    created = data(api.post("/admin/teachers", "admin.a", NEW_TEACHER))
    updated = data(
        api.patch(
            f"/admin/teachers/{created['id']}",
            "admin.a",
            {"full_name": "Meera R. Joshi", "qualification": "M.E."},
        )
    )
    assert updated["full_name"] == "Meera R. Joshi"
    assert updated["qualification"] == "M.E."
    # The login email can be corrected (A-196); the new address needs verifying (A-197).
    email_change = api.patch(
        f"/admin/teachers/{created['id']}", "admin.a", {"email": "other@educonnect.test"}
    )
    assert email_change.status_code == 200, email_change.get_json()
    assert data(email_change)["email"] == "other@educonnect.test"
    resend = data(api.post(f"/admin/teachers/{created['id']}/invite", "admin.a"))
    assert resend["invite_sent"] is True
    # Teachers who already signed in use "forgot password" instead.
    api.login("teacher1")
    active = api.post(f"/admin/teachers/{api.id('teacher1.teacher')}/invite", "admin.a")
    assert active.status_code == 409


def test_teacher_records_are_institution_scoped(api: ApiHarness) -> None:
    other = api.id("teacher.b.teacher")
    assert api.get(f"/admin/teachers/{other}", "admin.a").status_code == 404
    assert {t["employee_no"] for t in data(api.get("/admin/teachers", "admin.b"))} == {"EMP-001"}


def test_deactivating_a_teacher_login_marks_the_record_inactive(api: ApiHarness) -> None:
    profile = api.id("teacher2")
    assert api.post(f"/admin/users/{profile}/deactivate", "admin.a", {}).status_code == 200
    teacher = data(api.get(f"/admin/teachers/{api.id('teacher2.teacher')}", "admin.a"))
    assert teacher["status"] == "inactive"
    assert teacher["account_status"] == "disabled"
    # A deactivated teacher cannot receive new assignments.
    response = api.post(
        "/admin/assignments",
        "admin.a",
        {
            "teacher_id": api.id("teacher2.teacher"),
            "division_id": api.id("a.co3a"),
            "assignment_type": "subject",
            "subject_id": api.id("a.dbm"),
        },
    )
    assert response.status_code == 422
    api.post(f"/admin/users/{profile}/activate", "admin.a", {})
    assert (
        data(api.get(f"/admin/teachers/{api.id('teacher2.teacher')}", "admin.a"))["status"]
        == "active"
    )


# ----------------------------------------------------------------- assignments


def test_assignment_grants_and_ending_removes_class_access(api: ApiHarness) -> None:
    roster = f"/divisions/{api.id('a.co3b')}/students"
    assert api.get(roster, "teacher3").status_code == 404  # no assignment yet
    created = api.post(
        "/admin/assignments",
        "admin.a",
        {
            "teacher_id": api.id("teacher3.teacher"),
            "division_id": api.id("a.co3b"),
            "assignment_type": "subject",
            "subject_id": api.id("a.dsu"),
        },
    )
    assert created.status_code == 201, created.get_json()
    assignment = data(created)
    assert assignment["subject_code"] == "DSU"
    assert api.get(roster, "teacher3").status_code == 200  # scope follows the assignment

    again = api.post(
        "/admin/assignments",
        "admin.a",
        {
            "teacher_id": api.id("teacher3.teacher"),
            "division_id": api.id("a.co3b"),
            "subject_id": api.id("a.dsu"),
        },
    )
    assert again.status_code == 409

    ended = data(api.post(f"/admin/assignments/{assignment['id']}/end", "admin.a"))
    assert ended["is_active"] is False
    assert ended["ends_on"] is not None
    assert api.get(roster, "teacher3").status_code == 404
    assert api.post(f"/admin/assignments/{assignment['id']}/end", "admin.a").status_code == 409
    history = data(
        api.get(f"/admin/assignments?teacher_id={api.id('teacher3.teacher')}", "admin.a")
    )
    assert len(history) == 1  # ended assignments are kept as history


def test_one_class_teacher_per_division(api: ApiHarness) -> None:
    response = api.post(
        "/admin/assignments",
        "admin.a",
        {
            "teacher_id": api.id("teacher3.teacher"),
            "division_id": api.id("a.co3a"),
            "assignment_type": "class_teacher",
        },
    )
    assert response.status_code == 409
    assert "division_id" in error(response)["details"]


def test_subject_must_belong_to_the_division_semester(api: ApiHarness) -> None:
    response = api.post(
        "/admin/assignments",
        "admin.a",
        {
            "teacher_id": api.id("teacher3.teacher"),
            "division_id": api.id("a.co3a"),
            "subject_id": api.id("a.ajp"),  # semester 5 subject, semester 3 division
        },
    )
    assert response.status_code == 422
    assert "subject_id" in error(response)["details"]


def test_assignments_cannot_cross_institutions(api: ApiHarness) -> None:
    response = api.post(
        "/admin/assignments",
        "admin.a",
        {
            "teacher_id": api.id("teacher.b.teacher"),
            "division_id": api.id("a.co3a"),
            "subject_id": api.id("a.dsu"),
        },
    )
    assert response.status_code == 422


# -------------------------------------------------------------------- students

NEW_STUDENT = {
    "enrollment_no": "2501050",
    "full_name": "Kiran More",
    "date_of_birth": "2008-03-14",
    "gender": "female",
    "phone": "9876543210",
}


def student_body(api: ApiHarness, **extra: Any) -> dict[str, Any]:
    return {**NEW_STUDENT, "course_id": api.id("a.course"), **extra}


def test_create_student_with_enrollment(api: ApiHarness) -> None:
    response = api.post(
        "/admin/students",
        "admin.a",
        student_body(
            api,
            enrollment={
                "semester_id": api.id("a.sem3"),
                "division_id": api.id("a.co3b"),
                "roll_no": 2,
            },
        ),
    )
    assert response.status_code == 201, response.get_json()
    student_id = data(response)["id"]
    record = data(api.get(f"/students/{student_id}", "admin.a"))
    assert record["phone"] == "+919876543210"
    assert record["enrollments"][0]["division_name"] == "B"
    # teacher2 teaches CO3-B, so the new student is now in their scope.
    assert api.get(f"/students/{student_id}", "teacher2").status_code == 200


def test_duplicate_enrollment_number_is_refused(api: ApiHarness) -> None:
    response = api.post("/admin/students", "admin.a", student_body(api, enrollment_no="2501001"))
    assert response.status_code == 409
    assert error(response)["code"] == "duplicate"
    assert "enrollment_no" in error(response)["details"]
    # Same number in another institution is fine (numbers are per college).
    other = {**NEW_STUDENT, "enrollment_no": "2501002", "course_id": api.id("b.course")}
    assert api.post("/admin/students", "admin.b", other).status_code == 201


def test_removed_students_keep_their_enrollment_number(api: ApiHarness) -> None:
    with psycopg.connect(api.db.url) as conn:
        conn.execute(
            "update public.students set deleted_at = now() where id = %s",
            (api.id("student2.student"),),
        )
    response = api.post("/admin/students", "admin.a", student_body(api, enrollment_no="2501002"))
    assert response.status_code == 409
    assert "removed student" in error(response)["details"]["enrollment_no"][0]


def test_possible_duplicate_needs_confirmation(api: ApiHarness) -> None:
    first = api.post("/admin/students", "admin.a", student_body(api))
    assert first.status_code == 201
    second = api.post("/admin/students", "admin.a", student_body(api, enrollment_no="2501051"))
    assert second.status_code == 409
    assert error(second)["code"] == "possible_duplicate"
    assert error(second)["details"]["matches"][0]["enrollment_no"] == "2501050"
    confirmed = api.post(
        "/admin/students",
        "admin.a",
        student_body(api, enrollment_no="2501051", confirm_duplicate=True),
    )
    assert confirmed.status_code == 201


def test_duplicate_student_email(api: ApiHarness) -> None:
    api.post("/admin/students", "admin.a", student_body(api, email="kiran@educonnect.test"))
    response = api.post(
        "/admin/students",
        "admin.a",
        student_body(
            api, enrollment_no="2501052", full_name="Other", email="KIRAN@educonnect.test"
        ),
    )
    assert response.status_code == 409
    assert "email" in error(response)["details"]


def test_student_with_portal_access_gets_an_invite(api: ApiHarness) -> None:
    body = student_body(api, email="kiran@educonnect.test", create_login=True)
    response = api.post("/admin/students", "admin.a", body)
    assert response.status_code == 201
    assert data(response)["invite_sent"] is True
    assert api.provider.sent_resets[-1][1].startswith("http")
    no_email = api.post(
        "/admin/students",
        "admin.a",
        student_body(api, enrollment_no="2501060", full_name="No Email", create_login=True),
    )
    assert no_email.status_code == 422


def test_update_student_and_course_lock(api: ApiHarness) -> None:
    sid = api.id("student1.student")
    response = api.patch(f"/admin/students/{sid}", "admin.a", {"address": "Ichalkaranji"})
    assert response.status_code == 200
    assert data(api.get(f"/students/{sid}", "admin.a"))["address"] == "Ichalkaranji"
    other_course = data(
        api.post(
            "/admin/academics/courses",
            "admin.a",
            {
                "department_id": api.id("a.dept"),
                "name": "Information Technology",
                "code": "IF-DIP",
                "duration_semesters": 6,
            },
        )
    )
    moved = api.patch(f"/admin/students/{sid}", "admin.a", {"course_id": other_course["id"]})
    assert moved.status_code == 422
    assert "course_id" in error(moved)["details"]
    # Updating to another student's enrollment number is a duplicate.
    clash = api.patch(f"/admin/students/{sid}", "admin.a", {"enrollment_no": "2501002"})
    assert clash.status_code == 409


def test_deactivating_a_student_ends_their_sessions(api: ApiHarness) -> None:
    sid = api.id("student1.student")
    api.login("student1")
    assert api.get("/me", "student1").status_code == 200
    response = api.post(
        f"/admin/students/{sid}/status", "admin.a", {"status": "inactive", "reason": "Left"}
    )
    assert response.status_code == 200
    assert api.get("/me", "student1").status_code == 401
    assert api.provider.users["student1@educonnect.test"].banned is True
    assert data(api.get(f"/students/{sid}", "admin.a"))["status"] == "inactive"
    api.post(f"/admin/students/{sid}/status", "admin.a", {"status": "active"})
    assert api.provider.users["student1@educonnect.test"].banned is False
    assert (
        api.post(f"/admin/students/{sid}/status", "admin.a", {"status": "deleted"}).status_code
        == 422
    )


def test_student_search_filters_and_sort(api: ApiHarness) -> None:
    api.post(
        f"/admin/students/{api.id('student3.student')}/status", "admin.a", {"status": "suspended"}
    )
    active = data(api.get("/students?status=active&sort=-enrollment_no", "admin.a"))
    assert [s["enrollment_no"] for s in active] == ["2501002", "2501001"]
    by_division = data(api.get(f"/students?division_id={api.id('a.co3a')}", "admin.a"))
    assert {s["enrollment_no"] for s in by_division} == {"2501001", "2501002"}
    by_semester = data(api.get(f"/students?semester_id={api.id('a.sem3')}", "admin.a"))
    assert len(by_semester) == 3
    found = data(api.get("/students?q=three", "admin.a"))
    assert [s["full_name"] for s in found] == ["Demo Student Three"]
    assert api.get("/students?sort=secret", "admin.a").status_code == 422
    assert api.get("/students?status=gone", "admin.a").status_code == 422


def test_super_admin_student_list_follows_the_chosen_college(api: ApiHarness) -> None:
    everyone = data(api.get("/students?page_size=100", "superadmin"))
    assert {s["institution_id"] for s in everyone} == {api.id("inst_a"), api.id("inst_b")}
    college_b = data(api.get("/students", "superadmin", institution=api.id("inst_b")))
    assert {s["institution_id"] for s in college_b} == {api.id("inst_b")}
    # A college admin cannot widen their scope with the header.
    own = data(api.get("/students", "admin.a", institution=api.id("inst_b")))
    assert {s["institution_id"] for s in own} == {api.id("inst_a")}
    unknown = api.get("/students", "superadmin", institution="00000000-0000-0000-0000-000000000000")
    assert unknown.status_code == 404


def test_new_enrollment_completes_the_previous_one(api: ApiHarness) -> None:
    sid = api.id("student1.student")
    response = api.post(
        f"/admin/students/{sid}/enrollments",
        "admin.a",
        {"semester_id": api.id("a.sem5"), "division_id": api.id("a.co5a"), "roll_no": 1},
    )
    assert response.status_code == 201, response.get_json()
    enrollments = data(api.get(f"/students/{sid}", "admin.a"))["enrollments"]
    statuses = {e["semester_number"]: e["status"] for e in enrollments}
    assert statuses == {5: "active", 3: "completed"}
    wrong = api.post(
        f"/admin/students/{api.id('student2.student')}/enrollments",
        "admin.a",
        {"semester_id": api.id("a.sem5"), "division_id": api.id("a.co3a"), "roll_no": 9},
    )
    assert wrong.status_code == 422  # division of another semester


def test_roll_number_clash_is_reported(api: ApiHarness) -> None:
    enrollment_id = data(api.get(f"/students/{api.id('student2.student')}", "admin.a"))[
        "enrollments"
    ][0]["id"]
    response = api.patch(
        f"/admin/students/{api.id('student2.student')}/enrollments/{enrollment_id}",
        "admin.a",
        {"roll_no": 1},
    )
    assert response.status_code == 409
    assert "roll_no" in error(response)["details"]


def test_student_history_reads_live_records(api: ApiHarness) -> None:
    from database.seed import seed_activity

    sid = api.id("student2.student")
    empty = data(api.get(f"/admin/students/{sid}/history", "admin.a"))
    assert empty["fees"] == []
    assert empty["semesters"][0]["attendance_percentage"] is None
    with psycopg.connect(api.db.url) as conn:
        seed_activity(conn, api.db.ids)
    history = data(api.get(f"/admin/students/{sid}/history", "admin.a"))
    assert history["semesters"][0]["attendance_percentage"] < 75
    assert history["fees"][0]["status"] == "unpaid"
    assert history["forms"][0]["status"] == "submitted"
    assert api.get(f"/admin/students/{sid}/history", "admin.b").status_code == 404


def test_portal_access_for_existing_student(api: ApiHarness) -> None:
    sid = api.id("student2.student")  # seeded without a login
    no_email = api.post(f"/admin/students/{sid}/portal-access", "admin.a")
    assert no_email.status_code == 409
    assert error(no_email)["code"] == "email_required"
    api.patch(f"/admin/students/{sid}", "admin.a", {"email": "student2.new@educonnect.test"})
    granted = api.post(f"/admin/students/{sid}/portal-access", "admin.a")
    assert granted.status_code == 201
    assert data(api.get(f"/students/{sid}", "admin.a"))["has_portal_access"] is True
    assert api.post(f"/admin/students/{sid}/portal-access", "admin.a").status_code == 409


# ------------------------------------------------------------------- guardians


def test_guardian_links_control_parent_access(api: ApiHarness) -> None:
    sid = api.id("student1.student")
    parent3 = api.id("parent3.parent")
    link = api.post(
        f"/admin/students/{sid}/guardians",
        "admin.a",
        {"parent_id": parent3, "relationship": "guardian", "is_primary": True},
    )
    assert link.status_code == 201, link.get_json()
    guardians = data(api.get(f"/students/{sid}", "admin.a"))["guardians"]
    primary = [g["id"] for g in guardians if g["is_primary"]]
    assert primary == [parent3]  # the previous primary guardian was replaced
    again = api.post(
        f"/admin/students/{sid}/guardians",
        "admin.a",
        {"parent_id": parent3, "relationship": "guardian"},
    )
    assert again.status_code == 409

    # parent1 loses access the moment the link is removed.
    assert api.get(f"/students/{sid}", "parent1").status_code == 200
    removed = api.delete(f"/admin/students/{sid}/guardians/{api.id('parent1.parent')}", "admin.a")
    assert removed.status_code == 200
    assert api.get(f"/students/{sid}", "parent1").status_code == 404
    with api.db.connect() as conn:
        assert conn.execute(
            "select count(*) from public.audit_logs where action = 'student.guardian_unlinked'"
        ).fetchone() == (1,)


def test_guardian_from_another_institution_cannot_be_linked(api: ApiHarness) -> None:
    response = api.post(
        f"/admin/students/{api.id('student1.student')}/guardians",
        "admin.a",
        {"parent_id": api.id("parent.b.parent"), "relationship": "mother"},
    )
    assert response.status_code == 422


def test_update_guardian_link(api: ApiHarness) -> None:
    sid = api.id("student1.student")
    parent2 = api.id("parent2.parent")
    api.patch(
        f"/admin/students/{sid}/guardians/{parent2}",
        "admin.a",
        {"receives_notifications": False, "is_primary": True},
    )
    guardians = {g["id"]: g for g in data(api.get(f"/students/{sid}", "admin.a"))["guardians"]}
    assert guardians[parent2]["is_primary"] is True
    assert guardians[parent2]["receives_notifications"] is False
    assert guardians[api.id("parent1.parent")]["is_primary"] is False


# --------------------------------------------------------------------- parents


def test_parent_crud_and_duplicate_detection(api: ApiHarness) -> None:
    body = {"full_name": "Anil More", "phone": "9822000099", "preferred_language": "mr"}
    created = api.post("/admin/parents", "admin.a", body)
    assert created.status_code == 201, created.get_json()
    parent = data(created)
    assert parent["phone"] == "+919822000099"
    dup = api.post("/admin/parents", "admin.a", body)
    assert dup.status_code == 409
    assert error(dup)["code"] == "possible_duplicate"
    # A different person in the same household may share the phone.
    spouse = api.post("/admin/parents", "admin.a", {**body, "full_name": "Sunita More"})
    assert spouse.status_code == 201
    email_dup = api.post(
        "/admin/parents",
        "admin.a",
        {"full_name": "X Y", "phone": "9822000098", "email": "parent1@educonnect.test"},
    )
    assert email_dup.status_code == 409
    assert "email" in error(email_dup)["details"]

    updated = data(api.patch(f"/admin/parents/{parent['id']}", "admin.a", {"occupation": "Farmer"}))
    assert updated["occupation"] == "Farmer"
    assert api.delete(f"/admin/parents/{parent['id']}", "admin.a").status_code == 200
    assert api.get(f"/admin/parents/{parent['id']}", "admin.a").status_code == 404


def test_linked_parent_cannot_be_deleted(api: ApiHarness) -> None:
    response = api.delete(f"/admin/parents/{api.id('parent1.parent')}", "admin.a")
    assert response.status_code == 409
    assert error(response)["code"] == "in_use"


def test_create_parent_linked_to_student_with_portal_access(api: ApiHarness) -> None:
    sid = api.id("student2.student")
    response = api.post(
        "/admin/parents",
        "admin.a",
        {
            "full_name": "Rekha Kale",
            "phone": "+919811112222",
            "email": "rekha@educonnect.test",
            "create_login": True,
            "link": {"student_id": sid, "relationship": "mother"},
        },
    )
    assert response.status_code == 201, response.get_json()
    parent = data(response)
    assert parent["invite_sent"] is True
    assert parent["account_status"] == "invited"
    assert [c["id"] for c in parent["children"]] == [sid]


def test_parent_list_filters(api: ApiHarness) -> None:
    with_login = data(api.get("/admin/parents?has_login=true", "admin.a"))
    assert {p["full_name"] for p in with_login} == {"Demo Parent One", "Demo Parent Two"}
    without = data(api.get("/admin/parents?has_login=false", "admin.a"))
    assert [p["full_name"] for p in without] == ["Demo Parent Three"]
    assert data(api.get("/admin/parents?q=980000000", "admin.a"))
    assert api.get("/admin/parents?has_login=maybe", "admin.a").status_code == 422


def test_parent_portal_access(api: ApiHarness) -> None:
    pid = api.id("parent3.parent")  # seeded without login, has an email
    response = api.post(f"/admin/parents/{pid}/portal-access", "admin.a")
    assert response.status_code == 201
    assert api.provider.sent_resets[-1][0] == "parent3@educonnect.test"
    assert api.post(f"/admin/parents/{pid}/portal-access", "admin.a").status_code == 409


# --------------------------------------------------------- roles and grants


def test_roles_matrix(api: ApiHarness) -> None:
    roles = data(api.get("/admin/roles", "admin.a"))
    by_role = {r["role"]: r for r in roles["roles"]}
    assert "users.manage_admins" not in by_role["COLLEGE_ADMIN"]["permissions"]
    assert "announcements.manage" in by_role["TEACHER"]["grantable"]
    assert len(roles["permissions"]) >= 30


def test_grants_extend_a_teacher_within_the_allow_list(api: ApiHarness) -> None:
    profile = api.id("teacher1")
    granted = api.put(
        f"/admin/users/{profile}/permissions",
        "admin.a",
        {"permissions": ["announcements.manage", "fees.read"]},
    )
    assert granted.status_code == 200, granted.get_json()
    me = data(api.get("/me", "teacher1"))
    assert "announcements.manage" in me["permissions"]
    escalate = api.put(
        f"/admin/users/{profile}/permissions", "admin.a", {"permissions": ["users.manage"]}
    )
    assert escalate.status_code == 422
    student = api.put(
        f"/admin/users/{api.id('student1')}/permissions",
        "admin.a",
        {"permissions": ["fees.read"]},
    )
    assert student.status_code == 422
    other = api.put(
        f"/admin/users/{api.id('teacher.b')}/permissions",
        "admin.a",
        {"permissions": ["fees.read"]},
    )
    assert other.status_code == 404
    removed = data(api.put(f"/admin/users/{profile}/permissions", "admin.a", {"permissions": []}))
    assert removed["granted"] == []
    assert "announcements.manage" not in data(api.get("/me", "teacher1"))["permissions"]


def test_grant_rows_outside_the_allow_list_are_ignored(api: ApiHarness) -> None:
    """Even a row written directly to the table cannot lift a teacher to admin."""
    with psycopg.connect(api.db.url) as conn:
        conn.execute(
            "insert into public.profile_permissions (institution_id, profile_id, permission) "
            "values (%s, %s, 'users.manage')",
            (api.id("inst_a"), api.id("teacher1")),
        )
    assert "users.manage" not in data(api.get("/me", "teacher1"))["permissions"]
    assert api.get("/admin/users", "teacher1").status_code == 403


# ------------------------------------------------------------ audit and search


def test_audit_log_filters_and_isolation(api: ApiHarness) -> None:
    api.post("/admin/academics/departments", "admin.a", {"name": "Audit Dept", "code": "AD"})
    api.post("/admin/academics/departments", "teacher1", {"name": "Nope", "code": "NO"})
    rows = data(api.get("/admin/audit-logs?action=departments.", "admin.a"))
    assert [r["action"] for r in rows] == ["departments.created"]
    assert rows[0]["actor_name"] == "Demo College Admin"
    denied = data(api.get("/admin/audit-logs?outcome=denied", "admin.a"))
    assert any(r["action"] == "authz.denied" for r in denied)
    assert data(api.get("/admin/audit-logs?action=departments.", "admin.b")) == []
    facets = data(api.get("/admin/audit-logs/facets", "admin.a"))
    assert "departments.created" in facets["actions"]
    bad = api.get("/admin/audit-logs?from=2026-12-10&to=2026-12-01", "admin.a")
    assert bad.status_code == 422
    # Super admin without a chosen institution sees every institution's log.
    assert data(api.get("/admin/audit-logs?action=departments.", "superadmin"))


def test_global_search(api: ApiHarness) -> None:
    results = data(api.get("/admin/search?q=demo", "admin.a"))
    assert {r["title"] for r in results["students"]} == {
        "Demo Student One",
        "Demo Student Two",
        "Demo Student Three",
    }
    assert results["teachers"]
    assert results["parents"]
    assert api.get("/admin/search?q=d", "admin.a").status_code == 422
    other = data(api.get("/admin/search?q=second", "admin.a"))
    assert other == {"students": [], "teachers": [], "parents": []}


# ------------------------------------------------------------- notifications


def test_my_notifications_bell(api: ApiHarness) -> None:
    from database.seed import seed_activity

    with psycopg.connect(api.db.url) as conn:
        seed_activity(conn, api.db.ids)
    inbox = api.get("/me/notifications?unread=true", "admin.a").get_json()
    assert inbox["meta"]["unread"] == 1
    note = inbox["data"][0]
    assert note["title"] == "Low attendance"
    # Someone else cannot mark it read.
    assert api.post(f"/me/notifications/{note['id']}/read", "teacher1").status_code == 404
    assert api.post(f"/me/notifications/{note['id']}/read", "admin.a").status_code == 200
    assert api.get("/me/notifications", "admin.a").get_json()["meta"]["unread"] == 0
    assert data(api.post("/me/notifications/read-all", "parent1"))["updated"] == 1
