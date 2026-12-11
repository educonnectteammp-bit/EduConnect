"""Reminder run for every active college (services/communication_jobs):

* publishes scheduled announcements whose time has come (never expired ones),
* adds newly matching students to open forms,
* sends new-form notices and incomplete / due / overdue form reminders,
* reminds audiences of important events about to start.

    python -m tasks.communications

Safe to run as often as wanted: every message is deduplicated. Run it every 10 to 15
minutes so scheduled announcements go out on time (register A-24 chooses the
scheduler at deployment).
"""

from __future__ import annotations

import json
import sys

import psycopg

from config import ConfigError, load_settings
from database.connection import connection_kwargs
from services.communication_jobs import run_all


def main(argv: list[str] | None = None) -> int:
    del argv
    try:
        settings = load_settings()
    except ConfigError as exc:
        print(exc, file=sys.stderr)
        return 2
    if not settings.database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 2
    with psycopg.connect(settings.database_url, **connection_kwargs(settings)) as conn:
        results = run_all(conn)
    print(json.dumps(results, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
