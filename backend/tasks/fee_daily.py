"""Daily fee run for every active college: late fees and reminders (services/fee_jobs).

    python -m tasks.fee_daily            # today, in each college's time zone
    python -m tasks.fee_daily --date 2026-12-10

Safe to run more than once a day: late fees and reminders are deduplicated.
Schedule it once a day (decision A-24 chooses the scheduler).
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date

import psycopg

from config import ConfigError, load_settings
from database.connection import connection_kwargs
from services.fee_jobs import run_all


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Apply late fees and queue fee reminders.")
    parser.add_argument("--date", help="Run as if today were this date (YYYY-MM-DD).")
    args = parser.parse_args(argv)
    try:
        settings = load_settings()
    except ConfigError as exc:
        print(exc, file=sys.stderr)
        return 2
    if not settings.database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 2
    try:
        today = date.fromisoformat(args.date) if args.date else None
    except ValueError:
        print("--date must be YYYY-MM-DD.", file=sys.stderr)
        return 2
    with psycopg.connect(settings.database_url, **connection_kwargs(settings)) as conn:
        results = run_all(conn, today)
    print(json.dumps(results, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
