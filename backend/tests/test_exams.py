"""Phase 6: examinations, marks, grading, publication, reports and access.

Seed (college A, semester 3): divisions CO3-A (student1 roll 1, student2 roll 2) and
CO3-B (student3). Subjects DSU, DBM and DBM-LAB. teacher1 teaches DSU in CO3-A and is
its class teacher; teacher2 teaches DBM in CO3-B; teacher3 has no assignment.
Guardians: student1 -> parent1 + parent2, student2 -> parent3 (no login),
student3 -> parent1. student1 and student3 have logins, student2 does not.
admin.b, teacher.b, student.b and parent.b belong to college B.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
import pytest

from services import exam_calc as calc
from tests.support.api import ApiHarness
from utils.validation import Errors

TODAY = datetime.now(ZoneInfo("Asia/Kolkata")).date()
D = Decimal


def data(response: Any) -> Any:
    body = response.get_json()
    assert body["success"], body
    return body["data"]


def error(response: Any) -> dict[str, Any]:
    return response.get_json()["error"]


def sql(api: ApiHarness, query: str, params: Any = None) -> list[tuple[Any, ...]]:
    with psycopg.connect(api.db.url) as conn:
        cursor = conn.execute(query, params)
        return cursor.fetchall() if cursor.description else []


# ====================================================================== calculations


def paper(**overrides: Any) -> calc.Paper:
    row: dict[str, Any] = {
        "id": "p1",
        "subject_id": "s1",
        "max_marks": 100,
        "passing_marks": 40,
        "internal_max_marks": 30,
        "internal_passing_marks": 12,
        "external_max_marks": 70,
        "external_passing_marks": 28,
        **overrides,
    }
    return calc.Paper.of(row)


CLASS_BANDS = [calc.Band.of(b) for b in calc.GRADING_PRESETS[0]["bands"]]


def mark(internal: Any = None, external: Any = None, **flags: bool) -> calc.Mark:
    return calc.Mark(
        internal=None if internal is None else D(str(internal)),
        external=None if external is None else D(str(external)),
        internal_absent=flags.get("internal_absent", False),
        external_absent=flags.get("external_absent", False),
    )


@pytest.mark.parametrize(
    ("raw", "message"),
    [
        ("-1", "Marks cannot be negative."),
        ("31", "Cannot be more than the maximum of 30."),
        ("12.345", "Use at most two decimal places."),
        ("abc", "Enter marks as a number."),
        (True, "Enter marks as a number."),
        ("NaN", "Enter marks as a number."),
    ],
)
def test_marks_value_rejects_bad_marks(raw: Any, message: str) -> None:
    errors = Errors()
    assert calc.marks_value(raw, "m", errors, maximum=D(30)) is None
    assert errors.fields == {"m": [message]}


def test_marks_value_accepts_bounds_and_blank() -> None:
    errors = Errors()
    assert calc.marks_value("0", "m", errors, maximum=D(30)) == D("0.00")
    assert calc.marks_value(30, "m", errors, maximum=D(30)) == D("30.00")
    assert calc.marks_value("12.5", "m", errors, maximum=D(30)) == D("12.50")
    assert calc.marks_value("", "m", errors, maximum=D(30)) is None
    assert not errors.fields


def test_percentage_rounds_half_up() -> None:
    assert calc.percentage(D("133.33"), D(200)) == D("66.67")  # 66.665
    assert calc.percentage(D("1"), D(8)) == D("12.50")  # 12.5 exactly
    assert calc.percentage(D("0"), D(0)) == D("0.00")


def test_subject_must_pass_every_part_and_the_total() -> None:
    p = paper()
    assert calc.subject_result(p, mark(12, 28), CLASS_BANDS).passed
    # Total 80 but internal below its passing marks.
    failed = calc.subject_result(p, mark(11, 69), CLASS_BANDS)
    assert not failed.passed
    assert failed.failed_parts == ["internal"]
    assert failed.grade == "Fail"
    # Absent from one part: fails, absent counts as 0.
    absent = calc.subject_result(p, mark(30, None, external_absent=True), CLASS_BANDS)
    assert not absent.passed
    assert absent.total == D(30)
    assert not absent.absent
    # Absent from every part.
    gone = calc.subject_result(p, mark(internal_absent=True, external_absent=True), CLASS_BANDS)
    assert gone.absent
    assert gone.complete
    assert not gone.passed
    # Overall passing marks above the sum of the part passing marks.
    strict = paper(passing_marks=45)
    assert not calc.subject_result(strict, mark(12, 30), CLASS_BANDS).passed
    # Missing marks: incomplete, not passed.
    assert not calc.subject_result(p, mark(12, None), CLASS_BANDS).complete


def test_single_part_paper() -> None:
    p = paper(
        max_marks=20,
        passing_marks=8,
        external_max_marks=None,
        external_passing_marks=None,
        internal_max_marks=20,
        internal_passing_marks=8,
    )
    assert p.parts() == ("internal",)
    result = calc.subject_result(p, mark(8), CLASS_BANDS)
    assert result.passed
    assert result.percentage == D("40.00")
    assert result.grade == "Pass Class"


@pytest.mark.parametrize(
    ("percent", "grade"),
    [
        ("100", "Distinction"),
        ("75", "Distinction"),
        ("74.99", "First Class"),
        ("60", "First Class"),
        ("59.99", "Second Class"),
        ("50", "Second Class"),
        ("40", "Pass Class"),
        ("39.99", "Fail"),
        ("0", "Fail"),
    ],
)
def test_class_bands(percent: str, grade: str) -> None:
    band = calc.band_for(D(percent), CLASS_BANDS)
    assert band is not None
    assert band.label == grade


def test_letter_bands_with_grade_points() -> None:
    bands = [calc.Band.of(b) for b in calc.GRADING_PRESETS[1]["bands"]]
    band = calc.band_for(D("85"), bands)
    assert band is not None
    assert band.label == "A+"
    assert band.grade_point == D(9)


def test_student_result_fails_when_any_subject_fails() -> None:
    papers = [paper(id="a"), paper(id="b")]
    good = calc.student_result(papers, {"a": mark(28, 60), "b": mark(25, 55)}, CLASS_BANDS)
    assert good.passed
    assert good.percentage == D("84.00")
    assert good.grade == "Distinction"
    one_fail = calc.student_result(papers, {"a": mark(30, 70), "b": mark(11, 69)}, CLASS_BANDS)
    assert one_fail.percentage == D("90.00")
    assert not one_fail.passed
    assert one_fail.grade == "Fail"
    assert one_fail.result == "fail"


def test_student_result_fails_below_the_lowest_pass_band() -> None:
    # Every subject passed on lenient passing marks, but 35% overall is below 40%.
    lenient = paper(passing_marks=30, internal_passing_marks=10, external_passing_marks=20)
    result = calc.student_result([lenient], {"p1": mark(12, 23)}, CLASS_BANDS)
    assert result.subjects[0].passed
    # A passed subject never shows a fail grade.
    assert result.subjects[0].grade == "Pass Class"
    assert not result.passed
    assert result.grade == "Fail"


@pytest.mark.parametrize(
    ("bands", "message"),
    [
        ([{"label": "P", "min_percentage": 40, "is_pass": True}], "Use between 2 and 15 bands."),
        (
            [
                {"label": "P", "min_percentage": 40, "is_pass": True},
                {"label": "F", "min_percentage": 10, "is_pass": False},
            ],
            "The lowest band must start at 0%.",
        ),
        (
            [
                {"label": "P", "min_percentage": 30, "is_pass": True},
                {"label": "F2", "min_percentage": 40, "is_pass": False},
                {"label": "F", "min_percentage": 0, "is_pass": False},
            ],
            "Every pass band must start above every fail band.",
        ),
        (
            [
                {"label": "P", "min_percentage": 40, "is_pass": True},
                {"label": "p", "min_percentage": 0, "is_pass": False},
            ],
            "Each band needs a different label.",
        ),
        (
            [
                {"label": "A", "min_percentage": 40, "is_pass": True},
                {"label": "B", "min_percentage": 0, "is_pass": True},
            ],
            "Include at least one pass band and one fail band.",
        ),
    ],
)
def test_band_validation(bands: list[dict[str, Any]], message: str) -> None:
    errors = Errors()
    calc.validate_bands(bands, errors)
    assert message in errors.fields["bands"]


def test_band_validation_field_errors() -> None:
    errors = Errors()
    calc.validate_bands(
        [
            {"label": "A", "min_percentage": 140, "is_pass": True},
            {"label": "F", "min_percentage": 0, "is_pass": "no", "extra": 1},
        ],
        errors,
    )
    assert "bands.0.min_percentage" in errors.fields
    assert "bands.1.extra" in errors.fields
    assert "bands.1.is_pass" in errors.fields


# ====================================================================== API helpers

pytestmark_db = pytest.mark.database


def type_id(api: ApiHarness, code: str) -> str:
    types = data(api.get("/admin/exams/types", "admin.a"))
    return next(t["id"] for t in types if t["code"] == code)


def create_exam(api: ApiHarness, code: str = "term_end", **overrides: Any) -> dict[str, Any]:
    body = {
        "semester_id": api.id("a.sem3"),
        "name": "Term End December",
        "examination_type_id": type_id(api, code),
        "starts_on": (TODAY + timedelta(days=1)).isoformat(),
        "ends_on": (TODAY + timedelta(days=10)).isoformat(),
        **overrides,
    }
    response = api.post("/admin/exams", "admin.a", body)
    assert response.status_code == 201, response.get_json()
    return response.get_json()["data"]


def add_paper(api: ApiHarness, exam_id: str, subject: str, day: int = 2, **extra: Any) -> dict:
    body = {
        "subject_id": api.id(f"a.{subject}"),
        "exam_date": (TODAY + timedelta(days=day)).isoformat(),
        "start_time": "10:00",
        "end_time": "13:00",
        "venue": "Hall 1",
        **extra,
    }
    response = api.post(f"/admin/exams/{exam_id}/papers", "admin.a", body)
    assert response.status_code == 201, response.get_json()
    detail = response.get_json()["data"]
    return next(p for p in detail["papers"] if p["subject_id"] == body["subject_id"])


def sheet(paper_id: str, division: str, api: ApiHarness) -> str:
    return f"/exams/papers/{paper_id}/divisions/{api.id(f'a.{division}')}/marks"


def entry(
    api: ApiHarness, student: str, internal: Any = None, external: Any = None, **extra: Any
) -> dict[str, Any]:
    return {
        "student_id": api.id(f"{student}.student"),
        "internal_marks": internal,
        "external_marks": external,
        **extra,
    }


def save(
    api: ApiHarness,
    user: str,
    url: str,
    entries: list[dict[str, Any]],
    reason: str | None = None,
    expect: int = 200,
) -> Any:
    body: dict[str, Any] = {"entries": entries}
    if reason is not None:
        body["reason"] = reason
    response = api.put(url, user, body)
    assert response.status_code == expect, response.get_json()
    return response.get_json()["data"] if expect == 200 else error(response)


def scheduled_exam(api: ApiHarness) -> dict[str, Any]:
    """A scheduled term-end examination with DSU and DBM (internal 30/12 + external
    70/28, passing 40 each)."""
    exam = create_exam(api)
    dsu = add_paper(api, exam["id"], "dsu", 2)
    dbm = add_paper(api, exam["id"], "dbm", 4)
    data(api.post(f"/admin/exams/{exam['id']}/schedule", "admin.a"))
    return {"exam": exam, "dsu": dsu, "dbm": dbm, "id": exam["id"]}


def enter_all(api: ApiHarness, ctx: dict[str, Any], submit: bool = True) -> None:
    """student1 passes (77.5%, Distinction); student2 fails DSU internal; student3 is
    absent from the DSU external."""
    dsu, dbm = ctx["dsu"]["id"], ctx["dbm"]["id"]
    save(
        api,
        "teacher1",
        sheet(dsu, "co3a", api),
        [entry(api, "student1", 25, 60), entry(api, "student2", 10, 60)],
    )
    save(
        api,
        "admin.a",
        sheet(dsu, "co3b", api),
        [entry(api, "student3", 15, None, external_absent=True)],
    )
    save(
        api,
        "admin.a",
        sheet(dbm, "co3a", api),
        [entry(api, "student1", 20, 50), entry(api, "student2", 20, 40)],
    )
    save(api, "teacher2", sheet(dbm, "co3b", api), [entry(api, "student3", 12, 28)])
    if submit:
        for user, pid, div in (
            ("teacher1", dsu, "co3a"),
            ("admin.a", dsu, "co3b"),
            ("admin.a", dbm, "co3a"),
            ("teacher2", dbm, "co3b"),
        ):
            response = api.post(sheet(pid, div, api) + "/submit", user)
            assert response.status_code == 200, response.get_json()


def exam_notifications(api: ApiHarness) -> int:
    return sql(api, "select count(*) from public.notifications where category = 'exam'")[0][0]


def expected_recipients(api: ApiHarness, students: list[str]) -> int:
    ids = [api.id(f"{s}.student") for s in students]
    accounts = sql(
        api,
        "select count(*) from public.students where id = any(%s::uuid[])"
        " and profile_id is not null",
        (ids,),
    )[0][0]
    guardians = sql(
        api,
        "select count(*) from public.student_parents sp join public.parents p"
        " on p.id = sp.parent_id and p.deleted_at is null"
        " where sp.student_id = any(%s::uuid[]) and sp.receives_notifications",
        (ids,),
    )[0][0]
    return accounts + guardians


# ====================================================================== setup


@pytest.mark.database
def test_every_college_has_default_types_and_class_scheme(api: ApiHarness) -> None:
    types = data(api.get("/admin/exams/types", "admin.a"))
    codes = {t["code"] for t in types}
    assert {"unit_test", "midterm", "term_end", "practical", "oral", "assignment"} <= codes
    term_end = next(t for t in types if t["code"] == "term_end")
    assert (term_end["internal_max_marks"], term_end["external_max_marks"]) == (30, 70)
    schemes = data(api.get("/admin/exams/grading-schemes", "admin.a"))
    default = next(s for s in schemes if s["is_default"])
    assert [b["label"] for b in default["bands"]] == [
        "Distinction",
        "First Class",
        "Second Class",
        "Pass Class",
        "Fail",
    ]
    # A new college gets them too (database trigger).
    new = sql(
        api,
        "insert into public.institutions (name, code) values ('New College',"
        " 'NEW-COL') returning id",
    )[0][0]
    assert (
        sql(api, "select count(*) from public.examination_types where institution_id = %s", (new,))[
            0
        ][0]
        == 7
    )
    assert (
        sql(
            api,
            "select count(*) from public.grading_schemes where institution_id = %s and is_default",
            (new,),
        )[0][0]
        == 1
    )


@pytest.mark.database
def test_examination_types_can_be_added_and_edited(api: ApiHarness) -> None:
    response = api.post(
        "/admin/exams/types",
        "admin.a",
        {
            "code": "class_test",
            "name": "Class test",
            "has_internal": True,
            "has_external": False,
            "internal_max_marks": "10",
            "internal_passing_marks": "4",
        },
    )
    assert response.status_code == 201, response.get_json()
    created = response.get_json()["data"]
    bad = api.post(
        "/admin/exams/types",
        "admin.a",
        {
            "code": "Bad Code",
            "name": "X",
            "has_internal": True,
            "internal_max_marks": "10",
            "internal_passing_marks": "11",
            "colour": "red",
        },
    )
    assert bad.status_code == 422
    assert {"code", "name", "internal_passing_marks", "colour"} <= set(error(bad)["details"])
    updated = data(
        api.patch(
            f"/admin/exams/types/{created['id']}",
            "admin.a",
            {"name": "Weekly class test", "is_active": False},
        )
    )
    assert updated["name"] == "Weekly class test"
    assert updated["is_active"] is False
    assert (
        api.patch(
            f"/admin/exams/types/{created['id']}", "admin.a", {"code": "other_code"}
        ).status_code
        == 422
    )
    # An inactive type cannot be used for a new examination.
    response = api.post(
        "/admin/exams",
        "admin.a",
        {"semester_id": api.id("a.sem3"), "name": "Week 1", "examination_type_id": created["id"]},
    )
    assert response.status_code == 422
    # Teachers and other colleges cannot manage types.
    assert api.get("/admin/exams/types", "teacher1").status_code == 403
    assert (
        api.patch(f"/admin/exams/types/{created['id']}", "admin.b", {"name": "Hijack"}).status_code
        == 404
    )


@pytest.mark.database
def test_grading_schemes(api: ApiHarness) -> None:
    letter = calc.GRADING_PRESETS[1]
    response = api.post(
        "/admin/exams/grading-schemes",
        "admin.a",
        {"name": "Letter", "bands": letter["bands"], "is_default": True},
    )
    assert response.status_code == 201, response.get_json()
    scheme = response.get_json()["data"]
    assert scheme["is_default"]
    assert len(scheme["bands"]) == 8
    schemes = data(api.get("/admin/exams/grading-schemes", "admin.a"))
    assert sum(1 for s in schemes if s["is_default"]) == 1
    # The new default is used when an examination names none.
    exam = create_exam(api, name="Letter graded")
    assert exam["grading_scheme_id"] == scheme["id"]
    assert api.delete(f"/admin/exams/grading-schemes/{scheme['id']}", "admin.a").status_code == 409
    bad = api.post(
        "/admin/exams/grading-schemes",
        "admin.a",
        {"name": "Broken", "bands": [{"label": "A", "min_percentage": 50, "is_pass": True}]},
    )
    assert bad.status_code == 422
    old = next(s for s in schemes if s["name"] == "Class-based (default)")
    edited = data(
        api.patch(
            f"/admin/exams/grading-schemes/{old['id']}",
            "admin.a",
            {
                "bands": [
                    *calc.GRADING_PRESETS[0]["bands"][:2],
                    {"label": "Fail", "min_percentage": 0, "is_pass": False},
                ]
            },
        )
    )
    assert [b["label"] for b in edited["bands"]] == ["Distinction", "First Class", "Fail"]
    assert data(api.delete(f"/admin/exams/grading-schemes/{old['id']}", "admin.a")) is None
    assert len(data(api.get("/admin/exams/grading-presets", "admin.a"))) == 2


# ====================================================================== examinations


@pytest.mark.database
def test_examination_lifecycle_and_papers(api: ApiHarness) -> None:
    exam = create_exam(api)
    assert exam["status"] == "draft"
    assert exam["exam_type"] == "term_end"
    eid = exam["id"]
    # Parts default from the type; passing marks default to the sum of the parts.
    dsu = add_paper(api, eid, "dsu", 2)
    assert (
        dsu["internal_max_marks"],
        dsu["external_max_marks"],
        dsu["max_marks"],
        dsu["passing_marks"],
    ) == (30, 70, 100, 40)
    # Custom parts: external only.
    lab = add_paper(
        api,
        eid,
        "dbm_lab",
        3,
        internal_max_marks=None,
        internal_passing_marks=None,
        external_max_marks="50",
        external_passing_marks="20",
    )
    assert (lab["internal_max_marks"], lab["max_marks"], lab["passing_marks"]) == (None, 50, 20)
    # Duplicate subject, a subject of another semester, a date outside the examination,
    # times in the wrong order, passing above the maximum.
    dup = api.post(f"/admin/exams/{eid}/papers", "admin.a", {"subject_id": api.id("a.dsu")})
    assert dup.status_code == 409
    other = api.post(f"/admin/exams/{eid}/papers", "admin.a", {"subject_id": api.id("a.ajp")})
    assert other.status_code == 422
    assert "subject_id" in error(other)["details"]
    late = api.post(
        f"/admin/exams/{eid}/papers",
        "admin.a",
        {
            "subject_id": api.id("a.dbm"),
            "exam_date": (TODAY + timedelta(days=30)).isoformat(),
            "start_time": "14:00",
            "end_time": "13:00",
            "passing_marks": "120",
        },
    )
    assert late.status_code == 422
    assert {"exam_date", "end_time", "passing_marks"} <= set(error(late)["details"])
    # Add every remaining subject at once.
    detail = data(api.post(f"/admin/exams/{eid}/papers/add-all", "admin.a"))
    assert detail["added"] == 1
    assert len(detail["papers"]) == 3
    # Scheduling needs a date on every paper.
    undated = api.post(f"/admin/exams/{eid}/schedule", "admin.a")
    assert undated.status_code == 422
    assert error(undated)["code"] == "papers_undated"
    dbm = next(p for p in detail["papers"] if p["subject_code"] == "DBM")
    data(
        api.patch(
            f"/admin/exams/papers/{dbm['id']}",
            "admin.a",
            {"exam_date": (TODAY + timedelta(days=5)).isoformat()},
        )
    )
    scheduled = data(api.post(f"/admin/exams/{eid}/schedule", "admin.a"))
    assert scheduled["status"] == "scheduled"
    assert api.post(f"/admin/exams/{eid}/schedule", "admin.a").status_code == 409
    # Only drafts are deleted; cancelling needs a reason.
    assert api.delete(f"/admin/exams/{eid}", "admin.a").status_code == 409
    assert api.post(f"/admin/exams/{eid}/cancel", "admin.a", {}).status_code == 422
    cancelled = data(
        api.post(f"/admin/exams/{eid}/cancel", "admin.a", {"reason": "Postponed by the board"})
    )
    assert cancelled["status"] == "cancelled"
    assert cancelled["cancel_reason"]
    draft = create_exam(api, name="To delete")
    assert data(api.delete(f"/admin/exams/{draft['id']}", "admin.a")) is None
    assert api.get(f"/admin/exams/{draft['id']}", "admin.a").status_code == 404
    actions = {
        r[0] for r in sql(api, "select action from public.audit_logs where action like 'exam.%%'")
    }
    assert {
        "exam.created",
        "exam.paper_added",
        "exam.papers_added",
        "exam.paper_updated",
        "exam.scheduled",
        "exam.cancelled",
        "exam.deleted",
    } <= actions


@pytest.mark.database
def test_examinations_are_limited_to_admins_of_the_college(api: ApiHarness) -> None:
    exam = create_exam(api)
    for user in ("teacher1", "student1", "parent1"):
        assert api.get("/admin/exams", user).status_code == 403
        assert api.post("/admin/exams", user, {}).status_code == 403
    assert api.get(f"/admin/exams/{exam['id']}", "admin.b").status_code == 404
    assert api.patch(f"/admin/exams/{exam['id']}", "admin.b", {"name": "X"}).status_code == 404
    rows = data(api.get("/admin/exams", "admin.b"))
    assert all(r["id"] != exam["id"] for r in rows)


# ====================================================================== marks entry


@pytest.mark.database
def test_draft_examinations_are_hidden_from_teachers(api: ApiHarness) -> None:
    exam = create_exam(api)
    dsu = add_paper(api, exam["id"], "dsu")
    assert api.get(sheet(dsu["id"], "co3a", api), "teacher1").status_code == 404
    assert data(api.get("/exams/mark-sheets", "teacher1")) == []
    # Administrators see the sheet but cannot enter marks before scheduling.
    view = data(api.get(sheet(dsu["id"], "co3a", api), "admin.a"))
    assert view["mode"] == "read"
    save(
        api, "admin.a", sheet(dsu["id"], "co3a", api), [entry(api, "student1", 10, 10)], expect=409
    )


@pytest.mark.database
def test_marks_validation(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    url = sheet(ctx["dsu"]["id"], "co3a", api)
    err = save(
        api,
        "teacher1",
        url,
        [
            entry(api, "student1", 31, 71),
            entry(api, "student2", "-1", "12.345", remarks="x" * 501),
        ],
        expect=422,
    )
    details = err["details"]
    assert details["entries.0.internal_marks"] == ["Cannot be more than the maximum of 30."]
    assert details["entries.0.external_marks"] == ["Cannot be more than the maximum of 70."]
    assert details["entries.1.internal_marks"] == ["Marks cannot be negative."]
    assert details["entries.1.external_marks"] == ["Use at most two decimal places."]
    assert "entries.1.remarks" in details
    err = save(
        api,
        "teacher1",
        url,
        [
            entry(api, "student1", 20, None, internal_absent=True),
            entry(api, "student3", 10, 10),
            {"student_id": api.id("student2.student"), "grace": 5},
        ],
        expect=422,
    )
    assert err["details"]["entries.0.internal_marks"] == [
        "Leave the marks empty for an absent student."
    ]
    assert err["details"]["entries.1.student_id"] == ["This student is not on this class's sheet."]
    assert err["details"]["entries.2.grace"] == ["Unknown field."]
    dup = save(
        api,
        "teacher1",
        url,
        [entry(api, "student1", 1, 1), entry(api, "student1", 2, 2)],
        expect=422,
    )
    assert "entries.1.student_id" in dup["details"]
    assert save(api, "teacher1", url, [], expect=422)["details"]["entries"]
    # A part the paper does not have.
    lab_exam = create_exam(api, code="unit_test", name="Unit test 2")
    unit = add_paper(api, lab_exam["id"], "dsu")
    data(api.post(f"/admin/exams/{lab_exam['id']}/schedule", "admin.a"))
    bad = save(
        api, "teacher1", sheet(unit["id"], "co3a", api), [entry(api, "student1", 15, 5)], expect=422
    )
    assert bad["details"]["entries.0.external_marks"] == ["This paper has no external part."]
    # Nothing was written by the refused requests.
    assert sql(api, "select count(*) from public.marks")[0][0] == 0
    # The database refuses marks above the maximum even without the API.
    with pytest.raises(psycopg.errors.CheckViolation):
        sql(
            api,
            "insert into public.marks (institution_id, examination_subject_id, student_id,"
            " internal_marks) values (%s, %s, %s, 31)",
            (api.id("inst_a"), ctx["dsu"]["id"], api.id("student1.student")),
        )


@pytest.mark.database
def test_teachers_enter_marks_only_for_assigned_subjects_and_students(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    dsu, dbm = ctx["dsu"]["id"], ctx["dbm"]["id"]
    view = save(
        api,
        "teacher1",
        sheet(dsu, "co3a", api),
        [entry(api, "student1", 25, 60), entry(api, "student2", 12.5, None)],
    )
    assert view["saved"] == 2
    assert view["mode"] == "entry"
    students = {s["full_name"]: s for s in view["students"]}
    assert students["Demo Student One"]["total"] == 85
    assert students["Demo Student One"]["passed"]
    assert students["Demo Student Two"]["complete"] is False
    # Not teaching DSU in CO3-B, not teaching anything for teacher3, other college.
    assert api.get(sheet(dsu, "co3b", api), "teacher1").status_code == 404
    save(api, "teacher1", sheet(dsu, "co3b", api), [entry(api, "student3", 1, 1)], expect=404)
    save(api, "teacher2", sheet(dsu, "co3a", api), [entry(api, "student1", 1, 1)], expect=404)
    save(api, "teacher3", sheet(dsu, "co3a", api), [entry(api, "student1", 1, 1)], expect=404)
    save(api, "teacher.b", sheet(dsu, "co3a", api), [entry(api, "student1", 1, 1)], expect=404)
    # The class teacher of CO3-A may read the DBM sheet but not change it.
    read = data(api.get(sheet(dbm, "co3a", api), "teacher1"))
    assert read["mode"] == "read"
    assert "subject teacher" in read["read_only_reason"]
    save(api, "teacher1", sheet(dbm, "co3a", api), [entry(api, "student1", 1, 1)], expect=403)
    # Students and parents never reach the staff endpoints.
    for user in ("student1", "parent1"):
        assert api.get(sheet(dsu, "co3a", api), user).status_code == 403
        save(api, user, sheet(dsu, "co3a", api), [entry(api, "student1", 1, 1)], expect=403)
    # The teacher's list shows only their sheets.
    sheets = data(api.get("/exams/mark-sheets", "teacher1"))
    assert [(s["subject_code"], s["division_id"]) for s in sheets] == [("DSU", api.id("a.co3a"))]
    assert len(sheets) == 1
    assert sheets[0]["entered"] == 1
    assert sheets[0]["students"] == 2
    assert len(data(api.get("/exams/mark-sheets", "admin.a"))) == 4


@pytest.mark.database
def test_submit_reopen_and_correct_with_authorization(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    url = sheet(ctx["dsu"]["id"], "co3a", api)
    save(api, "teacher1", url, [entry(api, "student1", 25, 60)])
    incomplete = api.post(url + "/submit", "teacher1")
    assert incomplete.status_code == 422
    assert error(incomplete)["code"] == "marks_incomplete"
    # The teacher edits freely before submitting.
    save(
        api,
        "teacher1",
        url,
        [
            entry(api, "student1", 26, 60),
            entry(api, "student2", internal_absent=True, external_absent=True),
        ],
    )
    submitted = data(api.post(url + "/submit", "teacher1"))
    assert submitted["sheet"]["status"] == "submitted"
    assert submitted["mode"] == "read"
    assert api.post(url + "/submit", "teacher1").status_code == 409
    # After submission: the teacher is locked out, the admin corrects with a reason.
    locked = save(api, "teacher1", url, [entry(api, "student1", 27, 60)], expect=409)
    assert locked["code"] == "sheet_locked"
    no_reason = save(api, "admin.a", url, [entry(api, "student1", 27, 60)], expect=422)
    assert "reason" in no_reason["details"]
    partial = save(
        api,
        "admin.a",
        url,
        [entry(api, "student1", 27, None)],
        reason="Recounted the paper",
        expect=422,
    )
    assert "entries.0.student_id" in partial["details"]
    corrected = save(
        api, "admin.a", url, [entry(api, "student1", 27, 60)], reason="Recounted the paper"
    )
    assert corrected["mode"] == "correction"
    assert corrected["saved"] == 1
    # Reopen returns the sheet to the teacher; only admins, with a reason.
    assert api.post(url + "/reopen", "teacher1", {"reason": "please"}).status_code == 403
    assert api.post(url + "/reopen", "admin.a", {}).status_code == 422
    reopened = data(api.post(url + "/reopen", "admin.a", {"reason": "Teacher asked to fix"}))
    assert reopened["sheet"]["status"] == "draft"
    assert reopened["sheet"]["reopen_count"] == 1
    save(api, "teacher1", url, [entry(api, "student1", 28, 60)])
    history = data(api.get(url + "/history", "teacher1"))
    stages = [(h["stage"], h["new_internal_marks"]) for h in history]
    assert stages[0] == ("entry", 28)
    assert ("correction", 27) in stages
    correction = next(h for h in history if h["stage"] == "correction")
    assert correction["reason"] == "Recounted the paper"
    assert correction["old_internal_marks"] == 26
    actions = [
        r[0]
        for r in sql(
            api,
            "select action from public.audit_logs where action like 'marks.%%'",
        )
    ]
    assert {"marks.saved", "marks.submitted", "marks.corrected", "marks.reopened"} <= set(actions)
    # History is append-only.
    with pytest.raises(psycopg.Error):
        sql(api, "update public.mark_changes set reason = 'edited'")


# ====================================================================== publication


@pytest.mark.database
def test_results_and_publication(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    eid = ctx["id"]
    enter_all(api, ctx, submit=False)
    # Not ready while sheets are drafts.
    not_ready = api.post(f"/admin/exams/{eid}/publish", "admin.a")
    assert not_ready.status_code == 422
    assert error(not_ready)["code"] == "results_not_ready"
    enter_all(api, ctx, submit=True)
    preview = data(api.get(f"/admin/exams/{eid}/results", "admin.a"))
    assert preview["readiness"]["ready"]
    results = {s["full_name"]: s for s in preview["students"]}
    one, two, three = (results[f"Demo Student {n}"] for n in ("One", "Two", "Three"))
    assert (one["total_obtained"], one["percentage"], one["grade"], one["result"]) == (
        155,
        77.5,
        "Distinction",
        "pass",
    )
    assert (two["percentage"], two["grade"], two["result"]) == (65, "Fail", "fail")
    dsu_two = next(s for s in two["subjects"] if s["subject_code"] == "DSU")
    assert dsu_two["failed_parts"] == ["internal"]
    assert not dsu_two["passed"]
    assert (three["percentage"], three["result"]) == (27.5, "fail")
    assert preview["statistics"]["passed"] == 1
    assert preview["statistics"]["failed"] == 2
    # Nothing has been sent for unpublished results.
    assert exam_notifications(api) == 0
    published = data(api.post(f"/admin/exams/{eid}/publish", "admin.a"))
    assert published["status"] == "published"
    assert published["result_version"] == 1
    publication = published["publication"]
    assert publication["notifications"] == expected_recipients(
        api, ["student1", "student2", "student3"]
    )
    assert exam_notifications(api) == publication["notifications"]
    assert len(published["publications"]) == 1
    assert api.post(f"/admin/exams/{eid}/publish", "admin.a").status_code == 409
    reports = sql(
        api,
        "select student_id::text, percentage, grade, result from"
        " public.academic_reports where examination_id = %s",
        (eid,),
    )
    assert len(reports) == 3
    assert (D("77.50"), "Distinction", "pass") in [r[1:] for r in reports]
    # Personalised messages, to the student and each guardian who receives them.
    bodies = [
        r[0]
        for r in sql(
            api,
            "select n.body from public.notifications n"
            " join public.notification_recipients r"
            " on r.notification_id = n.id"
            " where n.category = 'exam' and r.parent_id = %s",
            (api.id("parent1.parent"),),
        )
    ]
    assert any(
        "Demo Student One's result" in b and "Passed, 77.5% (Distinction)" in b for b in bodies
    )
    assert any("Demo Student Three's result" in b and "Not passed" in b for b in bodies)
    student_body = sql(
        api,
        "select n.body from public.notifications n join"
        " public.notification_recipients r on r.notification_id = n.id"
        " where r.profile_id = %s",
        (api.id("student1"),),
    )
    assert student_body
    assert "your result" in student_body[0][0]
    # The scheme is now locked and papers are frozen.
    scheme = published["grading_scheme_id"]
    locked = api.patch(
        f"/admin/exams/grading-schemes/{scheme}",
        "admin.a",
        {"bands": calc.GRADING_PRESETS[1]["bands"]},
    )
    assert locked.status_code == 409
    assert (
        api.patch(
            f"/admin/exams/papers/{ctx['dsu']['id']}", "admin.a", {"venue": "Hall 2"}
        ).status_code
        == 409
    )
    assert (
        api.post(f"/admin/exams/{eid}/cancel", "admin.a", {"reason": "Too late"}).status_code == 409
    )
    audit = sql(
        api, "select metadata from public.audit_logs where action = 'exam.results_published'"
    )
    assert audit
    assert audit[0][0]["version"] == 1


@pytest.mark.database
def test_only_college_admins_publish(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    enter_all(api, ctx)
    url = f"/admin/exams/{ctx['id']}/publish"
    for user in ("teacher1", "teacher2", "student1", "parent1"):
        assert api.post(url, user).status_code == 403
    # marks.publish cannot be granted to a teacher: a stored grant is ignored.
    sql(
        api,
        "insert into public.profile_permissions (institution_id, profile_id, permission,"
        " granted_by) values (%s, %s, 'marks.publish', %s)",
        (api.id("inst_a"), api.id("teacher1"), api.id("admin.a")),
    )
    assert api.post(url, "teacher1").status_code == 403
    assert api.post(url, "admin.b").status_code == 404
    assert api.get(f"/admin/exams/{ctx['id']}/results", "teacher1").status_code == 403
    assert exam_notifications(api) == 0
    assert data(api.post(url, "admin.a"))["status"] == "published"


@pytest.mark.database
def test_correction_after_publication_revises_and_notifies(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    enter_all(api, ctx)
    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    first = exam_notifications(api)
    url = sheet(ctx["dsu"]["id"], "co3a", api)
    # Teachers cannot change published marks.
    assert save(api, "teacher1", url, [entry(api, "student2", 12, 60)], expect=409)
    assert save(api, "admin.a", url, [entry(api, "student2", 12, 60)], expect=422)
    view = save(
        api,
        "admin.a",
        url,
        [entry(api, "student2", 12, 60)],
        reason="Internal marks were mis-entered",
    )
    assert view["mode"] == "post_publication"
    revision = view["revision"]
    assert revision["version"] == 2
    assert revision["action"] == "revised"
    assert revision["affected"] == 1
    assert revision["notifications"] == expected_recipients(api, ["student2"])
    assert exam_notifications(api) == first + revision["notifications"]
    titles = {
        r[0]
        for r in sql(
            api,
            "select title from public.notifications where template_code = 'exam_result_revised'",
        )
    }
    assert titles == {"Revised result: Term End December"}
    report = sql(
        api,
        "select ar.result, ar.grade, rp.version from public.academic_reports ar"
        " join public.result_publications rp on rp.id = ar.publication_id"
        " where ar.student_id = %s",
        (api.id("student2.student"),),
    )
    assert report == [("pass", "First Class", 2)]  # 132/200 = 66%
    history = data(api.get(f"/admin/exams/{ctx['id']}/publications", "admin.a"))
    assert [h["version"] for h in history] == [2, 1]
    assert history[0]["reason"] == "Internal marks were mis-entered"
    assert history[0]["affected"][0]["full_name"] == "Demo Student Two"
    assert (
        sql(api, "select stage from public.mark_changes order by changed_at desc limit 1")[0][0]
        == "post_publication"
    )
    with pytest.raises(psycopg.Error):
        sql(api, "delete from public.result_publications")
    assert "exam.results_revised" in {
        r[0] for r in sql(api, "select action from public.audit_logs")
    }


# ====================================================================== families


@pytest.mark.database
def test_unpublished_results_stay_private(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    enter_all(api, ctx)
    s1 = api.id("student1.student")
    url = f"/results/students/{s1}/exams/{ctx['id']}"
    for user in ("student1", "parent1", "parent2"):
        response = api.get(url, user)
        assert response.status_code == 404, user
        listing = data(api.get(f"/results/students/{s1}", user))
        assert listing["results"] == []
        # The timetable of a scheduled examination is shown, never marks.
        upcoming = listing["upcoming"]
        assert [u["name"] for u in upcoming] == ["Term End December"]
        assert set(upcoming[0]["papers"][0]) == {
            "subject_code",
            "subject_name",
            "exam_date",
            "start_time",
            "end_time",
            "venue",
            "max_marks",
            "internal_max_marks",
            "external_max_marks",
        }
    # A draft examination is not even in the timetable.
    create_exam(api, name="Hidden draft")
    names = [u["name"] for u in data(api.get(f"/results/students/{s1}", "student1"))["upcoming"]]
    assert "Hidden draft" not in names
    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    result = data(api.get(url, "parent1"))
    assert result["percentage"] == 77.5
    assert result["grade"] == "Distinction"
    subjects = {s["subject_code"]: s for s in result["detail"]["subjects"]}
    assert subjects["DSU"]["internal_marks"] == 25
    assert subjects["DSU"]["external_marks"] == 60
    assert data(api.get(f"/results/students/{s1}", "student1"))["upcoming"] == []


@pytest.mark.database
def test_parent_and_student_result_isolation(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    enter_all(api, ctx)
    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    s1, s3 = api.id("student1.student"), api.id("student3.student")
    overview = data(api.get("/results/overview", "parent1"))
    assert {o["full_name"] for o in overview} == {"Demo Student One", "Demo Student Three"}
    assert {o["full_name"] for o in data(api.get("/results/overview", "parent2"))} == {
        "Demo Student One"
    }
    assert [o["full_name"] for o in data(api.get("/results/overview", "student3"))] == [
        "Demo Student Three"
    ]
    for user, student in (
        ("parent2", s3),
        ("student1", s3),
        ("student3", s1),
        ("parent.b", s1),
        ("student.b", s1),
    ):
        assert api.get(f"/results/students/{student}", user).status_code == 404, user
        assert api.get(f"/results/students/{student}/exams/{ctx['id']}", user).status_code == 404
        assert api.get(f"/results/students/{student}/progress", user).status_code == 404
    assert data(api.get(f"/results/students/{s3}", "student3"))["results"][0]["result"] == "fail"
    # Staff use the staff endpoints, not the portal ones.
    assert api.get("/results/overview", "teacher1").status_code == 403


# ====================================================================== reports


@pytest.mark.database
def test_subject_and_result_sheet_reports(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    enter_all(api, ctx)
    dsu = ctx["dsu"]["id"]
    report = data(api.get(f"/exams/reports/subject?examination_subject_id={dsu}", "admin.a"))
    stats = report["statistics"]
    assert (stats["students"], stats["passed"], stats["failed"]) == (3, 1, 2)
    assert (stats["highest"], stats["lowest"], stats["average"]) == (85, 15, 56.67)
    assert "Provisional" in report["table"]["subtitle"][-1]
    csv = api.get(f"/exams/reports/subject?examination_subject_id={dsu}&format=csv", "admin.a")
    assert csv.status_code == 200
    assert "text/csv" in csv.content_type
    text = csv.data.decode("utf-8-sig")
    assert "Demo Student Three" in text
    assert "AB" in text
    pdf = api.get(f"/exams/reports/subject?examination_subject_id={dsu}&format=pdf", "admin.a")
    assert pdf.status_code == 200
    assert pdf.data.startswith(b"%PDF")
    # A teacher sees only their divisions.
    mine = data(api.get(f"/exams/reports/subject?examination_subject_id={dsu}", "teacher1"))
    assert {s["full_name"] for s in mine["students"]} == {"Demo Student One", "Demo Student Two"}
    assert (
        api.get(f"/exams/reports/subject?examination_subject_id={dsu}", "teacher2").status_code
        == 404
    )
    assert (
        api.get(f"/exams/reports/subject?examination_subject_id={dsu}", "admin.b").status_code
        == 404
    )
    sheet_report = data(
        api.get(f"/exams/reports/result-sheet?examination_id={ctx['id']}", "admin.a")
    )
    assert sheet_report["table"]["columns"][4:6] == ["DSU", "DBM"]
    assert len(sheet_report["students"]) == 3
    co3a = api.id("a.co3a")
    teacher_view = data(
        api.get(
            f"/exams/reports/result-sheet?examination_id={ctx['id']}&division_id={co3a}", "teacher1"
        )
    )
    assert len(teacher_view["students"]) == 2
    assert (
        api.get(
            f"/exams/reports/result-sheet?examination_id={ctx['id']}&division_id={co3a}", "teacher2"
        ).status_code
        == 404
    )
    assert (
        api.get(f"/exams/reports/result-sheet?examination_id={ctx['id']}", "teacher1").status_code
        == 422
    )


@pytest.mark.database
def test_report_options_follow_teacher_scope(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    create_exam(api, "unit_test", name="Draft Test")  # drafts never appear
    co3a, co3b = api.id("a.co3a"), api.id("a.co3b")

    def options(user: str) -> tuple[set[tuple[str, str]], list[dict[str, Any]]]:
        body = data(api.get("/exams/reports/options", user))
        papers = {(p["subject_code"], p["division_id"]) for p in body["papers"]}
        return papers, body["examinations"]

    papers, exams = options("admin.a")
    assert papers == {("DSU", co3a), ("DSU", co3b), ("DBM", co3a), ("DBM", co3b)}
    assert [e["examination_id"] for e in exams] == [ctx["id"]]
    assert {d["id"] for d in exams[0]["divisions"]} == {co3a, co3b}
    # teacher1 teaches DSU in CO3-A and is its class teacher: every CO3-A paper.
    papers, exams = options("teacher1")
    assert papers == {("DSU", co3a), ("DBM", co3a)}
    assert [d["id"] for d in exams[0]["divisions"]] == [co3a]
    # teacher2 teaches DBM in CO3-B and is nobody's class teacher.
    papers, exams = options("teacher2")
    assert papers == {("DBM", co3b)}
    assert exams == []
    assert options("teacher3") == (set(), [])
    assert options("admin.b") == (set(), [])
    assert api.get("/exams/reports/options", "student1").status_code == 403


@pytest.mark.database
def test_progress_reports(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    enter_all(api, ctx)
    s1 = api.id("student1.student")
    assert data(api.get(f"/results/students/{s1}/progress", "parent1"))["examinations"] == []
    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    progress = data(api.get(f"/results/students/{s1}/progress", "parent1"))
    assert progress["average_percentage"] == 77.5
    assert progress["passed_count"] == 1
    assert [s["subject_code"] for s in progress["subjects"]] == ["DBM", "DSU"]
    pdf = api.get(f"/results/students/{s1}/progress?format=pdf", "student1")
    assert pdf.status_code == 200
    assert pdf.data.startswith(b"%PDF")
    csv = api.get(f"/results/students/{s1}/progress?format=csv", "parent1")
    assert "Term End December" in csv.data.decode("utf-8-sig")
    staff = data(api.get(f"/exams/reports/progress/{s1}", "teacher1"))
    assert staff["average_percentage"] == 77.5
    assert (
        api.get(f"/exams/reports/progress/{api.id('student3.student')}", "teacher1").status_code
        == 404
    )
    assert api.get(f"/exams/reports/progress/{s1}", "admin.b").status_code == 404
