"""Bulk student import from CSV or Excel (.xlsx).

Two calls with the same file:

1. preview  - parse and validate every row; nothing is written. Returns row-level
              errors (row number, column, message), warnings (possible duplicates)
              and a preview of the cleaned rows.
2. commit   - parse and validate again (the file is never trusted between calls),
              then import inside ONE transaction:
                mode=all_or_nothing (default): any error -> nothing is imported (422)
                mode=valid_only: rows with errors are skipped, the rest imported
              Possible duplicates (same name and birth date as an existing student
              or another row) need confirm_warnings=true.

Per row it creates the student, optionally enrolls them (division_code + roll_no) and
optionally creates or reuses a guardian (same phone and name, or same email) and links
them. Portal logins are not created by import: give access per person afterwards, so
nobody receives an email because of a typo in a spreadsheet.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, institution_scope, serialise
from services.student_admin_service import RELATIONSHIPS, clean_student
from utils.errors import ApiError, ValidationError
from utils.validation import Errors, normalise_phone

MAX_ROWS = 2000
MAX_BYTES = 2 * 1024 * 1024

COLUMNS: list[dict[str, Any]] = [
    {"name": "enrollment_no", "required": True, "help": "Unique enrollment number, e.g. 2501001"},
    {"name": "full_name", "required": True, "help": "Student's full name"},
    {"name": "course_code", "required": True, "help": "Code of an existing course, e.g. CO-DIP"},
    {"name": "date_of_birth", "required": False, "help": "YYYY-MM-DD or DD/MM/YYYY"},
    {"name": "gender", "required": False, "help": "female, male, other or undisclosed"},
    {"name": "email", "required": False, "help": "Student's email"},
    {"name": "phone", "required": False, "help": "10-digit mobile or +country number"},
    {"name": "address", "required": False, "help": "Postal address"},
    {"name": "admission_year", "required": False, "help": "e.g. 2025"},
    {"name": "division_code", "required": False, "help": "Code of a division to enroll in"},
    {"name": "roll_no", "required": False, "help": "Roll number in that division"},
    {"name": "guardian_name", "required": False, "help": "Parent or guardian name"},
    {"name": "guardian_phone", "required": False, "help": "Guardian's mobile number"},
    {"name": "guardian_relationship", "required": False, "help": ", ".join(RELATIONSHIPS)},
    {"name": "guardian_email", "required": False, "help": "Guardian's email"},
]
COLUMN_NAMES = [c["name"] for c in COLUMNS]
REQUIRED = [c["name"] for c in COLUMNS if c["required"]]
# Errors from the shared student validator, reported against the spreadsheet column.
FIELD_TO_COLUMN = {"course_id": "course_code"}


@dataclass
class RowResult:
    number: int  # spreadsheet row number (header is row 1)
    raw: dict[str, str]
    values: dict[str, Any] = field(default_factory=dict)
    errors: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[dict[str, Any]] = field(default_factory=list)

    def error(self, column: str, message: str) -> None:
        self.errors.append({"row": self.number, "column": column, "message": message})


@dataclass
class Parsed:
    file_name: str
    header: list[str]
    rows: list[RowResult]
    missing_columns: list[str]
    unknown_columns: list[str]


# -------------------------------------------------------------------- parsing


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _normalise_header(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")


def _read_csv(data: bytes) -> list[list[str]]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValidationError(
            "The file is not UTF-8 text. In Excel choose 'CSV UTF-8' when saving.",
            code="invalid_file",
        ) from exc
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel  # type: ignore[assignment]
    return [[c.strip() for c in row] for row in csv.reader(io.StringIO(text), dialect)]


def _read_xlsx(data: bytes) -> list[list[str]]:
    try:
        from openpyxl import load_workbook  # defusedxml is used automatically when installed

        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:
        raise ValidationError(
            "The Excel file could not be read. Save it as .xlsx and try again.",
            code="invalid_file",
        ) from exc
    try:
        sheet = workbook.worksheets[0]
        rows: list[list[str]] = []
        for row in sheet.iter_rows(values_only=True):
            rows.append([_cell(v) for v in row])
            if len(rows) > MAX_ROWS + 1:
                break
        return rows
    finally:
        workbook.close()


def parse(file_name: str, data: bytes) -> Parsed:
    if not data:
        raise ValidationError("The file is empty.", code="invalid_file")
    if len(data) > MAX_BYTES:
        raise ValidationError("The file is larger than 2 MB.", code="invalid_file")
    lower = file_name.lower()
    if lower.endswith(".csv"):
        table = _read_csv(data)
    elif lower.endswith(".xlsx"):
        table = _read_xlsx(data)
    else:
        raise ValidationError("Upload a .csv or .xlsx file.", code="invalid_file")

    while table and not any(table[-1]):
        table.pop()
    if not table:
        raise ValidationError("The file has no rows.", code="invalid_file")
    header = [_normalise_header(h) for h in table[0]]
    missing = [c for c in REQUIRED if c not in header]
    unknown = [h for h in header if h and h not in COLUMN_NAMES]
    body = table[1:]
    if len(body) > MAX_ROWS:
        raise ValidationError(
            f"The file has more than {MAX_ROWS} rows. Split it into smaller files.",
            code="invalid_file",
        )
    rows: list[RowResult] = []
    for index, cells in enumerate(body, start=2):
        if not any(cells):
            continue  # blank line
        raw = {
            name: (cells[i] if i < len(cells) else "")
            for i, name in enumerate(header)
            if name in COLUMN_NAMES
        }
        rows.append(RowResult(number=index, raw=raw))
    return Parsed(file_name, header, rows, missing, unknown)


# ----------------------------------------------------------------- validation

_DATE_FORMATS = ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y")


def _parse_date(text: str) -> str | None:
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            continue
    return None


@dataclass
class Lookups:
    courses: dict[str, dict[str, Any]]
    divisions: dict[str, dict[str, Any]]
    taken_rolls: set[tuple[str, int]]


def _lookups(conn: psycopg.Connection, institution: str) -> Lookups:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select id::text as id, code, name from public.courses "
            "where institution_id = %s and deleted_at is null",
            (institution,),
        )
        courses = {r["code"].upper(): r for r in cur.fetchall()}
        cur.execute(
            """
            select d.id::text as id, d.code, d.semester_id::text as semester_id,
                   s.course_id::text as course_id
            from public.divisions d join public.semesters s on s.id = d.semester_id
            where d.institution_id = %s and d.deleted_at is null
            """,
            (institution,),
        )
        divisions = {r["code"].upper(): r for r in cur.fetchall()}
        cur.execute(
            "select division_id::text, roll_no from public.student_enrollments "
            "where institution_id = %s",
            (institution,),
        )
        taken = {(r["division_id"], int(r["roll_no"])) for r in cur.fetchall()}
    return Lookups(courses, divisions, taken)


def validate(conn: psycopg.Connection, institution: str, parsed: Parsed) -> None:
    """Fill values/errors/warnings of every row (reads the database, writes nothing)."""
    from services.student_admin_service import duplicate_problems

    lookups = _lookups(conn, institution)
    seen_enrollment: dict[str, int] = {}
    seen_email: dict[str, int] = {}
    seen_person: dict[tuple[str, str], int] = {}
    seen_roll: dict[tuple[str, int], int] = {}

    for row in parsed.rows:
        raw = row.raw
        body: dict[str, Any] = {
            "enrollment_no": raw.get("enrollment_no", ""),
            "full_name": raw.get("full_name", ""),
            "email": raw.get("email", ""),
            "phone": raw.get("phone", ""),
            "address": raw.get("address", ""),
            "admission_year": raw.get("admission_year", ""),
            "gender": (raw.get("gender") or "").lower() or None,
        }
        dob_text = raw.get("date_of_birth", "")
        if dob_text:
            parsed_dob = _parse_date(dob_text)
            if parsed_dob is None:
                row.error("date_of_birth", "Use YYYY-MM-DD or DD/MM/YYYY.")
            body["date_of_birth"] = parsed_dob
        course = lookups.courses.get((raw.get("course_code") or "").upper())
        if not raw.get("course_code"):
            row.error("course_code", "This field is required.")
        elif course is None:
            row.error("course_code", f"No course with code '{raw['course_code']}'.")
        body["course_id"] = course["id"] if course else "00000000-0000-0000-0000-000000000000"

        errors = Errors()
        values = clean_student(body, partial=False, errors=errors)
        for name, messages in errors.fields.items():
            column = FIELD_TO_COLUMN.get(name, name)
            if column == "course_code":
                continue  # already reported above with a better message
            for message in messages:
                row.error(column, message)
        values["course_id"] = course["id"] if course else None

        # Enrollment.
        division_code = (raw.get("division_code") or "").upper()
        roll_text = raw.get("roll_no", "")
        if division_code or roll_text:
            division = lookups.divisions.get(division_code)
            if not division_code:
                row.error("division_code", "Give the division for this roll number.")
            elif division is None:
                row.error("division_code", f"No division with code '{division_code}'.")
            elif course and division["course_id"] != course["id"]:
                row.error("division_code", "This division belongs to a different course.")
            roll: int | None = None
            if not roll_text:
                row.error("roll_no", "Give the roll number for this division.")
            else:
                try:
                    roll = int(roll_text)
                    if not 1 <= roll <= 9999:
                        raise ValueError
                except ValueError:
                    row.error("roll_no", "Must be a whole number from 1 to 9999.")
                    roll = None
            if division and roll is not None:
                key = (division["id"], roll)
                if key in lookups.taken_rolls:
                    row.error("roll_no", "Another student in this division has this roll number.")
                elif key in seen_roll:
                    row.error("roll_no", f"Row {seen_roll[key]} uses the same roll number.")
                else:
                    seen_roll[key] = row.number
                values["enrollment"] = {
                    "semester_id": division["semester_id"],
                    "division_id": division["id"],
                    "roll_no": roll,
                }

        # Guardian.
        g_name = raw.get("guardian_name", "")
        g_phone_raw = raw.get("guardian_phone", "")
        g_relationship = (raw.get("guardian_relationship") or "guardian").lower()
        g_email = (raw.get("guardian_email") or "").lower()
        if g_name or g_phone_raw or g_email:
            g_phone = normalise_phone(g_phone_raw) if g_phone_raw else None
            if not g_name:
                row.error("guardian_name", "Give the guardian's name.")
            if not g_phone_raw:
                row.error("guardian_phone", "Give the guardian's mobile number.")
            elif g_phone is None:
                row.error("guardian_phone", "Enter a 10-digit mobile or a number starting with +.")
            if g_relationship not in RELATIONSHIPS:
                row.error("guardian_relationship", f"Use one of: {', '.join(RELATIONSHIPS)}.")
            if g_email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", g_email):
                row.error("guardian_email", "Enter a valid email address.")
            values["guardian"] = {
                "full_name": g_name,
                "phone": g_phone,
                "relationship": g_relationship,
                "email": g_email or None,
            }

        # Duplicates inside the file.
        enrollment_no = (values.get("enrollment_no") or "").lower()
        if enrollment_no:
            if enrollment_no in seen_enrollment:
                row.error(
                    "enrollment_no",
                    f"Row {seen_enrollment[enrollment_no]} has the same enrollment number.",
                )
            else:
                seen_enrollment[enrollment_no] = row.number
        email = (values.get("email") or "").lower()
        if email:
            if email in seen_email:
                row.error("email", f"Row {seen_email[email]} has the same email.")
            else:
                seen_email[email] = row.number
        person = ((values.get("full_name") or "").lower(), values.get("date_of_birth") or "")
        if person[0] and person[1]:
            if person in seen_person:
                row.warnings.append(
                    {
                        "row": row.number,
                        "message": f"Same name and date of birth as row {seen_person[person]}.",
                        "matches": [],
                    }
                )
            else:
                seen_person[person] = row.number

        # Duplicates against the database.
        hard, matches = duplicate_problems(conn, institution, values)
        for column, messages in hard.items():
            for message in messages:
                row.error(column, message)
        if matches:
            row.warnings.append(
                {
                    "row": row.number,
                    "message": "A student with the same name and date of birth already exists.",
                    "matches": matches,
                }
            )
        row.values = values


def _report(parsed: Parsed, *, preview_rows: int = 10) -> dict[str, Any]:
    errors = [e for r in parsed.rows for e in r.errors]
    if parsed.missing_columns:
        errors = [
            {"row": 1, "column": c, "message": "This required column is missing."}
            for c in parsed.missing_columns
        ] + errors
    warnings = [w for r in parsed.rows for w in r.warnings]
    valid = [r for r in parsed.rows if not r.errors]
    return {
        "file_name": parsed.file_name,
        "total_rows": len(parsed.rows),
        "valid_rows": 0 if parsed.missing_columns else len(valid),
        "error_rows": len(parsed.rows) if parsed.missing_columns else len(parsed.rows) - len(valid),
        "missing_columns": parsed.missing_columns,
        "unknown_columns": parsed.unknown_columns,
        "errors": errors,
        "warnings": warnings,
        "preview": [
            {
                "row": r.number,
                "enrollment_no": r.values.get("enrollment_no"),
                "full_name": r.values.get("full_name"),
                "course_code": r.raw.get("course_code"),
                "division_code": r.raw.get("division_code") or None,
                "roll_no": (r.values.get("enrollment") or {}).get("roll_no"),
                "guardian_name": (r.values.get("guardian") or {}).get("full_name") or None,
                "valid": not r.errors,
            }
            for r in parsed.rows[:preview_rows]
        ],
        "columns": COLUMNS,
    }


def preview(user: CurrentUser, file_name: str, data: bytes) -> dict[str, Any]:
    parsed = parse(file_name, data)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        if not parsed.missing_columns:
            validate(conn, institution, parsed)
    return serialise(_report(parsed))


# --------------------------------------------------------------------- commit


def _find_or_create_parent(
    conn: psycopg.Connection, institution: str, guardian: dict[str, Any]
) -> tuple[str, bool]:
    row = None
    if guardian.get("email"):
        row = conn.execute(
            "select id::text from public.parents where institution_id = %s "
            "and lower(email) = lower(%s) and deleted_at is null",
            (institution, guardian["email"]),
        ).fetchone()
    if row is None:
        row = conn.execute(
            "select id::text from public.parents where institution_id = %s and phone = %s "
            "and lower(full_name) = lower(%s) and deleted_at is null order by created_at limit 1",
            (institution, guardian["phone"], guardian["full_name"]),
        ).fetchone()
    if row is not None:
        return str(row[0]), False
    created = conn.execute(
        """
        insert into public.parents (institution_id, full_name, phone, whatsapp_phone, email)
        values (%s, %s, %s, %s, %s) returning id::text
        """,
        (
            institution,
            guardian["full_name"],
            guardian["phone"],
            guardian["phone"],
            guardian["email"],
        ),
    ).fetchone()
    assert created is not None
    return str(created[0]), True


def commit(
    user: CurrentUser,
    file_name: str,
    data: bytes,
    *,
    mode: str,
    confirm_warnings: bool,
) -> dict[str, Any]:
    parsed = parse(file_name, data)
    if parsed.missing_columns:
        raise ApiError(
            "Required columns are missing.",
            code="import_invalid",
            status_code=422,
            details=serialise(_report(parsed)),
        )
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        # Serialise imports per institution so two uploads cannot both take a roll number.
        conn.execute(
            "select pg_advisory_xact_lock(hashtext('student_import:' || %s))", (institution,)
        )
        validate(conn, institution, parsed)
        report = _report(parsed)
        if report["errors"] and mode == "all_or_nothing":
            raise ApiError(
                "Some rows have errors. Nothing was imported.",
                code="import_invalid",
                status_code=422,
                details=serialise(report),
            )
        to_import = [r for r in parsed.rows if not r.errors]
        if any(r.warnings for r in to_import) and not confirm_warnings:
            raise ApiError(
                "Some rows look like students who already exist. Check them and confirm.",
                code="import_needs_confirmation",
                status_code=409,
                details=serialise(report),
            )
        created_students = enrolled = parents_created = parents_linked = 0
        for row in to_import:
            v = row.values
            student = conn.execute(
                """
                insert into public.students
                    (institution_id, course_id, enrollment_no, full_name, date_of_birth, gender,
                     email, phone, address, admission_year)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning id::text
                """,
                (
                    institution,
                    v["course_id"],
                    v["enrollment_no"],
                    v["full_name"],
                    v.get("date_of_birth"),
                    v.get("gender"),
                    v.get("email"),
                    v.get("phone"),
                    v.get("address"),
                    v.get("admission_year"),
                ),
            ).fetchone()
            assert student is not None
            student_id = student[0]
            created_students += 1
            enrollment = v.get("enrollment")
            if enrollment:
                conn.execute(
                    """
                    insert into public.student_enrollments
                        (institution_id, student_id, semester_id, division_id, roll_no)
                    values (%s, %s, %s, %s, %s)
                    """,
                    (
                        institution,
                        student_id,
                        enrollment["semester_id"],
                        enrollment["division_id"],
                        enrollment["roll_no"],
                    ),
                )
                enrolled += 1
            guardian = v.get("guardian")
            if guardian:
                parent_id, created = _find_or_create_parent(conn, institution, guardian)
                parents_created += int(created)
                conn.execute(
                    """
                    insert into public.student_parents
                        (institution_id, student_id, parent_id, relationship, is_primary)
                    values (%s, %s, %s, %s, true)
                    """,
                    (institution, student_id, parent_id, guardian["relationship"]),
                )
                parents_linked += 1
        summary = {
            "file_name": parsed.file_name,
            "mode": mode,
            "total_rows": len(parsed.rows),
            "imported": created_students,
            "skipped": len(parsed.rows) - created_students,
            "enrolled": enrolled,
            "parents_created": parents_created,
            "guardians_linked": parents_linked,
        }
        audit_service.record(
            conn,
            "students.imported",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="student_import",
            metadata=summary,
        )
    return {**summary, "errors": report["errors"] if mode == "valid_only" else []}


def template_csv() -> str:
    buffer = io.StringIO()
    csv.writer(buffer).writerow(COLUMN_NAMES)
    return buffer.getvalue()
