"""CSV and PDF downloads for report tables ({title, subtitle, columns, rows})."""

from __future__ import annotations

import csv
import io
import re
from datetime import date
from typing import Any

from flask import Response

from utils.pdf import table_pdf

_FORMULA_START = ("=", "+", "@", "\t", "\r")


def _safe_cell(value: Any) -> str:
    """Spreadsheet-safe text: a cell that starts like a formula is prefixed with a
    quote, so opening the CSV in Excel cannot run anything (CSV injection)."""
    text = "" if value is None else str(value)
    if text.startswith(_FORMULA_START) or (
        text.startswith("-") and not re.fullmatch(r"-?\d+(\.\d+)?", text)
    ):
        return "'" + text
    return text


def table_csv(table: dict[str, Any]) -> bytes:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([_safe_cell(table["title"])])
    for line in table.get("subtitle", []):
        writer.writerow([_safe_cell(line)])
    writer.writerow([])
    writer.writerow([_safe_cell(c) for c in table["columns"]])
    for row in table["rows"]:
        writer.writerow([_safe_cell(v) for v in row])
    # UTF-8 with BOM so Excel shows names correctly.
    return ("﻿" + buffer.getvalue()).encode("utf-8")


def file_name(stem: str, extension: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9._-]+", "-", stem).strip("-").lower() or "report"
    today = date.today().isoformat()
    # The generation date tells exports apart; skip it when the stem already ends with it.
    suffix = "" if clean.endswith(today) else f"-{today}"
    return f"{clean}{suffix}.{extension}"


def download(table: dict[str, Any], fmt: str, stem: str, footer: str = "") -> Response:
    if fmt == "csv":
        body, mimetype = table_csv(table), "text/csv; charset=utf-8"
    else:
        body = table_pdf(
            title=table["title"],
            subtitle=table.get("subtitle", []),
            columns=table["columns"],
            rows=table["rows"],
            footer=footer,
        )
        mimetype = "application/pdf"
    response = Response(body, mimetype=mimetype)
    response.headers["Content-Disposition"] = f'attachment; filename="{file_name(stem, fmt)}"'
    response.headers["Cache-Control"] = "no-store"
    return response
