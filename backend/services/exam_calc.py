"""Examination arithmetic: marks validation, totals, percentages, grades, pass/fail
(Phase 6, ADR-027). Pure functions with no database access, so every rule can be
unit-tested and the same code produces the preview, the publication and the reports.

Rules (the answers given on 2026-12-05):

* A paper has an internal and/or an external part, each with its own maximum and
  passing marks. The paper's maximum is the sum of the parts.
* Subject total = internal + external. Absent from a part counts as 0 for the total.
* A subject is passed when the student is present for every part, reaches each
  part's passing marks, and reaches the paper's overall passing marks.
* Percentage = total obtained / total maximum x 100 over every paper of the
  examination, rounded half-up to two decimals.
* Grade: the highest band of the examination's grading scheme whose minimum the
  percentage reaches. The student passes the examination only when every subject is
  passed and that band is a pass band; otherwise the grade is the scheme's fail band.
* Marks are Decimal, never float, with at most two decimal places.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from utils.validation import Errors

CENT = Decimal("0.01")
MAX_PART_MARKS = Decimal("999.99")
PARTS = ("internal", "external")


def dec(value: Any) -> Decimal:
    """Decimal from a database or JSON value (None counts as 0)."""
    if value is None:
        return Decimal("0")
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def round_half_up(value: Decimal, places: Decimal = CENT) -> Decimal:
    return value.quantize(places, rounding=ROUND_HALF_UP)


def percentage(obtained: Decimal, maximum: Decimal) -> Decimal:
    if maximum <= 0:
        return Decimal("0.00")
    return round_half_up(obtained * 100 / maximum)


def marks_value(
    raw: Any,
    name: str,
    errors: Errors,
    *,
    maximum: Decimal | None = None,
    allow_zero: bool = True,
) -> Decimal | None:
    """Parse a mark: a number, at most two decimals, 0..maximum. None when blank."""
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    if isinstance(raw, bool):
        errors.add(name, "Enter marks as a number.")
        return None
    try:
        value = Decimal(str(raw).strip())
    except InvalidOperation:
        errors.add(name, "Enter marks as a number.")
        return None
    if not value.is_finite():
        errors.add(name, "Enter marks as a number.")
        return None
    if value != value.quantize(CENT):
        errors.add(name, "Use at most two decimal places.")
        return None
    if value < 0 or (value == 0 and not allow_zero):
        errors.add(name, "Marks cannot be negative." if value < 0 else "Must be more than zero.")
        return None
    limit = maximum if maximum is not None else MAX_PART_MARKS
    if value > limit:
        errors.add(name, f"Cannot be more than the maximum of {format_marks(limit)}.")
        return None
    return value.quantize(CENT)


def format_marks(value: Any) -> str:
    """20 -> '20', 7.5 -> '7.5', 7.25 -> '7.25'."""
    if value is None:
        return ""
    number = dec(value).quantize(CENT)
    text = f"{number:f}"
    return text.rstrip("0").rstrip(".") if "." in text else text


# ------------------------------------------------------------------ papers and marks


@dataclass(frozen=True)
class Paper:
    id: str
    subject_id: str
    subject_code: str
    subject_name: str
    max_marks: Decimal
    passing_marks: Decimal
    internal_max: Decimal | None
    internal_passing: Decimal | None
    external_max: Decimal | None
    external_passing: Decimal | None

    @classmethod
    def of(cls, row: Mapping[str, Any]) -> Paper:
        def opt(key: str) -> Decimal | None:
            return None if row.get(key) is None else dec(row[key])

        return cls(
            id=str(row["id"]),
            subject_id=str(row["subject_id"]),
            subject_code=str(row.get("subject_code") or ""),
            subject_name=str(row.get("subject_name") or ""),
            max_marks=dec(row["max_marks"]),
            passing_marks=dec(row["passing_marks"]),
            internal_max=opt("internal_max_marks"),
            internal_passing=opt("internal_passing_marks"),
            external_max=opt("external_max_marks"),
            external_passing=opt("external_passing_marks"),
        )

    def part_max(self, part: str) -> Decimal | None:
        return self.internal_max if part == "internal" else self.external_max

    def part_passing(self, part: str) -> Decimal | None:
        return self.internal_passing if part == "internal" else self.external_passing

    def parts(self) -> tuple[str, ...]:
        return tuple(p for p in PARTS if self.part_max(p) is not None)


@dataclass(frozen=True)
class Mark:
    internal: Decimal | None = None
    external: Decimal | None = None
    internal_absent: bool = False
    external_absent: bool = False

    @classmethod
    def of(cls, row: Mapping[str, Any] | None) -> Mark:
        if not row:
            return cls()
        return cls(
            internal=None if row.get("internal_marks") is None else dec(row["internal_marks"]),
            external=None if row.get("external_marks") is None else dec(row["external_marks"]),
            internal_absent=bool(row.get("internal_absent")),
            external_absent=bool(row.get("external_absent")),
        )

    def value(self, part: str) -> Decimal | None:
        return self.internal if part == "internal" else self.external

    def absent(self, part: str) -> bool:
        return self.internal_absent if part == "internal" else self.external_absent


def is_complete(paper: Paper, mark: Mark | None) -> bool:
    """Every part of the paper has marks or is marked absent."""
    if mark is None:
        return False
    return all(mark.value(p) is not None or mark.absent(p) for p in paper.parts())


@dataclass(frozen=True)
class Band:
    label: str
    min_percentage: Decimal
    is_pass: bool
    grade_point: Decimal | None = None

    @classmethod
    def of(cls, row: Mapping[str, Any]) -> Band:
        return cls(
            label=str(row["label"]),
            min_percentage=dec(row["min_percentage"]),
            is_pass=bool(row["is_pass"]),
            grade_point=None if row.get("grade_point") is None else dec(row["grade_point"]),
        )


def sorted_bands(bands: Iterable[Band]) -> list[Band]:
    return sorted(bands, key=lambda b: b.min_percentage, reverse=True)


def band_for(value: Decimal, bands: Sequence[Band]) -> Band | None:
    for band in sorted_bands(bands):
        if value >= band.min_percentage:
            return band
    return None


def fail_band(bands: Sequence[Band]) -> Band | None:
    """The highest non-pass band (the grade shown when a subject is failed)."""
    for band in sorted_bands(bands):
        if not band.is_pass:
            return band
    return None


def validate_bands(raw: Any, errors: Errors, name: str = "bands") -> list[Band]:
    """Grading bands from a request: 2-15 bands, unique labels and minimums, one band
    starting at 0, and every pass band above every fail band."""
    if not isinstance(raw, list) or not raw:
        errors.add(name, "Add the grade bands.")
        return []
    if not 2 <= len(raw) <= 15:
        errors.add(name, "Use between 2 and 15 bands.")
        return []
    bands: list[Band] = []
    for index, item in enumerate(raw):
        prefix = f"{name}.{index}"
        if not isinstance(item, dict):
            errors.add(prefix, "Each band needs a label, a minimum percentage and pass or fail.")
            continue
        unknown = set(item) - {"label", "min_percentage", "grade_point", "is_pass"}
        for key in sorted(unknown):
            errors.add(f"{prefix}.{key}", "Unknown field.")
        label = item.get("label")
        if not isinstance(label, str) or not 1 <= len(label.strip()) <= 40:
            errors.add(f"{prefix}.label", "Enter a label of up to 40 characters.")
            continue
        minimum = marks_value(
            item.get("min_percentage"), f"{prefix}.min_percentage", errors, maximum=Decimal(100)
        )
        if minimum is None:
            if item.get("min_percentage") in (None, ""):
                errors.add(f"{prefix}.min_percentage", "Enter the minimum percentage.")
            continue
        point_raw = item.get("grade_point")
        point = marks_value(point_raw, f"{prefix}.grade_point", errors, maximum=Decimal(10))
        if point_raw not in (None, "") and point is None:
            continue
        is_pass = item.get("is_pass")
        if not isinstance(is_pass, bool):
            errors.add(f"{prefix}.is_pass", "Say whether this band is a pass.")
            continue
        bands.append(Band(label.strip(), minimum, is_pass, point))
    if errors.fields:
        return bands
    labels = [b.label.lower() for b in bands]
    if len(set(labels)) != len(labels):
        errors.add(name, "Each band needs a different label.")
    minimums = [b.min_percentage for b in bands]
    if len(set(minimums)) != len(minimums):
        errors.add(name, "Each band needs a different minimum percentage.")
    if Decimal(0) not in minimums:
        errors.add(name, "The lowest band must start at 0%.")
    if not any(b.is_pass for b in bands) or all(b.is_pass for b in bands):
        errors.add(name, "Include at least one pass band and one fail band.")
    passes = [b.min_percentage for b in bands if b.is_pass]
    fails = [b.min_percentage for b in bands if not b.is_pass]
    if passes and fails and min(passes) <= max(fails):
        errors.add(name, "Every pass band must start above every fail band.")
    return sorted_bands(bands)


# ------------------------------------------------------------------ results


@dataclass
class SubjectResult:
    paper: Paper
    mark: Mark
    total: Decimal
    complete: bool
    absent: bool  # absent from every part
    passed: bool
    percentage: Decimal
    grade: str | None
    failed_parts: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        p, m = self.paper, self.mark
        return {
            "examination_subject_id": p.id,
            "subject_id": p.subject_id,
            "subject_code": p.subject_code,
            "subject_name": p.subject_name,
            "internal_max_marks": _num(p.internal_max),
            "internal_passing_marks": _num(p.internal_passing),
            "external_max_marks": _num(p.external_max),
            "external_passing_marks": _num(p.external_passing),
            "max_marks": _num(p.max_marks),
            "passing_marks": _num(p.passing_marks),
            "internal_marks": _num(m.internal),
            "external_marks": _num(m.external),
            "internal_absent": m.internal_absent,
            "external_absent": m.external_absent,
            "total": _num(self.total),
            "percentage": _num(self.percentage),
            "grade": self.grade,
            "absent": self.absent,
            "passed": self.passed,
            "failed_parts": self.failed_parts,
        }


def _num(value: Decimal | None) -> float | None:
    return None if value is None else float(value)


def subject_result(paper: Paper, mark: Mark | None, bands: Sequence[Band]) -> SubjectResult:
    mark = mark or Mark()
    parts = paper.parts()
    total = sum((mark.value(p) or Decimal(0) for p in parts), Decimal(0))
    complete = is_complete(paper, mark)
    absent = bool(parts) and all(mark.absent(p) for p in parts)
    failed_parts: list[str] = []
    for part in parts:
        value = mark.value(part)
        passing = paper.part_passing(part) or Decimal(0)
        if mark.absent(part) or value is None or value < passing:
            failed_parts.append(part)
    passed = complete and not failed_parts and total >= paper.passing_marks
    pct = percentage(total, paper.max_marks)
    band = band_for(pct, bands)
    if not passed:
        fallback = fail_band(bands)
        grade = fallback.label if fallback else None
    elif band is not None and band.is_pass:
        grade = band.label
    else:
        # Passed on the paper's own passing marks, below the scheme's pass bands: the
        # lowest pass band, so a passed subject never shows a fail grade.
        lowest = [b for b in sorted_bands(bands) if b.is_pass][-1:]
        grade = lowest[0].label if lowest else None
    return SubjectResult(paper, mark, total, complete, absent, passed, pct, grade, failed_parts)


@dataclass
class StudentResult:
    subjects: list[SubjectResult]
    total_obtained: Decimal
    total_max: Decimal
    percentage: Decimal
    passed: bool
    grade: str | None
    grade_point: Decimal | None
    complete: bool

    @property
    def result(self) -> str:
        return "pass" if self.passed else "fail"

    def summary(self) -> dict[str, Any]:
        return {
            "subjects": [s.as_dict() for s in self.subjects],
            "total_obtained": float(self.total_obtained),
            "total_max": float(self.total_max),
            "percentage": float(self.percentage),
            "grade": self.grade,
            "grade_point": _num(self.grade_point),
            "result": self.result,
            "subjects_passed": sum(1 for s in self.subjects if s.passed),
            "subjects_failed": sum(1 for s in self.subjects if not s.passed),
        }


def student_result(
    papers: Sequence[Paper], marks: Mapping[str, Mark], bands: Sequence[Band]
) -> StudentResult:
    """The result of one student over every paper of an examination."""
    subjects = [subject_result(p, marks.get(p.id), bands) for p in papers]
    obtained = sum((s.total for s in subjects), Decimal(0))
    maximum = sum((p.max_marks for p in papers), Decimal(0))
    pct = percentage(obtained, maximum)
    band = band_for(pct, bands)
    all_passed = bool(subjects) and all(s.passed for s in subjects)
    passed = all_passed and band is not None and band.is_pass
    chosen = band if passed else fail_band(bands)
    return StudentResult(
        subjects=subjects,
        total_obtained=obtained,
        total_max=maximum,
        percentage=pct,
        passed=passed,
        grade=chosen.label if chosen else None,
        grade_point=chosen.grade_point if chosen else None,
        complete=all(s.complete for s in subjects),
    )


def statistics(values: Sequence[SubjectResult]) -> dict[str, Any]:
    """Subject-wise figures: appeared, absent, passed, failed, highest, lowest, average."""
    appeared = [v for v in values if not v.absent and v.complete]
    totals = [v.total for v in appeared]
    passed = sum(1 for v in values if v.passed)
    count = len(values)
    return {
        "students": count,
        "appeared": len(appeared),
        "absent": sum(1 for v in values if v.absent),
        "incomplete": sum(1 for v in values if not v.complete),
        "passed": passed,
        "failed": count - passed,
        "pass_percentage": float(percentage(Decimal(passed), Decimal(count))) if count else None,
        "highest": float(max(totals)) if totals else None,
        "lowest": float(min(totals)) if totals else None,
        "average": float(round_half_up(sum(totals, Decimal(0)) / len(totals))) if totals else None,
    }


GRADING_PRESETS: list[dict[str, Any]] = [
    {
        "key": "class",
        "name": "Class-based",
        "description": "Distinction 75%+, First Class 60%+, Second Class 50%+, Pass Class 40%+.",
        "bands": [
            {"label": "Distinction", "min_percentage": 75, "grade_point": None, "is_pass": True},
            {"label": "First Class", "min_percentage": 60, "grade_point": None, "is_pass": True},
            {"label": "Second Class", "min_percentage": 50, "grade_point": None, "is_pass": True},
            {"label": "Pass Class", "min_percentage": 40, "grade_point": None, "is_pass": True},
            {"label": "Fail", "min_percentage": 0, "grade_point": None, "is_pass": False},
        ],
    },
    {
        "key": "letter",
        "name": "Letter grades (10-point)",
        "description": "O 90%+, A+ 80%+, A 70%+, B+ 60%+, B 50%+, C 45%+, P 40%+, F below 40%.",
        "bands": [
            {"label": "O", "min_percentage": 90, "grade_point": 10, "is_pass": True},
            {"label": "A+", "min_percentage": 80, "grade_point": 9, "is_pass": True},
            {"label": "A", "min_percentage": 70, "grade_point": 8, "is_pass": True},
            {"label": "B+", "min_percentage": 60, "grade_point": 7, "is_pass": True},
            {"label": "B", "min_percentage": 50, "grade_point": 6, "is_pass": True},
            {"label": "C", "min_percentage": 45, "grade_point": 5, "is_pass": True},
            {"label": "P", "min_percentage": 40, "grade_point": 4, "is_pass": True},
            {"label": "F", "min_percentage": 0, "grade_point": 0, "is_pass": False},
        ],
    },
]
