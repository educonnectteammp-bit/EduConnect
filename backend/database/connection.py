"""PostgreSQL (Supabase) connection pool.

The API talks to Supabase Postgres directly with psycopg 3 so that multi-table
writes can run in real transactions. Use the Supabase *pooler* connection string
(IPv4, works from Render). Prepared statements are disabled so the transaction
pooler (port 6543) also works.

The pool opens lazily on first use, so the API can start (and report "database
not configured / unreachable" from /health/ready) when the database is down.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import psycopg
from psycopg_pool import ConnectionPool, PoolTimeout

from config import Settings

logger = logging.getLogger(__name__)


class DatabaseNotConfiguredError(RuntimeError):
    """DATABASE_URL is not set."""


class DatabaseUnavailableError(RuntimeError):
    """The database could not be reached in time."""


def connection_kwargs(settings: Settings) -> dict[str, Any]:
    return {
        "sslmode": settings.db_sslmode,
        "connect_timeout": settings.db_connect_timeout_seconds,
        "application_name": settings.service_name,
        "prepare_threshold": None,
    }


class Database:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._pool: ConnectionPool | None = None
        self._lock = threading.Lock()

    @property
    def configured(self) -> bool:
        return self._settings.database_configured

    def _get_pool(self) -> ConnectionPool:
        if not self.configured:
            raise DatabaseNotConfiguredError("DATABASE_URL is not set")
        if self._pool is None:
            with self._lock:
                if self._pool is None:
                    pool = ConnectionPool(
                        conninfo=self._settings.database_url or "",
                        min_size=self._settings.db_pool_min_size,
                        max_size=self._settings.db_pool_max_size,
                        kwargs=connection_kwargs(self._settings),
                        name="educonnect",
                        open=False,
                    )
                    pool.open(wait=False)
                    self._pool = pool
        return self._pool

    @contextmanager
    def connection(self, timeout: float | None = None) -> Iterator[psycopg.Connection]:
        """Borrow a connection. The block runs in a transaction that commits on success."""
        pool = self._get_pool()
        wait = timeout if timeout is not None else float(self._settings.db_connect_timeout_seconds)
        try:
            with pool.connection(timeout=wait) as conn:
                yield conn
        except PoolTimeout as exc:
            raise DatabaseUnavailableError("Timed out waiting for a database connection") from exc
        except psycopg.OperationalError as exc:
            raise DatabaseUnavailableError(str(exc)) from exc

    def ping(self) -> dict[str, Any]:
        """Run a trivial query and report latency and server version."""
        started = time.perf_counter()
        with self.connection() as conn, conn.cursor() as cur:
            cur.execute("select current_setting('server_version'), current_database()")
            row = cur.fetchone()
        latency_ms = round((time.perf_counter() - started) * 1000, 1)
        return {
            "server_version": row[0] if row else None,
            "database": row[1] if row else None,
            "latency_ms": latency_ms,
        }

    def close(self) -> None:
        if self._pool is not None:
            self._pool.close()
            self._pool = None
