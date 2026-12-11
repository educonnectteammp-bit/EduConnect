"""Authorization: permissions, record scope and role-escalation attempts.

Seeded world (database/seed.py):
  institution A: admin.a; teacher1 (DSU in CO3-A + class teacher of CO3-A),
                 teacher2 (DBM in CO3-B), teacher3 (no assignment);
                 student1, student2 in CO3-A; student3 in CO3-B;
                 parent1 -> student1 + student3; parent2 -> student1; parent3 -> student2
  institution B: admin.b, teacher.b, student.b, parent.b
  superadmin:    no institution
"""

from __future__ import annotations

import pytest

from tests.support.api import ApiHarness

pytestmark = pytest.mark.database


def student_ids(response) -> set[str]:  # type: ignore[no-untyped-def]
    assert response.status_code == 200, response.get_json()
    return {row["id"] for row in response.get_json()["data"]}


# ------------------------------------------------------------ unauthenticated


@pytest.mark.parametrize(
    "path",
    [
        "/me",
        "/students",
        "/institutions",
        "/admin/users",
        "/teacher/assignments",
        "/parent/children",
        "/auth/sessions",
    ],
)
def test_protected_endpoints_reject_anonymous_callers(api: ApiHarness, path: str) -> None:
    response = api.get(path)
    assert response.status_code == 401
    assert response.get_json()["success"] is False


# --------------------------------------------------------------------- parents


def test_parent_sees_only_linked_children(api: ApiHarness) -> None:
    children = api.get("/parent/children", "parent1").get_json()["data"]
    assert {c["id"] for c in children} == {api.id("student1.student"), api.id("student3.student")}
    assert student_ids(api.get("/students", "parent1")) == {
        api.id("student1.student"),
        api.id("student3.student"),
    }


def test_multiple_guardians_each_see_the_shared_child(api: ApiHarness) -> None:
    sid = api.id("student1.student")
    for parent in ("parent1", "parent2"):
        assert api.get(f"/students/{sid}", parent).status_code == 200
    guardians = api.get(f"/students/{sid}", "parent2").get_json()["data"]["guardians"]
    assert {g["full_name"] for g in guardians} == {"Demo Parent One", "Demo Parent Two"}


@pytest.mark.parametrize("target", ["student2.student", "student.b.student"])
def test_parent_cannot_access_unrelated_student(api: ApiHarness, target: str) -> None:
    response = api.get(f"/students/{api.id(target)}", "parent2")
    assert response.status_code == 404  # indistinguishable from a missing record
    assert api.id(target) not in student_ids(api.get("/students", "parent2"))


def test_parent_from_other_institution_sees_nothing_here(api: ApiHarness) -> None:
    assert student_ids(api.get("/students", "parent.b")) == {api.id("student.b.student")}
    assert api.get(f"/students/{api.id('student1.student')}", "parent.b").status_code == 404


def test_parent_loses_access_when_link_is_removed(api: ApiHarness) -> None:
    sid = api.id("student3.student")
    assert api.get(f"/students/{sid}", "parent1").status_code == 200
    with api.db.connect() as conn:
        conn.execute(
            "delete from public.student_parents where student_id = %s and parent_id = %s",
            (sid, api.id("parent1.parent")),
        )
    assert api.get(f"/students/{sid}", "parent1").status_code == 404


def test_parent_cannot_use_staff_endpoints(api: ApiHarness) -> None:
    assert api.get("/admin/users", "parent1").status_code == 403
    assert api.get("/teacher/assignments", "parent1").status_code == 403
    roster = api.get(f"/divisions/{api.id('a.co3a')}/students", "parent1")
    assert roster.status_code == 403


# -------------------------------------------------------------------- students


def test_student_sees_only_own_record(api: ApiHarness) -> None:
    own = api.id("student1.student")
    assert student_ids(api.get("/students", "student1")) == {own}
    assert api.get(f"/students/{own}", "student1").status_code == 200
    for other in ("student2.student", "student3.student", "student.b.student"):
        assert api.get(f"/students/{api.id(other)}", "student1").status_code == 404


def test_student_cannot_use_parent_or_teacher_endpoints(api: ApiHarness) -> None:
    assert api.get("/parent/children", "student1").status_code == 403
    assert api.get("/teacher/assignments", "student1").status_code == 403


# -------------------------------------------------------------------- teachers


def test_teacher_sees_only_students_of_assigned_divisions(api: ApiHarness) -> None:
    assert student_ids(api.get("/students", "teacher1")) == {
        api.id("student1.student"),
        api.id("student2.student"),
    }
    assert student_ids(api.get("/students", "teacher2")) == {api.id("student3.student")}
    assert student_ids(api.get("/students", "teacher3")) == set()


def test_teacher_cannot_access_unassigned_class(api: ApiHarness) -> None:
    co3a, co3b = api.id("a.co3a"), api.id("a.co3b")
    assert api.get(f"/divisions/{co3a}/students", "teacher1").status_code == 200
    assert api.get(f"/divisions/{co3b}/students", "teacher1").status_code == 404
    assert api.get(f"/divisions/{co3a}/students", "teacher3").status_code == 404
    assert api.get(f"/divisions/{api.id('b.co3a')}/students", "teacher1").status_code == 404
    # Filtering the list by someone else's class returns nothing, not their students.
    assert student_ids(api.get(f"/students?division_id={co3b}", "teacher1")) == set()


def test_teacher_cannot_open_student_outside_assignment(api: ApiHarness) -> None:
    assert api.get(f"/students/{api.id('student1.student')}", "teacher1").status_code == 200
    assert api.get(f"/students/{api.id('student3.student')}", "teacher1").status_code == 404
    assert api.get(f"/students/{api.id('student.b.student')}", "teacher1").status_code == 404


def test_teacher_does_not_see_guardian_contacts(api: ApiHarness) -> None:
    data = api.get(f"/students/{api.id('student1.student')}", "teacher1").get_json()["data"]
    assert "guardians" not in data


def test_ended_assignment_removes_access(api: ApiHarness) -> None:
    with api.db.connect() as conn:
        conn.execute(
            "update public.teacher_assignments set is_active = false where teacher_id = %s",
            (api.id("teacher2.teacher"),),
        )
    assert student_ids(api.get("/students", "teacher2")) == set()
    assert api.get(f"/divisions/{api.id('a.co3b')}/students", "teacher2").status_code == 404


def test_teacher_assignments_endpoint(api: ApiHarness) -> None:
    rows = api.get("/teacher/assignments", "teacher1").get_json()["data"]
    assert {(r["assignment_type"], r["subject_code"]) for r in rows} == {
        ("class_teacher", None),
        ("subject", "DSU"),
    }
    assert api.get("/teacher/assignments", "teacher3").get_json()["data"] == []


@pytest.mark.parametrize("path", ["/admin/users", "/parent/children"])
def test_teacher_blocked_from_admin_and_parent_endpoints(api: ApiHarness, path: str) -> None:
    assert api.get(path, "teacher1").status_code == 403


# -------------------------------------------------------------- college admins


def test_college_admin_is_limited_to_own_institution(api: ApiHarness) -> None:
    ids_a = student_ids(api.get("/students?page_size=100", "admin.a"))
    assert ids_a == {api.id(f"student{i}.student") for i in (1, 2, 3)}
    assert api.get(f"/students/{api.id('student.b.student')}", "admin.a").status_code == 404
    assert api.get(f"/divisions/{api.id('b.co3a')}/students", "admin.a").status_code == 404
    institutions = api.get("/institutions", "admin.a").get_json()["data"]
    assert [i["code"] for i in institutions] == ["DEMO-POLY"]


def test_college_admin_user_list_is_scoped(api: ApiHarness) -> None:
    users = api.get("/admin/users?page_size=100", "admin.a").get_json()["data"]
    emails = {u["email"] for u in users}
    assert "teacher1@educonnect.test" in emails
    assert "teacher.b@educonnect.test" not in emails
    assert "superadmin@educonnect.test" not in emails
    # Asking for another institution's users is ignored for college admins.
    other = api.get(f"/admin/users?institution_id={api.id('inst_b')}", "admin.a").get_json()["data"]
    assert all(u["institution_id"] == api.id("inst_a") for u in other)


def test_super_admin_sees_everything(api: ApiHarness) -> None:
    assert len(student_ids(api.get("/students?page_size=100", "superadmin"))) == 4
    assert len(api.get("/institutions", "superadmin").get_json()["data"]) == 2
    b_users = api.get(f"/admin/users?institution_id={api.id('inst_b')}", "superadmin").get_json()
    assert {u["institution_id"] for u in b_users["data"]} == {api.id("inst_b")}


# --------------------------------------------- activation / role escalation


def test_admin_can_deactivate_and_reactivate_teacher(api: ApiHarness) -> None:
    teacher_token = api.headers("teacher2")
    response = api.post(
        f"/admin/users/{api.id('teacher2')}/deactivate", "admin.a", {"reason": "Left"}
    )
    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"]["status"] == "disabled"

    # Existing tokens stop working immediately; sign-in is refused; provider ban set.
    blocked = api.client.get("/api/v1/me", headers=teacher_token)
    assert blocked.status_code == 401
    assert blocked.get_json()["error"]["code"] in ("account_disabled", "session_revoked")
    assert api.login("teacher2").status_code in (401, 403)
    assert "admin_set_banned:True" in api.provider.calls

    reactivated = api.post(f"/admin/users/{api.id('teacher2')}/activate", "admin.a")
    assert reactivated.get_json()["data"]["status"] == "active"
    assert api.login("teacher2").status_code == 200

    with api.db.connect() as conn:
        actions = [
            r[0]
            for r in conn.execute(
                "select action from public.audit_logs where entity_id = %s order by occurred_at",
                (api.id("teacher2"),),
            ).fetchall()
        ]
    assert actions == ["user.deactivated", "user.activated"]


def test_college_admin_cannot_change_admin_accounts(api: ApiHarness) -> None:
    for target in ("superadmin", "admin.b"):
        response = api.post(f"/admin/users/{api.id(target)}/deactivate", "admin.a")
        # Other institution / platform accounts are out of scope.
        assert response.status_code == 404
    with api.db.connect() as conn:
        conn.execute(
            """
            insert into public.profiles (id, institution_id, role, email, full_name, status)
            values (gen_random_uuid(), %s, 'COLLEGE_ADMIN', 'second.admin@educonnect.test',
                    'Second Admin', 'active')
            """,
            (api.id("inst_a"),),
        )
        peer = conn.execute(
            "select id::text from public.profiles where email = 'second.admin@educonnect.test'"
        ).fetchone()[0]
    response = api.post(f"/admin/users/{peer}/deactivate", "admin.a")
    assert response.status_code == 403
    with api.db.connect() as conn:
        assert conn.execute(
            "select status from public.profiles where id = %s", (peer,)
        ).fetchone() == ("active",)
        denied = conn.execute(
            "select outcome from public.audit_logs where entity_id = %s", (peer,)
        ).fetchall()
    assert denied == [("denied",)]


def test_super_admin_can_deactivate_college_admin(api: ApiHarness) -> None:
    response = api.post(f"/admin/users/{api.id('admin.b')}/deactivate", "superadmin")
    assert response.status_code == 200
    # Banned at the identity provider (401) and disabled in the database (403).
    assert api.login("admin.b").status_code in (401, 403)
    with api.db.connect() as conn:
        assert conn.execute(
            "select status from public.profiles where id = %s", (api.id("admin.b"),)
        ).fetchone() == ("disabled",)


def test_nobody_can_deactivate_themselves(api: ApiHarness) -> None:
    for handle in ("admin.a", "superadmin"):
        response = api.post(f"/admin/users/{api.id(handle)}/deactivate", handle)
        assert response.status_code == 409
        assert response.get_json()["error"]["code"] == "cannot_change_self"


@pytest.mark.parametrize("handle", ["teacher1", "student1", "parent1"])
def test_non_admins_cannot_manage_users(api: ApiHarness, handle: str) -> None:
    target = api.id("teacher2")
    assert api.post(f"/admin/users/{target}/deactivate", handle).status_code == 403
    assert api.post(f"/admin/users/{target}/activate", handle).status_code == 403
    with api.db.connect() as conn:
        assert conn.execute(
            "select status from public.profiles where id = %s", (target,)
        ).fetchone() == ("active",)
        reasons = conn.execute(
            "select metadata->>'reason' from public.audit_logs "
            "where action = 'authz.denied' and actor_profile_id = %s",
            (api.id(handle),),
        ).fetchall()
    assert reasons == [("permission",), ("permission",)]


def test_client_supplied_role_fields_are_ignored(api: ApiHarness) -> None:
    """Extra fields like role/institution_id in a request body change nothing."""
    response = api.client.post(
        "/api/v1/auth/login",
        json={
            "email": api.email("student1"),
            "password": "Test-Passw0rd-42",
            "app": "portal",
            "role": "SUPER_ADMIN",
            "institution_id": api.id("inst_b"),
        },
    )
    assert response.get_json()["data"]["user"]["role"] == "STUDENT"
    assert response.get_json()["data"]["user"]["institution"]["code"] == "DEMO-POLY"


def test_malformed_ids_answer_404_not_500(api: ApiHarness) -> None:
    for path in ("/students/1 or 1=1", "/students/../admin", "/divisions/xyz/students"):
        assert api.get(path, "admin.a").status_code == 404


def test_pagination_validation(api: ApiHarness) -> None:
    assert api.get("/students?page=0", "admin.a").status_code == 422
    assert api.get("/students?page_size=1000", "admin.a").status_code == 422
    page = api.get("/students?page=1&page_size=2", "admin.a").get_json()
    assert len(page["data"]) == 2
    assert page["meta"] == {"page": 1, "page_size": 2, "total": 3}
