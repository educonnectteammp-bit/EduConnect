"""Create the first college and its administrator in a new (production) database.

    python -m tasks.bootstrap_admin --college "Sharad Institute of Technology" \
        --code SIT --city Ichalkaranji --state Maharashtra \
        --admin-email office@example.org --admin-name "Office Superintendent"

    python -m tasks.bootstrap_admin --super-admin \
        --admin-email owner@example.org --admin-name "Platform Owner"

* The account is created in Supabase Auth with no password. The command then sends
  Supabase's password-reset email to that address (a link to STAFF_APP_URL
  /reset-password), so nobody but the administrator ever knows the password. This
  needs Supabase custom SMTP to be set up (DEPLOYMENT.md); --no-email skips it and the
  administrator uses "Forgot password" on the staff sign-in page instead.
* Safe to run again: an existing college (same code) and account are reused, never
  duplicated; it refuses to give an existing account a different role or college.
* Works in production (unlike database.seed). Nothing secret is printed.
"""

from __future__ import annotations

import argparse
import re
import sys

import psycopg

from config import ConfigError, load_settings
from database.connection import connection_kwargs
from services import audit_service
from services.auth.provider import AuthProvider

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
CODE_RE = re.compile(r"^[A-Z0-9_-]{2,20}$")


class BootstrapError(RuntimeError):
    pass


def bootstrap(
    conn: psycopg.Connection,
    provider: AuthProvider,
    *,
    email: str,
    name: str,
    super_admin: bool,
    college: str | None = None,
    code: str | None = None,
    city: str | None = None,
    state: str | None = None,
    designation: str | None = None,
) -> dict[str, str | None]:
    """Create or reuse the college and the administrator inside the caller's transaction."""
    email = email.strip().lower()
    if not EMAIL_RE.fullmatch(email):
        raise BootstrapError("--admin-email must be an email address.")
    if not 1 <= len(name.strip()) <= 200:
        raise BootstrapError("--admin-name is required.")
    role = "SUPER_ADMIN" if super_admin else "COLLEGE_ADMIN"
    institution_id: str | None = None
    if not super_admin:
        if not college or not code:
            raise BootstrapError("A college administrator needs --college and --code.")
        code = code.strip().upper()
        if not CODE_RE.fullmatch(code):
            raise BootstrapError("--code must be 2-20 capital letters, digits, '-' or '_'.")
        row = conn.execute(
            """
            insert into public.institutions (name, code, city, state)
            values (%s, %s, %s, %s)
            on conflict (code) do update set name = public.institutions.name
            returning id::text
            """,
            (college.strip(), code, city, state),
        ).fetchone()
        assert row is not None
        institution_id = row[0]

    existing = conn.execute(
        "select id::text, role, institution_id::text from public.profiles where lower(email) = %s",
        (email,),
    ).fetchone()
    if existing and (existing[1] != role or existing[2] != institution_id):
        raise BootstrapError(
            f"{email} already has an account with role {existing[1]}; refusing to change it."
        )
    user_id = provider.admin_find_user_id(email)
    if user_id is None:
        user_id = provider.admin_create_user(email, None)
    conn.execute(
        """
        insert into public.profiles (id, institution_id, role, email, full_name, status)
        values (%s, %s, %s, %s, %s, 'active')
        on conflict (id) do nothing
        """,
        (user_id, institution_id, role, email, name.strip()),
    )
    conn.execute(
        """
        insert into public.admin_users (profile_id, institution_id, designation)
        values (%s, %s, %s)
        on conflict (profile_id) do nothing
        """,
        (user_id, institution_id, designation),
    )
    audit_service.record(
        conn,
        "admin.bootstrap",
        actor_role="SYSTEM",
        institution_id=institution_id,
        entity_type="profile",
        entity_id=user_id,
        metadata={"role": role},
    )
    return {"user_id": user_id, "institution_id": institution_id, "role": role}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Create the first college administrator.")
    parser.add_argument("--admin-email", required=True)
    parser.add_argument("--admin-name", required=True)
    parser.add_argument("--designation", default="College administrator")
    parser.add_argument("--super-admin", action="store_true", help="platform-wide administrator")
    parser.add_argument("--college", help="college name (college administrator only)")
    parser.add_argument("--code", help="short college code, e.g. SIT")
    parser.add_argument("--city")
    parser.add_argument("--state", default="Maharashtra")
    parser.add_argument("--no-email", action="store_true", help="do not send the reset email")
    args = parser.parse_args(argv)

    try:
        settings = load_settings()
    except ConfigError as exc:
        print(exc, file=sys.stderr)
        return 2
    if not settings.database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 2
    from app import build_auth

    provider, _ = build_auth(settings)
    if provider is None:
        print("Supabase Auth is not configured.", file=sys.stderr)
        return 2
    try:
        with psycopg.connect(settings.database_url, **connection_kwargs(settings)) as conn:
            result = bootstrap(
                conn,
                provider,
                email=args.admin_email,
                name=args.admin_name,
                super_admin=args.super_admin,
                college=args.college,
                code=args.code,
                city=args.city,
                state=args.state,
                designation=args.designation,
            )
    except BootstrapError as exc:
        print(f"Bootstrap failed: {exc}", file=sys.stderr)
        return 1
    print(f"{result['role']} ready: {args.admin_email.strip().lower()}")
    if args.no_email:
        print(f"Next: open {settings.staff_app_url}, choose 'Forgot password' and set a password.")
        return 0
    provider.send_password_reset(
        args.admin_email.strip().lower(), f"{settings.staff_app_url.rstrip('/')}/reset-password"
    )
    print("A password-setup email has been sent (Supabase Auth). Check spam if it is missing.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
