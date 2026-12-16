"""In-process background jobs for hosting without workers or cron (ADR-054)."""

from __future__ import annotations

from typing import Any

import pytest

from services import background, communication_jobs, email_verification_service, fee_jobs
from tests.conftest import make_settings


class _Worker:
    def __init__(self) -> None:
        self.runs = 0

    def run_once(self) -> dict[str, int]:
        self.runs += 1
        return {"sent": 0}


class _Conn:
    def __init__(self) -> None:
        self.rollbacks = 0

    def rollback(self) -> None:
        self.rollbacks += 1


def test_jobs_are_off_unless_enabled() -> None:
    assert make_settings().run_background_jobs is False
    assert background.start_background_jobs(make_settings()) is None
    assert make_settings(RUN_BACKGROUND_JOBS="true").run_background_jobs is True


def test_scheduled_jobs_run_when_due_and_worker_every_tick(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []
    monkeypatch.setattr(communication_jobs, "run_all", lambda conn: calls.append("comm") or [])
    monkeypatch.setattr(fee_jobs, "run_all", lambda conn: calls.append("fees") or [])
    monkeypatch.setattr(
        email_verification_service,
        "run_auto_reminders",
        lambda conn: calls.append("reminders") or 0,
    )
    now = {"t": 0.0}
    runner = background.BackgroundRunner(make_settings(), clock=lambda: now["t"])
    worker, conn = _Worker(), _Conn()

    runner.run_due_jobs(conn, worker)  # type: ignore[arg-type]
    now["t"] = 60
    runner.run_due_jobs(conn, worker)  # type: ignore[arg-type]
    now["t"] = background.COMMUNICATIONS_EVERY
    runner.run_due_jobs(conn, worker)  # type: ignore[arg-type]
    now["t"] = background.FEES_EVERY
    runner.run_due_jobs(conn, worker)  # type: ignore[arg-type]

    assert calls == ["comm", "fees", "reminders", "comm", "reminders", "comm", "fees", "reminders"]
    assert worker.runs == 4


def test_a_failing_job_does_not_stop_the_others(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(conn: Any) -> None:
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(communication_jobs, "run_all", boom)
    monkeypatch.setattr(fee_jobs, "run_all", lambda conn: [])
    monkeypatch.setattr(email_verification_service, "run_auto_reminders", lambda conn: 0)
    runner = background.BackgroundRunner(make_settings(), clock=lambda: 0.0)
    worker, conn = _Worker(), _Conn()
    done = runner.run_due_jobs(conn, worker)  # type: ignore[arg-type]
    assert done["communications"] == "failed"
    assert done["fees"] == []
    assert worker.runs == 1
    assert conn.rollbacks == 1
