"""Liveness and readiness checks."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any

import psycopg

from config import Settings
from database import Database, DatabaseNotConfiguredError, DatabaseUnavailableError
from database.migrate import MigrationError, discover, plan
from models.health import DependencyCheck, ReadinessReport

logger = logging.getLogger(__name__)


def liveness(settings: Settings) -> dict[str, Any]:
    """Process is up. Never touches external services, so it stays fast and cheap."""
    return {
        "status": "ok",
        "service": settings.service_name,
        "version": settings.app_version,
        "environment": settings.app_env,
        "api_version": settings.api_version,
        "time": datetime.now(tz=UTC).isoformat(timespec="seconds"),
    }


def _database_check(db: Database) -> DependencyCheck:
    if not db.configured:
        return DependencyCheck("database", "not_configured")
    try:
        details = db.ping()
    except DatabaseNotConfiguredError:
        return DependencyCheck("database", "not_configured")
    except DatabaseUnavailableError:
        logger.warning("database_unavailable")
        return DependencyCheck("database", "unavailable")
    except psycopg.Error as exc:
        logger.warning("database_error", extra={"error_type": type(exc).__name__})
        return DependencyCheck("database", "error")
    return DependencyCheck("database", "ok", details)


def _migrations_check(db: Database) -> DependencyCheck:
    """All migration files in the repository have been applied to this database."""
    try:
        with db.connection() as conn, conn.cursor() as cur:
            cur.execute("select to_regclass('public.schema_migrations') is not null")
            row = cur.fetchone()
            applied: dict[str, str] = {}
            if row and row[0]:
                cur.execute("select version, checksum from public.schema_migrations")
                applied = dict(cur.fetchall())
        result = plan(discover(), applied)
    except MigrationError as exc:
        logger.error("migration_state_invalid", extra={"reason": str(exc)})
        return DependencyCheck("migrations", "error")
    except (DatabaseUnavailableError, psycopg.Error):
        return DependencyCheck("migrations", "unavailable")

    details = {
        "applied": len(result.applied),
        "latest": result.applied[-1] if result.applied else None,
        "pending": [m.filename for m in result.pending],
    }
    return DependencyCheck("migrations", "ok" if not result.pending else "error", details)


def readiness(db: Database) -> ReadinessReport:
    database = _database_check(db)
    checks = [database]
    if database.healthy:
        checks.append(_migrations_check(db))
    return ReadinessReport(checks)
