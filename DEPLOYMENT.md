# Deploying EduConnect

| Part | Host | Plan | Address |
| --- | --- | --- | --- |
| Database, Auth, Storage | Supabase project `edunet`, Mumbai | Free | `https://ezooxvmtvlxkottkqcqn.supabase.co` (backend only) |
| Backend API (Flask + gunicorn) | Render web service `educonnect-api`, Singapore | Free | https://educonnect-api-k5fw.onrender.com |
| Staff dashboard (`admin/`) | Vercel project `educonnect-admin` | Hobby | https://educonnect-admin-two.vercel.app |
| Parent/student portal (`portal/`) | Vercel project `educonnect-portal` | Hobby | https://educonnect-portal-vert.vercel.app |
| Email | Brevo | Free | sender: _SENDER_ |
| WhatsApp | Meta WhatsApp Cloud API (test number) | Free tier | _WHATSAPP_ |
| Android app | Expo EAS build | Free | _APK_ |

Variables are listed in `ENVIRONMENT_VARIABLES.md`; the database in
`DATABASE_SETUP.md`. **Secrets are typed only into the provider dashboards** (Render
Environment, Vercel settings, EAS credentials), never committed.

## Order of work

1. Supabase (`DATABASE_SETUP.md`): project, migrations, RLS check, private bucket, auth settings.
2. Render backend, with Supabase settings; check `/api/v1/health/ready`.
3. Vercel frontends with `VITE_API_BASE_URL` = the Render URL.
4. Back on Render: `STAFF_APP_URL`, `PORTAL_APP_URL`, `CORS_ORIGINS` = the Vercel URLs.
   Back on Supabase: Site URL and redirect URLs = the Vercel URLs.
5. Brevo, then WhatsApp, then the mobile build.
6. First administrator (`ADMIN_GUIDE.md`, "First-time setup").
7. Production tests (`TESTING_REPORT.md`).

## Backend on Render (free plan)

1. Push the repository to GitHub (`main`). Render builds from GitHub. The live
   service was created from the public repository URL without connecting a GitHub
   account, so it does **not** deploy on push: after pushing, open the service and use
   **Manual Deploy → Deploy latest commit** (or connect GitHub to enable auto-deploy).
2. Render → **New → Blueprint** → connect the repository → Blueprint file
   `deployment/render.yaml` → it proposes one free web service `educonnect-api`.
3. Fill the `sync: false` values (secrets pasted by the owner):
   `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   `STAFF_APP_URL`, `PORTAL_APP_URL`, `CORS_ORIGINS`, and the Brevo / WhatsApp /
   Expo values when those channels are ready (empty = channel off).
4. Deploy. The start command applies pending migrations, then starts
   `gunicorn "app:create_app()" --workers 1 --threads 8`. Health check: `/api/v1/health`.
5. Check: `curl https://<api>/api/v1/health/ready` → `"status": "ready"`, database ok,
   migrations applied with none pending.

What the free plan means (ADR-054):

* No background workers or cron jobs: `RUN_BACKGROUND_JOBS=true` runs the
  notification worker (every 15 s), reminders (every 10 min) and the fee run (hourly)
  in a thread of the web process, guarded by a database lock.
* The service sleeps after ~15 minutes without requests; the next request waits about
  a minute. Messages and reminders queued meanwhile go out when it wakes.
* No pre-deploy step, so migrations run at start-up.
* Gunicorn runs one process so the in-memory login rate limit is shared.

### Upgrading later

Set `plan: starter` (always on). Move migrations to `preDeployCommand: python -m
database.migrate up`, add a `worker` service running `python -m
tasks.notification_worker` and cron jobs for `python -m tasks.communications`
(`*/10 * * * *`) and `python -m tasks.fee_daily` (daily), then set
`RUN_BACKGROUND_JOBS=false`. A Redis `RATELIMIT_STORAGE_URI` allows several gunicorn
workers.

## Frontends on Vercel

For each of `admin` and `portal`:

1. Vercel → **Add New → Project** → import the GitHub repository.
2. **Root Directory**: `admin` (or `portal`). Framework: Vite (set by `vercel.json`).
   Under **Build and Output Settings** override **Install Command** with
   `cd .. && npm ci`: the app depends on the npm workspace at the repository root
   (`packages/`, TypeScript, Vite). Without it the build fails with
   `tsc: command not found`.
3. Environment variable `VITE_API_BASE_URL` = the Render URL (no trailing slash), for
   Production and Preview.
4. Deploy. `vercel.json` in each folder rewrites every path to `index.html` (SPA
   routing) and sets security headers (CSP, HSTS, X-Frame-Options DENY, nosniff).
5. A custom domain can be added under Project → Settings → Domains; then update
   `STAFF_APP_URL` / `PORTAL_APP_URL` / `CORS_ORIGINS` on Render and the Supabase
   redirect URLs.

## Email (Brevo)

1. Brevo account → **Senders, domains & dedicated IPs → Senders** → add the sender
   address and confirm the code Brevo emails to it. Without an own domain the sender
   is a Gmail address: Brevo shows a warning, and some mail may land in spam (Gmail's
   DMARC policy). With a domain, authenticate it (SPF, DKIM, DMARC records).
2. **SMTP & API → API keys** → create a key → paste it as `BREVO_API_KEY` on Render;
   set `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`.
3. Choose a long random `BREVO_WEBHOOK_SECRET` and set it on Render.
4. **Transactional → Settings → Webhooks** → add
   `https://<api>/api/v1/webhooks/brevo`, events delivered, soft bounce, hard bounce,
   blocked, spam, invalid, opened (optional); authentication **Bearer token** = the
   secret.
5. **SMTP & API → SMTP**: use these SMTP credentials in Supabase → Authentication →
   SMTP Settings (host `smtp-relay.brevo.com`, port 587) so password-reset emails work.

## WhatsApp (Meta Cloud API)

1. developers.facebook.com → create an app (type Business) → add **WhatsApp**.
2. API Setup gives a **test phone number**, its Phone number ID and the WhatsApp
   Business Account ID. Add up to 5 recipient numbers and verify each with the code
   Meta sends.
3. Token: create a **system user** in Business Settings with the WhatsApp permissions
   and generate a permanent token (the API Setup token expires after 24 hours).
4. App settings → Basic → **App secret**.
5. On Render: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`,
   `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_APP_SECRET`, and a random
   `WHATSAPP_VERIFY_TOKEN`.
6. WhatsApp → Configuration → Webhook: callback `https://<api>/api/v1/webhooks/whatsapp`,
   verify token = `WHATSAPP_VERIFY_TOKEN`; subscribe to **messages**.
7. Templates: create the EduConnect templates in WhatsApp Manager; Meta reviews them
   (minutes to days). The admin **Notifications → Templates** page syncs approvals.

Needs Meta's manual approval before real use: business verification, an own phone
number with display-name review, and template review. Until then only the test number
and verified recipients work.

## Android app (Expo EAS)

See `mobile/README.md`. In short: `eas init` (EAS project id), Firebase project with
an Android app `org.educonnect.mobile` → `google-services.json` (EAS file variable) and
an FCM V1 service-account key (`eas credentials`), `EXPO_PUBLIC_API_BASE_URL` and
`EXPO_PUBLIC_PORTAL_URL` in the `production` profile, then
`eas build -p android --profile production` (AAB for Play) or `--profile preview` (APK).
EAS creates and stores the upload keystore.

## Rolling back

* Render → service → Events → pick a previous deploy → **Rollback**.
* Vercel → Deployments → previous deployment → **Promote to Production**.
* Database: migrations only move forward in production; restore from a dump
  (`DATABASE_SETUP.md` §7) if ever needed.
