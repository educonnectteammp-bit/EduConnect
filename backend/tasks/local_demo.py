"""Local demo server for manual testing, development only.

It runs the real API against a fresh, migrated and seeded database, with an
in-memory stand-in for Supabase Auth, so you can sign in to the staff app and the
portal without a Supabase project. Every start creates a new database, so data
entered in one run is gone after a restart.

    python -m tasks.local_demo [--port 5056] [--server postgresql://postgres@127.0.0.1:53603/postgres]
                               [--no-worker] [--staff-url URL] [--portal-url URL]

The end-to-end tests (e2e/) start it on other ports with --staff-url and --portal-url,
so they never clash with a demo already running on 5173 and 5174.

The notification worker runs in the background with the mock email and WhatsApp
providers, so the notification dashboard fills as you work; nothing is sent anywhere.

The demo accounts are the seed accounts (`@educonnect.test`), and they all use the
test password defined in tests/support/db.py. Never use this against a production
database: create_app refuses the stand-in auth provider when APP_ENV=production.
"""

from __future__ import annotations

import argparse
import os
import threading
from pathlib import Path

import psycopg

from app import create_app
from config.settings import load_settings
from database.migrate import upgrade
from database.seed import seed, seed_activity
from services.notifications.providers import build_providers
from services.notifications.worker import Worker
from tests.support.db import TEST_PASSWORD, create_empty_database, with_database
from tests.support.fake_auth import FakeAuthProvider

DEFAULT_SERVER = "postgresql://postgres@127.0.0.1:53603/postgres"


AI_KEYS = ("GROQ_API_KEY", "GROQ_MODEL", "GROQ_BASE_URL", "GROQ_TIMEOUT_SECONDS")


def _ai_settings() -> dict[str, str]:
    from dotenv import dotenv_values

    file_values = dotenv_values(Path(__file__).resolve().parents[1] / ".env")
    out: dict[str, str] = {}
    for key in AI_KEYS:
        value = os.environ.get(key) or file_values.get(key)
        if value:
            out[key] = value
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=5056)
    parser.add_argument(
        "--server",
        default=os.environ.get("LOCAL_DEMO_POSTGRES", DEFAULT_SERVER),
        help="PostgreSQL server URL; a new database is created on it",
    )
    parser.add_argument(
        "--no-worker",
        action="store_true",
        help="do not run the notification worker (mock email and WhatsApp) in the background",
    )
    parser.add_argument(
        "--staff-url",
        default="http://localhost:5173",
        help="address of the staff app (allowed origin and reset links)",
    )
    parser.add_argument(
        "--portal-url",
        default="http://localhost:5174",
        help="address of the portal (allowed origin and reset links)",
    )
    args = parser.parse_args()
    if os.environ.get("APP_ENV", "").lower() == "production":
        raise SystemExit("tasks.local_demo is for development only.")

    name = create_empty_database(args.server, "educonnect_demo")
    url = with_database(args.server, name)
    settings = load_settings(
        {
            "APP_ENV": "development",
            "DATABASE_URL": url,
            "DB_SSLMODE": "disable",
            "CORS_ORIGINS": f"{args.staff_url},{args.portal_url}",
            "STAFF_APP_URL": args.staff_url,
            "PORTAL_APP_URL": args.portal_url,
            "LOG_LEVEL": "INFO",
            # Webhook secrets only, so provider callbacks can be tried locally; the
            # providers stay the mock ones (no real email or WhatsApp is sent).
            **{
                key: os.environ[key]
                for key in ("BREVO_WEBHOOK_SECRET", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN")
                if os.environ.get(key)
            },
            # EduConnect AI (A-208): the Groq key and model from the environment or
            # backend/.env, so the assistant can be tried locally. Never printed.
            **_ai_settings(),
        }
    )
    upgrade(settings, out=lambda message: None)
    provider = FakeAuthProvider()
    with psycopg.connect(url) as conn:
        seed_activity(conn, seed(conn, provider, TEST_PASSWORD))

    original_reset = provider.send_password_reset

    def send_and_print(email: str, redirect_to: str) -> None:
        # No email is sent locally: the reset link is printed here instead.
        original_reset(email, redirect_to)
        for sent_email, link, token in provider.sent_resets[-1:]:
            if sent_email == email.strip().lower():
                reset = f"{link}?token_hash={token}&type=recovery"
                print(f"RESET LINK {sent_email}: {reset}", flush=True)

    provider.send_password_reset = send_and_print  # type: ignore[method-assign]
    print(f"Database {name} on {args.server}", flush=True)
    print("Accounts:", ", ".join(sorted(provider.users)), flush=True)
    if settings.ai_configured:
        # Local tries only: the demo colleges start with EduConnect AI on (admins can
        # turn it off on the EduConnect AI page). Real colleges start with it off.
        with psycopg.connect(url) as conn:
            conn.execute("update public.institutions set ai_enabled = true")
        print(f"EduConnect AI: set up (model {settings.groq_model}), on", flush=True)
    else:
        print("EduConnect AI: not set up (GROQ_API_KEY and GROQ_MODEL)", flush=True)
    if not args.no_worker:
        # Same worker as production, with the mock providers: nothing leaves this machine.
        def run_worker() -> None:
            with psycopg.connect(url, autocommit=True) as worker_conn:
                Worker(
                    worker_conn, settings=settings, providers=build_providers(settings)
                ).run_forever()

        threading.Thread(target=run_worker, name="notification-worker", daemon=True).start()
        print("Notification worker running (mock email and WhatsApp providers)", flush=True)
    print(f"API on http://127.0.0.1:{args.port}", flush=True)

    def print_account_email(to_email: str, _name: str, subject: str, text: str) -> bool:
        # No email is sent locally: codes and links (local test tokens of the in-memory
        # sign-in stand-in, never a real one) are printed instead.
        print(f"ACCOUNT EMAIL {to_email}: {subject}", flush=True)
        for line in text.split("\n"):
            if "http" in line:
                print(f"ACCOUNT EMAIL LINK {to_email}: {line.split(': ', 1)[-1]}", flush=True)
        return True

    app = create_app(
        settings,
        auth_provider=provider,
        token_verifier=provider.verifier(),
        account_mailer=print_account_email,
    )
    app.run(host="127.0.0.1", port=args.port, debug=False)


if __name__ == "__main__":
    main()
