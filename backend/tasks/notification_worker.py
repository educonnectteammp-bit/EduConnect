"""Background notification worker (services/notifications/worker.py, ADR-035).

    python -m tasks.notification_worker          run until stopped (Ctrl+C / SIGTERM)
    python -m tasks.notification_worker --once   one pass, print what it did, exit

It plans new notifications into email and WhatsApp deliveries and sends them through
the providers configured in the environment (NOTIFY_EMAIL_PROVIDER, Brevo settings,
NOTIFY_WHATSAPP_PROVIDER, Meta settings). The web API never sends messages itself.
"""

from __future__ import annotations

import argparse
import json
import logging
import signal
import sys

import psycopg

from config import ConfigError, load_settings
from database.connection import connection_kwargs
from services.notifications.providers import build_providers
from services.notifications.worker import Worker


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--once", action="store_true", help="run one pass and exit")
    args = parser.parse_args(argv)
    try:
        settings = load_settings()
    except ConfigError as exc:
        print(exc, file=sys.stderr)
        return 2
    if not settings.database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 2
    logging.basicConfig(
        level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s"
    )
    providers = build_providers(settings)
    stopping = {"now": False}

    def _stop(*_: object) -> None:
        stopping["now"] = True

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    try:
        with psycopg.connect(
            settings.database_url, autocommit=True, **connection_kwargs(settings)
        ) as conn:
            worker = Worker(conn, settings=settings, providers=providers)
            if args.once:
                print(json.dumps(worker.run_once(), indent=2, default=str))
            else:
                worker.run_forever(stop=lambda: stopping["now"])
    finally:
        providers.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
