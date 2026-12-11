"""Phase 3: academic structure CRUD, institution settings, dashboard and role limits.

Seeded world: see tests/test_authorization.py. Institution A has department CO, course
CO-DIP (6 semesters), academic year 2026-27 (current), semesters 3 and 5, divisions
A-CO3A / A-CO3B / A-CO5A and subjects DSU, DBM, DBM-LAB, AJP.
"""

from __future__ import annotations

from datetime import date
from typing import Any

import psycopg
import pytest

from tests.support.api import ApiHarness

pytestmark = pytest.mark.database

ADMIN_GETS = [
    "/admin/dashboard",
    "/admin/institution",
    "/admin/academics/departments",
    "/admin/academics/options",
    "/admin/teachers",
    "/admin/parents",
    "/admin/assignments",
    "/admin/roles",
    "/admin/audit-logs",
    "/admin/search?q=demo",
    "/admin/imports/students/template",
]


def data(response: Any) -> Any:
    body = response.get_json()
    assert body["success"], body
    return body["data"]


# ------------------------------------------------------------ role restrictions


@pytest.mark.parametrize("path", ADMIN_GETS)
@pytest.mark.parametrize("handle", ["teacher1", "student1", "parent1"])
def test_non_admins_cannot_open_admin_endpoints(api: ApiHarness, path: str, handle: str) -> None:
    response = api.get(path, handle)
    assert response.status_code == 403, (path, handle, response.get_json())


@pytest.mark.parametrize("path", ADMIN_GETS)
def test_admin_endpoints_require_sign_in(api: ApiHarness, path: str) -> None:
    assert api.get(path).status_code == 401


def test_teacher_cannot_write_academics(api: ApiHarness) -> None:
    response = api.post("/admin/academics/departments", "teacher1", {"name": "Hack", "code": "HK"})
    assert response.status_code == 403
    # The refusal is audited (role escalation attempts are visible to admins).
    with api.db.connect() as conn:
        row = conn.execute(
            "select count(*) from public.audit_logs where action = 'authz.denied' "
            "and actor_profile_id = %s",
            (api.id("teacher1"),),
        ).fetchone()
    assert row is not None
    assert row[0] >= 1


def test_super_admin_must_choose_an_institution(api: ApiHarness) -> None:
    response = api.get("/admin/academics/departments", "superadmin")
    assert response.status_code == 422
    assert response.get_json()["error"]["code"] == "institution_required"
    rows = data(api.get("/admin/academics/departments", "superadmin", institution=api.id("inst_b")))
    assert [r["code"] for r in rows] == ["CO"]
    unknown = api.get(
        "/admin/academics/departments",
        "superadmin",
        institution="00000000-0000-0000-0000-000000000001",
    )
    assert unknown.status_code == 404


def test_college_admin_cannot_switch_institution_with_header(api: ApiHarness) -> None:
    """The header is ignored for college admins: they always act on their own college."""
    before = data(api.get("/admin/academics/departments", "admin.a"))
    spoofed = data(api.get("/admin/academics/departments", "admin.a", institution=api.id("inst_b")))
    assert [r["id"] for r in spoofed] == [r["id"] for r in before]
    assert spoofed[0]["id"] == api.id("a.dept")


# ------------------------------------------------------------------ departments


def test_department_crud_with_audit(api: ApiHarness) -> None:
    created = api.post(
        "/admin/academics/departments", "admin.a", {"name": "Civil Engineering", "code": "ce"}
    )
    assert created.status_code == 201, created.get_json()
    dept = data(created)
    assert dept["code"] == "CE"  # codes are stored upper-case
    assert dept["course_count"] == 0

    updated = data(
        api.patch(f"/admin/academics/departments/{dept['id']}", "admin.a", {"name": "Civil Engg."})
    )
    assert updated["name"] == "Civil Engg."

    assert api.delete(f"/admin/academics/departments/{dept['id']}", "admin.a").status_code == 200
    assert api.get(f"/admin/academics/departments/{dept['id']}", "admin.a").status_code == 404
    with api.db.connect() as conn:
        actions = [
            r[0]
            for r in conn.execute(
                "select action from public.audit_logs where entity_id = %s order by occurred_at",
                (dept["id"],),
            )
        ]
        # Soft deletion keeps the row.
        assert conn.execute(
            "select deleted_at is not null from public.departments where id = %s", (dept["id"],)
        ).fetchone() == (True,)
    assert actions == ["departments.created", "departments.updated", "departments.deleted"]


def test_duplicate_department_code_is_a_field_conflict(api: ApiHarness) -> None:
    response = api.post("/admin/academics/departments", "admin.a", {"name": "Copy", "code": "CO"})
    assert response.status_code == 409
    error = response.get_json()["error"]
    assert error["code"] == "duplicate"
    assert "code" in error["details"]
    # Another institution may use the same code.
    other = api.post("/admin/academics/departments", "admin.b", {"name": "Civil", "code": "CE"})
    assert other.status_code == 201


def test_validation_errors_are_reported_per_field(api: ApiHarness) -> None:
    response = api.post(
        "/admin/academics/departments", "admin.a", {"name": "", "code": "bad code!"}
    )
    assert response.status_code == 422
    details = response.get_json()["error"]["details"]
    assert set(details) == {"name", "code"}


def test_department_in_use_cannot_be_deleted(api: ApiHarness) -> None:
    response = api.delete(f"/admin/academics/departments/{api.id('a.dept')}", "admin.a")
    assert response.status_code == 409
    error = response.get_json()["error"]
    assert error["code"] == "in_use"
    assert len(error["details"]["reasons"]) == 2  # courses and teachers


def test_records_of_other_institutions_are_not_found(api: ApiHarness) -> None:
    other = api.id("b.dept")
    assert api.get(f"/admin/academics/departments/{other}", "admin.a").status_code == 404
    assert (
        api.patch(f"/admin/academics/departments/{other}", "admin.a", {"name": "Xyz"}).status_code
        == 404
    )
    assert api.delete(f"/admin/academics/departments/{other}", "admin.a").status_code == 404


def test_list_search_sort_and_pagination(api: ApiHarness) -> None:
    for code in ("ME", "EE", "IT"):
        api.post("/admin/academics/departments", "admin.a", {"name": f"{code} dept", "code": code})
    first = api.get("/admin/academics/departments?sort=code&page_size=2", "admin.a").get_json()
    assert [r["code"] for r in first["data"]] == ["CO", "EE"]
    assert first["meta"] == {"page": 1, "page_size": 2, "total": 4}
    second = data(api.get("/admin/academics/departments?sort=code&page_size=2&page=2", "admin.a"))
    assert [r["code"] for r in second] == ["IT", "ME"]
    desc = data(api.get("/admin/academics/departments?sort=-code", "admin.a"))
    assert desc[0]["code"] == "ME"
    found = data(api.get("/admin/academics/departments?q=it%20d", "admin.a"))
    assert [r["code"] for r in found] == ["IT"]
    assert api.get("/admin/academics/departments?sort=password", "admin.a").status_code == 422


# ------------------------------------------------------------ courses and below


def test_course_needs_a_department_of_the_same_institution(api: ApiHarness) -> None:
    response = api.post(
        "/admin/academics/courses",
        "admin.a",
        {
            "department_id": api.id("b.dept"),
            "name": "Mechanical",
            "code": "ME-DIP",
            "duration_semesters": 6,
        },
    )
    assert response.status_code == 422
    assert "department_id" in response.get_json()["error"]["details"]


def test_semester_number_is_limited_by_course_duration(api: ApiHarness) -> None:
    response = api.post(
        "/admin/academics/semesters",
        "admin.a",
        {
            "academic_year_id": api.id("a.year"),
            "course_id": api.id("a.course"),
            "number": 7,
            "name": "Semester 7",
        },
    )
    assert response.status_code == 422
    assert "number" in response.get_json()["error"]["details"]


def test_fixed_fields_cannot_change_after_creation(api: ApiHarness) -> None:
    response = api.patch(
        f"/admin/academics/divisions/{api.id('a.co3a')}",
        "admin.a",
        {"semester_id": api.id("a.sem5")},
    )
    assert response.status_code == 422
    assert "semester_id" in response.get_json()["error"]["details"]


def test_only_one_current_academic_year(api: ApiHarness) -> None:
    created = data(
        api.post(
            "/admin/academics/academic-years",
            "admin.a",
            {
                "label": "2027-28",
                "starts_on": "2027-06-15",
                "ends_on": "2028-05-31",
                "is_current": True,
            },
        )
    )
    years = data(api.get("/admin/academics/academic-years", "admin.a"))
    current = [y["label"] for y in years if y["is_current"]]
    assert current == ["2027-28"]
    bad = api.post(
        "/admin/academics/academic-years",
        "admin.a",
        {"label": "2028-29", "starts_on": "2028-06-01", "ends_on": "2028-01-01"},
    )
    assert bad.status_code == 422
    assert "ends_on" in bad.get_json()["error"]["details"]
    # A year with semesters cannot be removed; an empty one can.
    assert (
        api.delete(f"/admin/academics/academic-years/{api.id('a.year')}", "admin.a").status_code
        == 409
    )
    assert (
        api.delete(f"/admin/academics/academic-years/{created['id']}", "admin.a").status_code == 200
    )


def test_division_with_students_cannot_be_deleted(api: ApiHarness) -> None:
    response = api.delete(f"/admin/academics/divisions/{api.id('a.co3a')}", "admin.a")
    assert response.status_code == 409
    empty = data(
        api.post(
            "/admin/academics/divisions",
            "admin.a",
            {"semester_id": api.id("a.sem3"), "name": "C", "code": "A-CO3C", "capacity": 60},
        )
    )
    assert empty["semester_number"] == 3
    assert api.delete(f"/admin/academics/divisions/{empty['id']}", "admin.a").status_code == 200


def test_subject_filters_and_duplicate_code(api: ApiHarness) -> None:
    rows = data(api.get(f"/admin/academics/subjects?course_id={api.id('a.course')}", "admin.a"))
    assert {r["code"] for r in rows} == {"DSU", "DBM", "DBM-LAB", "AJP"}
    dup = api.post(
        "/admin/academics/subjects",
        "admin.a",
        {"course_id": api.id("a.course"), "semester_number": 3, "code": "DSU", "name": "Again"},
    )
    assert dup.status_code == 409


def test_options_feed_the_admin_forms(api: ApiHarness) -> None:
    options = data(api.get("/admin/academics/options", "admin.a"))
    assert {d["code"] for d in options["divisions"]} == {"A-CO3A", "A-CO3B", "A-CO5A"}
    assert options["academic_years"][0]["is_current"] is True
    assert all(s["course_code"] == "CO-DIP" for s in options["semesters"])


def test_unknown_resource_is_not_found(api: ApiHarness) -> None:
    assert api.get("/admin/academics/passwords", "admin.a").status_code == 404


# --------------------------------------------------------- institution settings


def test_college_information_and_settings(api: ApiHarness) -> None:
    info = data(api.get("/admin/institution", "admin.a"))
    assert info["code"] == "DEMO-POLY"
    assert info["settings"]["attendance_threshold"] == 75
    assert {s["key"] for s in info["settings_schema"]} >= {"attendance_threshold"}

    updated = data(
        api.patch(
            "/admin/institution",
            "admin.a",
            {
                "name": "Demo Polytechnic, Ichalkaranji",
                "phone": "9822012345",
                "website": "https://demo.example",
            },
        )
    )
    assert updated["phone"] == "+919822012345"
    assert api.patch("/admin/institution", "admin.a", {"code": "NEW"}).status_code == 422
    assert api.patch("/admin/institution", "admin.a", {"timezone": "Mars/Base"}).status_code == 422

    settings = data(
        api.patch("/admin/institution/settings", "admin.a", {"attendance_threshold": 80})
    )["settings"]
    assert settings["attendance_threshold"] == 80
    bad = api.patch(
        "/admin/institution/settings", "admin.a", {"attendance_threshold": 20, "colour": "red"}
    )
    assert bad.status_code == 422
    assert set(bad.get_json()["error"]["details"]) == {"attendance_threshold", "colour"}


def test_only_super_admin_creates_institutions(api: ApiHarness) -> None:
    body = {"name": "Third Institute", "code": "THIRD", "timezone": "Asia/Kolkata"}
    assert api.post("/admin/institutions", "admin.a", body).status_code == 403
    created = api.post("/admin/institutions", "superadmin", body)
    assert created.status_code == 201
    assert api.post("/admin/institutions", "superadmin", body).status_code == 409
    codes = {i["code"] for i in data(api.get("/admin/institutions", "superadmin"))}
    assert {"DEMO-POLY", "DEMO-B", "THIRD"} <= codes


# --------------------------------------------------------------------- dashboard


def test_dashboard_counts_live_records(api: ApiHarness) -> None:
    from database.seed import seed_activity

    empty = data(api.get("/admin/dashboard", "admin.a"))
    assert empty["people"]["students"] == 3
    assert empty["people"]["teachers"] == 3
    assert empty["people"]["parents"] == 3
    assert empty["people"]["departments"] == 1
    assert empty["fees"]["pending_count"] == 0
    assert empty["notifications"]["total"] == 0

    with psycopg.connect(api.db.url) as conn:
        seed_activity(conn, api.db.ids)
    stats = data(api.get("/admin/dashboard", "admin.a"))
    assert stats["low_attendance"]["students"] == 1  # student2 misses most classes
    assert stats["fees"]["pending_count"] == 2  # student1 partial, student2 unpaid
    assert stats["fees"]["pending_amount"] == 25000
    assert stats["fees"]["upcoming_count"] == 2
    assert stats["fees"]["upcoming"][0]["name"] == "Semester 3 tuition fee"
    assert stats["examinations"]["upcoming_count"] == 1
    assert stats["examinations"]["upcoming"][0]["name"] == "Unit Test 1"
    assert stats["forms"]["incomplete"] == 2
    # 3 sample notifications + 2 low-attendance alerts for student2's guardian
    # (overall and DSU), pending delivery.
    assert stats["notifications"] == {
        "total": 5,
        "failed": 1,
        "pending": 2,
        "failed_attempts": 2,
    }
    assert stats["attendance_trend"], "the last two weeks have sessions"
    # Two students per lecture; student1's approved leave is not counted (default policy).
    assert sorted(day["marked"] for day in stats["attendance_trend"]) == [1] + [2] * (
        len(stats["attendance_trend"]) - 1
    )
    if date.fromisoformat(stats["attendance_trend"][-1]["date"]) == date.today():
        assert stats["attendance_today"]["sessions"] == 1

    # Thresholds follow the institution settings.
    api.patch("/admin/institution/settings", "admin.a", {"attendance_threshold": 50})
    relaxed = data(api.get("/admin/dashboard", "admin.a"))
    assert relaxed["settings"]["attendance_threshold"] == 50

    # Institution B sees none of A's activity.
    other = data(api.get("/admin/dashboard", "admin.b"))
    assert other["fees"]["pending_count"] == 0
    assert other["notifications"]["total"] == 0
    assert other["people"]["students"] == 1


def test_seed_activity_is_idempotent(api: ApiHarness) -> None:
    from database.seed import seed_activity

    with psycopg.connect(api.db.url) as conn:
        seed_activity(conn, api.db.ids)
    first = data(api.get("/admin/dashboard", "admin.a"))
    with psycopg.connect(api.db.url) as conn:
        seed_activity(conn, api.db.ids)
    second = data(api.get("/admin/dashboard", "admin.a"))
    first.pop("generated_at")
    second.pop("generated_at")
    assert first == second
