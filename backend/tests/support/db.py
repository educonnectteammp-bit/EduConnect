"""Throwaway PostgreSQL databases for integration tests.

EDUCONNECT_TEST_DATABASE_URL points at a disposable PostgreSQL server (never at a
shared or production database). For each test session one template database is
created, migrated and seeded; every test that needs data gets its own copy
(CREATE DATABASE ... TEMPLATE), so tests can change data freely and never affect
each other.
"""

from __future__ import annotations

import copy
import itertools
import os
from dataclasses import dataclass
from urllib.parse import urlparse, urlunparse

import psycopg

from database.migrate import upgrade
from database.seed import SeedResult, seed
from tests.support.fake_auth import FakeAuthProvider, FakeUser

TEST_PASSWORD = "Test-Passw0rd-42"
_counter = itertools.count(1)


def with_database(url: str, name: str) -> str:
    parts = urlparse(url)
    return urlunparse(parts._replace(path=f"/{name}"))


def admin_execute(server_url: str, *statements: str) -> None:
    with psycopg.connect(with_database(server_url, "postgres"), autocommit=True) as conn:
        for statement in statements:
            conn.execute(statement)  # type: ignore[arg-type]


def create_empty_database(server_url: str, prefix: str) -> str:
    name = f"{prefix}_{os.getpid()}_{next(_counter)}"
    admin_execute(server_url, f'drop database if exists "{name}"', f'create database "{name}"')
    return name


def drop_database(server_url: str, name: str) -> None:
    admin_execute(server_url, f'drop database if exists "{name}" with (force)')


@dataclass
class SeededDatabase:
    """One migrated + seeded database per test session, restored before every test."""

    server_url: str
    url: str
    name: str
    ids: SeedResult
    users: dict[str, FakeUser]
    snapshot: dict[str, bytes]

    def provider(self) -> FakeAuthProvider:
        """A fresh fake identity provider that knows the seeded accounts."""
        return FakeAuthProvider(users=copy.deepcopy(self.users))

    def connect(self) -> psycopg.Connection:
        return psycopg.connect(self.url)

    def reset(self) -> None:
        """Put every table back to the seeded state (fast: TRUNCATE + COPY)."""
        tables = ", ".join(f"public.{t}" for t in self.snapshot)
        with psycopg.connect(self.url) as conn:
            # Replica mode suspends triggers (append-only audit log, consistency
            # checks) and FK checks while the known-good snapshot is restored.
            conn.execute("set local session_replication_role = replica")
            conn.execute(f"truncate {tables}")  # type: ignore[arg-type]
            with conn.cursor() as cur:
                for table, data in self.snapshot.items():
                    if data:
                        with cur.copy(f"copy public.{table} from stdin") as copy_in:  # type: ignore[arg-type]
                            copy_in.write(data)


def _data_tables(conn: psycopg.Connection) -> list[str]:
    rows = conn.execute(
        "select tablename from pg_tables where schemaname = 'public' "
        "and tablename <> 'schema_migrations' order by tablename"
    ).fetchall()
    return [r[0] for r in rows]


def build_seeded_database(server_url: str) -> SeededDatabase:
    from tests.conftest import make_settings

    name = create_empty_database(server_url, "educonnect_test")
    url = with_database(server_url, name)
    upgrade(make_settings(DATABASE_URL=url, DB_SSLMODE="disable"), out=lambda _m: None)
    provider = FakeAuthProvider()
    with psycopg.connect(url) as conn:
        result = seed(conn, provider, TEST_PASSWORD)
    snapshot: dict[str, bytes] = {}
    with psycopg.connect(url) as conn, conn.cursor() as cur:
        for table in _data_tables(conn):
            with cur.copy(f"copy public.{table} to stdout") as copy_out:  # type: ignore[arg-type]
                snapshot[table] = b"".join(bytes(chunk) for chunk in copy_out)
    return SeededDatabase(
        server_url=server_url,
        url=url,
        name=name,
        ids=result,
        users=provider.users,
        snapshot=snapshot,
    )
