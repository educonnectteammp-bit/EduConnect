# Database setup (Supabase PostgreSQL)

EduConnect keeps all data in one Supabase PostgreSQL database. The Flask API connects
to it directly (psycopg 3, TLS); the frontends never do. Supabase also provides Auth
(sign-in, password reset) and a private Storage bucket, both used only by the API.

Production project: **`edunet`**, region **South Asia (Mumbai), `ap-south-1`**, free plan.

## 1. Create the project

1. Supabase → New project. Region: **South Asia (Mumbai)** (click "Need a specific
   region?"; *Auto* may pick Tokyo).
2. Database password: click **Generate a password**, then **Copy** it into a password
   manager. Never paste it into chat, tickets or git.
3. **Untick "Enable Data API"**. EduConnect never uses PostgREST; with it off the
   tables cannot be reached with the public key at all. Leave the two other boxes
   unticked: the migrations handle grants and row-level security.

## 2. Connection string

Project → **Connect** → *Direct* → Connection string → **Session pooler** (not
"Direct connection", which is IPv6 only and unreachable from Render; not
"Transaction pooler", which breaks the backend's session features).

```
postgresql://postgres.<project-ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres
```

* Percent-encode special characters in the password (`@` → `%40`, `:` → `%3A`).
* Always use `DB_SSLMODE=require`.
* Put it in Render as `DATABASE_URL`, and locally in git-ignored `backend/.env` only.

## 3. Migrations

The schema is plain SQL in `backend/database/migrations/` (0001–0021, each with a
`.down.sql` rollback). `python -m database.migrate` records applied files in
`public.schema_migrations` and takes an advisory lock, so two deploys never migrate at
once.

```powershell
cd backend
python -m database.migrate status   # applied and pending
python -m database.migrate up       # apply all pending
```

On Render (free plan, no pre-deploy step) `python -m database.migrate up` runs at
every start, before gunicorn. It is a no-op when nothing is pending.
`migrate down` exists for development and refuses production.

Current production status: **21 of 21 applied, none pending** (checked 2026-12-12 with
`migrate status` and `/api/v1/health/ready`).

## 4. Row-level security and grants

The API connects as the database owner and enforces permissions itself
(`backend/services/permissions.py`); RLS is the second line of defence:

* `0002_platform.sql` revokes Supabase's default `anon` / `authenticated` grants on
  `public`, so new tables are not exposed by default.
* `0012_row_level_security.sql` enables RLS on every table and adds policies scoped
  by institution and role; later migrations add policies for their tables.
* `authenticated` gets `SELECT` only, filtered by those policies; `anon` gets nothing.

Verified on production: 65 tables, **RLS on 65**, 64 policies, **0 grants to `anon`**,
`authenticated` limited to `SELECT`.

Re-check at any time (SQL editor):

```sql
select count(*) filter (where not c.relrowsecurity) as tables_without_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r';

select count(*) as anon_grants
from information_schema.role_table_grants
where grantee = 'anon' and table_schema = 'public';
```

Both must be `0`.

## 5. Storage

* Bucket **`educonnect-private`**, **Public bucket: off**. Created 2026-12-12.
* No Storage policies are added on purpose: with no policy, only the service-role key
  (held by the API) can read or write. Files reach users only through API endpoints
  that check permissions and stream the file.
* Uploads are size- and type-checked by the API (`MAX_CONTENT_LENGTH`, document rules).

## 6. Auth settings

Authentication → Sign In / Providers:

* **Email**: on. **Allow new users to sign up: off** (only administrators create
  accounts). Anonymous sign-ins and manual linking: off. Confirm email: on (the API
  marks emails confirmed when an administrator creates an account).
* No social providers: EduConnect accounts are created by the college.

Authentication → URL Configuration:

* Site URL: the staff dashboard URL.
* Redirect URLs: `https://<admin>/reset-password` and `https://<portal>/reset-password`.

Authentication → Email Templates → **Reset Password**: the link must be

```html
<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery">Choose a new password</a>
```

Authentication → SMTP Settings: **custom SMTP through Brevo** (host
`smtp-relay.brevo.com`, port 587, Brevo SMTP login and SMTP key, sender = the verified
Brevo sender). Supabase's built-in mailer only delivers to project members and a few
messages an hour, so password-reset and first-administrator emails need this.

## 7. Backups and security

* **Free plan: no automatic backups.** Supabase's daily backups and point-in-time
  recovery need the Pro plan. Until then, take a manual dump before risky changes:

  ```powershell
  pg_dump "<session pooler URI>" --format=custom --no-owner --file educonnect-YYYYMMDD.dump
  ```

  and keep it somewhere private (it contains personal data).
* The free plan pauses a project after 7 days without activity; the Render service's
  traffic and background jobs keep it active.
* Change the database password immediately if it is ever exposed
  (Project Settings → Database → Reset database password), then update `DATABASE_URL`
  on Render and in `backend/.env`.
* Network restrictions (Project Settings → Database) can limit connections to known
  IPs; Render's free plan has no fixed outbound IP, so this is left open and access
  relies on the strong password + TLS.

## 8. First college and administrator

A new database has no college and no users. Create them with
`backend/tasks/bootstrap_admin.py` (see `ADMIN_GUIDE.md`, "First-time setup").
The development seed (`python -m database.seed`) refuses production.
