"""Phase 3: student import from CSV / Excel with row-level validation."""

from __future__ import annotations

import io
from typing import Any

import pytest

from tests.support.api import ApiHarness

pytestmark = pytest.mark.database

HEADER = (
    "enrollment_no,full_name,course_code,date_of_birth,gender,email,phone,"
    "division_code,roll_no,guardian_name,guardian_phone,guardian_relationship"
)
GOOD_ROWS = [
    "2502001,Asha Pawar,CO-DIP,2008-01-05,female,asha@educonnect.test,9876500001,"
    "A-CO3B,5,Ramesh Pawar,9876511111,father",
    "2502002,Rohan Shinde,co-dip,12/02/2008,male,,,A-CO3B,6,Ramesh Pawar,9876511111,guardian",
    "2502003,Sana Shaikh,CO-DIP,,,,,,,,,",
]


def csv_bytes(*rows: str, header: str = HEADER) -> bytes:
    return ("\n".join([header, *rows]) + "\n").encode("utf-8")


def preview(api: ApiHarness, content: bytes, name: str = "students.csv") -> Any:
    return api.upload("/admin/imports/students/preview", "admin.a", name, content)


def commit(api: ApiHarness, content: bytes, name: str = "students.csv", **form: str) -> Any:
    return api.upload("/admin/imports/students/commit", "admin.a", name, content, **form)


def student_count(api: ApiHarness) -> int:
    with api.db.connect() as conn:
        row = conn.execute(
            "select count(*) from public.students where institution_id = %s",
            (api.id("inst_a"),),
        ).fetchone()
    assert row is not None
    return int(row[0])


def test_valid_file_previews_without_writing(api: ApiHarness) -> None:
    before = student_count(api)
    report = preview(api, csv_bytes(*GOOD_ROWS)).get_json()["data"]
    assert report["total_rows"] == 3
    assert report["valid_rows"] == 3
    assert report["errors"] == []
    assert report["preview"][1]["roll_no"] == 6
    assert student_count(api) == before


def test_commit_imports_students_enrollments_and_guardians(api: ApiHarness) -> None:
    response = commit(api, csv_bytes(*GOOD_ROWS))
    assert response.status_code == 201, response.get_json()
    summary = response.get_json()["data"]
    assert summary["imported"] == 3
    assert summary["enrolled"] == 2
    assert summary["parents_created"] == 1  # the same guardian is reused for row 3
    assert summary["guardians_linked"] == 2
    roster = api.get(f"/divisions/{api.id('a.co3b')}/students", "admin.a").get_json()["data"]
    assert {s["full_name"] for s in roster["students"]} >= {"Asha Pawar", "Rohan Shinde"}
    with api.db.connect() as conn:
        dob = conn.execute(
            "select date_of_birth::text from public.students where enrollment_no = '2502002'"
        ).fetchone()
        audit = conn.execute(
            "select metadata->>'imported' from public.audit_logs where action = 'students.imported'"
        ).fetchone()
    assert dob == ("2008-02-12",)  # DD/MM/YYYY understood
    assert audit == ("3",)
    # Importing the same file again: every row is now a duplicate.
    again = commit(api, csv_bytes(*GOOD_ROWS))
    assert again.status_code == 422
    columns = {e["column"] for e in again.get_json()["error"]["details"]["errors"]}
    assert "enrollment_no" in columns


def test_row_level_errors(api: ApiHarness) -> None:
    rows = [
        ",No Number,CO-DIP,,,,,,,,,",  # row 2: enrollment missing
        "2502010,Bad Course,XX-DIP,,,,,,,,,",  # row 3: unknown course
        "2501001,Existing Number,CO-DIP,,,,,,,,,",  # row 4: already in the database
        "2502011,Bad Date,CO-DIP,31-31-2008,,,,,,,,",  # row 5
        "2502012,Bad Gender,CO-DIP,,robot,,,,,,,",  # row 6
        "2502013,Wrong Division,CO-DIP,,,,,B-CO3A,1,,,",  # row 7: other college's division
        "2502014,Taken Roll,CO-DIP,,,,,A-CO3A,1,,,",  # row 8: roll 1 taken by student1
        "2502015,Bad Guardian,CO-DIP,,,,,,,Someone,12345,uncle",  # row 9
        "2502016,Dup In File,CO-DIP,,,,,,,,,",  # row 10
        "2502016,Dup In File Again,CO-DIP,,,,,,,,,",  # row 11
        "2502017,Bad Email,CO-DIP,,,not-an-email,,,,,,",  # row 12
    ]
    report = preview(api, csv_bytes(*rows)).get_json()["data"]
    found = {(e["row"], e["column"]) for e in report["errors"]}
    expected = {
        (2, "enrollment_no"),
        (3, "course_code"),
        (4, "enrollment_no"),
        (5, "date_of_birth"),
        (6, "gender"),
        (7, "division_code"),
        (8, "roll_no"),
        (9, "guardian_phone"),
        (9, "guardian_relationship"),
        (11, "enrollment_no"),
        (12, "email"),
    }
    assert expected <= found, sorted(found)
    assert report["valid_rows"] == 1  # only row 10 is clean
    assert report["error_rows"] == 10
    messages = {(e["row"], e["column"]): e["message"] for e in report["errors"]}
    assert "Row 10" in messages[(11, "enrollment_no")]


def test_all_or_nothing_imports_nothing_when_a_row_fails(api: ApiHarness) -> None:
    before = student_count(api)
    response = commit(api, csv_bytes(GOOD_ROWS[0], "2502020,Bad,NOPE,,,,,,,,,"))
    assert response.status_code == 422
    assert response.get_json()["error"]["code"] == "import_invalid"
    assert student_count(api) == before


def test_valid_only_mode_skips_bad_rows(api: ApiHarness) -> None:
    before = student_count(api)
    response = commit(api, csv_bytes(GOOD_ROWS[2], "2502020,Bad,NOPE,,,,,,,,,"), mode="valid_only")
    assert response.status_code == 201
    summary = response.get_json()["data"]
    assert summary["imported"] == 1
    assert summary["skipped"] == 1
    assert summary["errors"][0]["row"] == 3
    assert student_count(api) == before + 1


def test_possible_duplicates_need_confirmation(api: ApiHarness) -> None:
    api.patch(
        f"/admin/students/{api.id('student2.student')}",
        "admin.a",
        {"date_of_birth": "2008-06-01"},
    )
    content = csv_bytes("2502030,Demo Student Two,CO-DIP,2008-06-01,,,,,,,,")
    report = preview(api, content).get_json()["data"]
    assert report["errors"] == []
    assert report["warnings"][0]["matches"][0]["enrollment_no"] == "2501002"
    refused = commit(api, content)
    assert refused.status_code == 409
    assert refused.get_json()["error"]["code"] == "import_needs_confirmation"
    accepted = commit(api, content, confirm_warnings="true")
    assert accepted.status_code == 201


def test_missing_required_columns(api: ApiHarness) -> None:
    content = csv_bytes("2502040,Someone", header="enrollment_no,full_name")
    report = preview(api, content).get_json()["data"]
    assert report["missing_columns"] == ["course_code"]
    assert report["valid_rows"] == 0
    assert commit(api, content).status_code == 422


def test_unknown_columns_are_reported_not_imported(api: ApiHarness) -> None:
    content = csv_bytes(
        "2502041,Someone,CO-DIP,secret", header="enrollment_no,full_name,course_code,password"
    )
    report = preview(api, content).get_json()["data"]
    assert report["unknown_columns"] == ["password"]
    assert report["valid_rows"] == 1


def test_semicolon_separated_and_header_variants(api: ApiHarness) -> None:
    content = b"Enrollment No;Full Name;Course Code\n2502050;Leena Kadam;CO-DIP\n"
    report = preview(api, content).get_json()["data"]
    assert report["valid_rows"] == 1


def test_excel_files_are_read(api: ApiHarness) -> None:
    from datetime import datetime

    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(["enrollment_no", "full_name", "course_code", "date_of_birth", "phone"])
    sheet.append([2502060, "Excel Student", "CO-DIP", datetime(2008, 4, 9), 9876500060])
    buffer = io.BytesIO()
    workbook.save(buffer)
    report = preview(api, buffer.getvalue(), "students.xlsx").get_json()["data"]
    assert report["errors"] == [], report["errors"]
    assert report["preview"][0]["enrollment_no"] == "2502060"  # not "2502060.0"
    response = commit(api, buffer.getvalue(), "students.xlsx")
    assert response.status_code == 201
    with api.db.connect() as conn:
        row = conn.execute(
            "select date_of_birth::text, phone from public.students where enrollment_no = '2502060'"
        ).fetchone()
    assert row == ("2008-04-09", "+919876500060")


@pytest.mark.parametrize(
    ("name", "content", "fragment"),
    [
        ("students.txt", b"a,b", ".csv or .xlsx"),
        ("students.csv", b"", "empty"),
        ("students.csv", "enrollment_no\n".encode("utf-16"), "UTF-8"),
        ("students.xlsx", b"not really excel", "Excel"),
    ],
)
def test_unreadable_files_are_refused(
    api: ApiHarness, name: str, content: bytes, fragment: str
) -> None:
    response = preview(api, content, name)
    assert response.status_code == 422
    assert fragment in response.get_json()["error"]["message"]


def test_too_many_rows(api: ApiHarness) -> None:
    rows = [f"26{i:05d},Student {i},CO-DIP" for i in range(2001)]
    response = preview(api, csv_bytes(*rows, header="enrollment_no,full_name,course_code"))
    assert response.status_code == 422


def test_file_is_required_and_role_checked(api: ApiHarness) -> None:
    response = api.post("/admin/imports/students/preview", "admin.a")
    assert response.status_code == 422
    teacher = api.upload(
        "/admin/imports/students/preview", "teacher1", "students.csv", csv_bytes(*GOOD_ROWS)
    )
    assert teacher.status_code == 403


def test_template_download(api: ApiHarness) -> None:
    response = api.get("/admin/imports/students/template", "admin.a")
    assert response.status_code == 200
    assert response.mimetype == "text/csv"
    assert response.get_data(as_text=True).startswith("enrollment_no,full_name,course_code")
