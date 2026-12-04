from __future__ import annotations

import json
import logging

import pytest

from utils.logging import JsonFormatter, RedactionFilter, redact


@pytest.mark.parametrize(
    ("raw", "must_not_contain"),
    [
        ("contact parent at ravi.patil@example.com", "ravi.patil@example.com"),
        ("whatsapp +91 98765 43210 failed", "98765 43210"),
        ("Authorization: Bearer abc.def.ghi", "abc.def.ghi"),
        ("db postgresql://postgres:SuperSecret@host:5432/db", "SuperSecret"),
        ("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl", "eyJhbGciOiJIUzI1NiJ9"),
    ],
)
def test_redact_masks_personal_data_and_secrets(raw: str, must_not_contain: str) -> None:
    assert must_not_contain not in redact(raw)


def test_redact_keeps_ordinary_numbers() -> None:
    assert redact("status=200 duration_ms=12.5") == "status=200 duration_ms=12.5"


def test_json_formatter_outputs_one_redacted_object() -> None:
    record = logging.LogRecord(
        "educonnect", logging.INFO, __file__, 1, "sent to %s", ("a@b.co",), None
    )
    record.path = "/api/v1/health"
    RedactionFilter().filter(record)
    line = JsonFormatter().format(record)

    payload = json.loads(line)
    assert payload["level"] == "INFO"
    assert payload["logger"] == "educonnect"
    assert payload["message"] == "sent to ***@***"
    assert payload["path"] == "/api/v1/health"
    assert "ts" in payload
