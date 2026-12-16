"""Background jobs inside the web process, for hosting without workers or cron.

Render's free plan offers web services only: no background workers, no cron jobs.
With RUN_BACKGROUND_JOBS=true the API starts one daemon thread that does the work
of the separate processes (ADR-054):

* the notification worker (tasks.notification_worker): every NOTIFY_POLL_SECONDS;
* communication reminders (tasks.communications): every 10 minutes;
* the daily fee run (tasks.fee_daily): every hour (it is deduplicated per day);
* automatic email verification reminders, for colleges that turned them on (design v3):
  every 10 minutes, inside the Flask app context (they use the auth provider and mailer).

A PostgreSQL advisory lock makes exactly one thread run them, however many gunicorn
processes or instances start. All three jobs are already safe to repeat. Limitation:
while a free instance sleeps, nothing runs; the jobs catch up when it wakes.
"""

from __future__ import annotations

import contextlib
import logging
import threading
import time
from collections.abc import Callable
from typing import Any

import psycopg

from config import Settings
from database.connection import connection_kwargs

logger = logging.getLogger(__name__)

LOCK_KEY = 7_311_013  # arbitrary, constant: "only one background runner"
COMMUNICATIONS_EVERY = 600.0
FEES_EVERY = 3600.0
REMINDERS_EVERY = 600.0


class BackgroundRunner:
    def __init__(
        self,
        settings: Settings,
        *,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
        app_context: Callable[[], contextlib.AbstractContextManager[Any]] = contextlib.nullcontext,
    ) -> None:
        self.app_context = app_context
        self.settings = settings
        self.clock = clock
        self.sleep = sleep
        self.stopping = threading.Event()
        self._next_communications = 0.0
        self._next_fees = 0.0
        self._next_reminders = 0.0

    # ----------------------------------------------------------------- jobs
    def run_due_jobs(self, conn: psycopg.Connection, worker: Any) -> dict[str, Any]:
        """One tick: the notification worker always, scheduled jobs when due."""
        from services import communication_jobs, email_verification_service, fee_jobs

        done: dict[str, Any] = {}
        now = self.clock()
        if now >= self._next_communications:
            self._next_communications = now + COMMUNICATIONS_EVERY
            done["communications"] = self._guard("communications", communication_jobs.run_all, conn)
        if now >= self._next_fees:
            self._next_fees = now + FEES_EVERY
            done["fees"] = self._guard("fees", fee_jobs.run_all, conn)
        if now >= self._next_reminders:
            self._next_reminders = now + REMINDERS_EVERY

            def reminders(c: psycopg.Connection) -> int:
                with self.app_context():
                    return email_verification_service.run_auto_reminders(c)

            done["verification_reminders"] = self._guard("verification_reminders", reminders, conn)
        done["notifications"] = self._guard("notifications", lambda _c: worker.run_once(), conn)
        return done

    @staticmethod
    def _guard(
        name: str, job: Callable[[psycopg.Connection], Any], conn: psycopg.Connection
    ) -> Any:
        try:
            return job(conn)
        except Exception:  # one failing job must not stop the others or the thread
            logger.exception("background job %s failed", name)
            with contextlib.suppress(psycopg.Error):
                conn.rollback()
            return "failed"

    # ----------------------------------------------------------------- loop
    def run(self) -> None:
        from services.notifications.providers import build_providers
        from services.notifications.worker import Worker

        settings = self.settings
        assert settings.database_url
        while not self.stopping.is_set():
            providers = build_providers(settings)
            try:
                with (
                    psycopg.connect(
                        settings.database_url, autocommit=True, **connection_kwargs(settings)
                    ) as lock_conn,
                    psycopg.connect(
                        settings.database_url, **connection_kwargs(settings)
                    ) as job_conn,
                    psycopg.connect(
                        settings.database_url, autocommit=True, **connection_kwargs(settings)
                    ) as worker_conn,
                ):
                    got = lock_conn.execute("select pg_try_advisory_lock(%s)", (LOCK_KEY,))
                    row = got.fetchone()
                    if not row or not row[0]:
                        logger.info("background jobs already run by another process")
                        self.stopping.wait(60)
                        continue
                    logger.info("background jobs started in the web process")
                    worker = Worker(worker_conn, settings=settings, providers=providers)
                    while not self.stopping.is_set():
                        self.run_due_jobs(job_conn, worker)
                        self.stopping.wait(settings.notify_poll_seconds)
            except psycopg.Error:
                logger.exception("background jobs lost the database; retrying in 30 s")
                self.stopping.wait(30)
            finally:
                providers.close()

    def start(self) -> threading.Thread:
        thread = threading.Thread(target=self.run, name="educonnect-background", daemon=True)
        thread.start()
        return thread


def start_background_jobs(
    settings: Settings, app_context: Callable[[], Any] | None = None
) -> BackgroundRunner | None:
    if not settings.run_background_jobs or not settings.database_url:
        return None
    runner = BackgroundRunner(settings, app_context=app_context or contextlib.nullcontext)
    runner.start()
    return runner
