# Deploying EduConnect

| Part | Host | Plan | Address |
| --- | --- | --- | --- |
| Database, Auth, Storage | Supabase project `edunet`, Mumbai | Free | `https://ezooxvmtvlxkottkqcqn.supabase.co` (backend only) |
| Backend API (Flask + gunicorn) | Render web service `educonnect-api`, Singapore | Free | https://educonnect-api-k5fw.onrender.com |
| Staff dashboard (`admin/`) | Vercel project `educonnect-admin` | Hobby | https://educonnect-admin-two.vercel.app |
| Parent/student portal (`portal/`) | Vercel project `educonnect-portal` | Hobby | https://educonnect-portal-vert.vercel.app |
| Email | Brevo | Free | sender: `EduConnect <educonnect.team.mp@gmail.com>` |
| WhatsApp | Meta WhatsApp Cloud API (test number +1 555 632 3939) | Free tier | Working: 13 templates approved, test message received 16 Dec (test number must be registered once with a PIN) |
| Android app | Expo EAS build | Free | APK 1.3.0 (versionCode 4): https://expo.dev/artifacts/eas/bg3Tr0lZcR7ZLCR4_zDyDa_JSb8jmiveyyZavAtF3VE.apk (build `287c4d00`, 26 Dec; installs as an update over 1.0.0 to 1.2.0). Do not use 1.2.0: it opens to a blank screen |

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

Set up 13 Dec 2026 in this order. **The API refuses to start in production if
`BREVO_API_KEY` is set without `BREVO_SENDER_EMAIL` and `BREVO_WEBHOOK_SECRET`**, so add
the key last, in the save that deploys.

1. Brevo account → **Settings → Senders, domains, IPs → Add sender**. Without an own
   domain the sender is a Gmail address: Brevo warns "freemail domain is not
   recommended" and some mail may land in spam (Gmail's DMARC policy). Confirm the
   6-digit code Brevo emails to it. With a domain, authenticate it (SPF, DKIM, DMARC).
2. Render → Environment → add `BREVO_SENDER_EMAIL` (the verified sender) and
   `BREVO_WEBHOOK_SECRET` (use Render's **Generate** button), then **Save only**.
   `BREVO_SENDER_NAME` already comes from the blueprint (`EduConnect`).
3. Brevo → **Settings → Webhook** (Plugins & Integrations → Webhooks) → **Add webhook →
   Outbound**: URL `https://<api>/api/v1/webhooks/brevo`, authentication **Token** =
   the `BREVO_WEBHOOK_SECRET` value (copy it from Render), event category
   **Transactional email**, all events on (the API uses delivered, bounces, blocked,
   invalid, error, deferred, opens and clicks, unsubscribed and complaints; others are
   ignored).
4. Brevo → **Settings → SMTP & API → API keys → Generate API key**: access
   **Restricted**, permission **Transactional email: All**, everything else None (the
   API only calls `POST /v3/smtp/email`). Leave Brevo's IP blocking off: Render's
   outgoing addresses change. Paste the key as `BREVO_API_KEY` on Render → **Save,
   rebuild, and deploy**.
5. Check: the webhook answers 401 to a request without the token (503 means the secret
   is not live).
6. Brevo → **SMTP & API → SMTP → Generate SMTP key** (a separate key from the API key).
   Supabase → **Authentication → Emails → SMTP Settings** → enable custom SMTP: sender
   the verified address, name `EduConnect`, host `smtp-relay.brevo.com`, port 587,
   username the SMTP **Login** Brevo shows (`…@smtp-brevo.com`), password the SMTP key.
   Supabase's sign-in email limit rises from 2 to 30 an hour.
7. Only then can the templates be edited: **Emails → Templates → Reset password** must
   link to `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery` (see
   `DATABASE_SETUP.md`). Supabase's default `{{ .ConfirmationURL }}` link does not work
   with the EduConnect reset page.

While the database holds the demo colleges, their **Email notifications** setting is
off: every demo address is `@educonnect.test`, which cannot receive mail, and sending to
it would count as invalid or bounced sends against the new Brevo account. Switch it on
(staff dashboard → Settings) for real colleges only.

## WhatsApp (Meta Cloud API)

What production uses (set up 13 Dec 2026):

| Item | Value |
|---|---|
| Business portfolio | EduConnect (id 29367452219584709), unverified |
| Meta app | EduConnect (app id 2162087905181461), WhatsApp use case, unpublished |
| Test number | +1 555 632 3939, Phone number ID `1495019057029123` |
| WhatsApp Business Account | `28727911026883666` ("Test WhatsApp Account") |
| Token | System user **EduConnect API** (Admin), full control of the app and the WhatsApp account; token never expires |
| Webhook | `https://educonnect-api-k5fw.onrender.com/api/v1/webhooks/whatsapp`, verified; subscribed to messages, template status and quality, account and phone-number updates |

Steps, in the order that works:

1. business.facebook.com → create the **business portfolio** (a brand-new Facebook
   account must wait about an hour first).
2. developers.facebook.com → **Create app** → use case "Connect with customers through
   WhatsApp" → pick the portfolio.
3. Use cases → Customise → **Step 1. Try it out** → Continue (accepts Meta's WhatsApp
   terms) → copy the test number's **Phone number ID** and **WhatsApp Business Account
   ID**.
4. On Render add `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID` and
   `WHATSAPP_VERIFY_TOKEN` (Generate), **Save only**. WhatsApp stays off: the provider
   switches to `meta` only once `WHATSAPP_ACCESS_TOKEN` is set.
5. Business settings → **System users** → Add (accept the non-discrimination policy) →
   Admin → **Assign assets**: the app (Manage app) and the WhatsApp account
   (Everything) → **Generate token**: expiry Never, `whatsapp_business_messaging` and
   `whatsapp_business_management`. Do not use the Try-it-out token: it expires in 24 h.
6. App settings → Basic → **App secret** → Show.
7. On Render add `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_APP_SECRET` → **Save, rebuild,
   and deploy**. Check: the API starts (all five values are required in production),
   a wrong verify token gets 403 and an unsigned webhook post 401.
8. Step 2. Production setup → **Configure Webhooks**: the callback above, verify token
   = `WHATSAPP_VERIFY_TOKEN` → Verify and save.
9. WhatsApp Manager → Message templates → **Create template**, language English (`en`),
   one per EduConnect template (texts in `backend/services/notifications/catalogue.py`).
   Meta's editor turns `{{` into the next numbered variable. Meta refuses a text that
   ends with a variable or has "too many variables for its length", so the texts end
   "– {{college}} via EduConnect." 10 are **Utility**; form incomplete, announcement
   and academic update were flagged as marketing by Meta and are **Marketing**
   (higher price, need the recipient's opt-in, and Meta may limit them in India).
10. When approved: in each college, admin **Notifications → Templates** → map each
    template (Meta name, language `en`, parameters in order) → **Check WhatsApp
    approval**; switch the WhatsApp channel on in Settings.
11. Add up to 5 recipient numbers (Step 1 → To → Manage phone number list), each
    verified with a code.

Limits while the app is unpublished and the business unverified: only the test number
and verified recipients work, and Meta sends only test webhooks, so delivered/read
updates do not reach the API (the delivery log stays at "accepted"). Publishing the app
needs a privacy policy URL; an own number needs business verification and display-name
review.

## Android app (Expo EAS)

Set up 13 Dec 2026. See also `mobile/README.md`.

| Part | Value |
| --- | --- |
| Expo project | `@educonnectteammps-team/educonnect`, id `4637161f-68d2-49c0-bf17-bb42cdca44f0` (in `eas.json` as `EAS_PROJECT_ID`; `owner` in `app.config.ts`) |
| Android package | `org.educonnect.mobile` |
| Firebase project | `educonnect-5c1f6` (Spark, no Analytics) |
| Signing | upload keystore created and stored by EAS (Credentials → Android) |
| Push | FCM V1 service-account key uploaded to the Expo project; the API's `NOTIFY_PUSH_PROVIDER` defaults to `expo` in production |

Steps, for a new setup:

1. `npx eas login` (the account that should own the app), then
   `npx eas init --account <account>`. `app.config.ts` is dynamic, so put the printed
   id in `eas.json` (`EAS_PROJECT_ID` in every profile) and set `owner`.
2. The `preview` (APK) and `production` (AAB) profiles carry
   `EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_PORTAL_URL` and `EAS_PROJECT_ID`, and name
   their EAS `environment`.
3. Firebase → new project → add the Android app `org.educonnect.mobile` → download
   `google-services.json` into `mobile/` (git-ignored) →
   `eas env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json
   --environment preview --environment production --visibility sensitive`
   (commands outside `eas build` need `EAS_PROJECT_ID` set in the shell).
4. Firebase → Project settings → Service accounts → **Generate new private key** →
   expo.dev → project → Credentials → Android → **FCM V1 service account key** →
   upload; delete the downloaded file.
5. `eas build -p android --profile preview` (APK to install directly) or
   `--profile production` (AAB for Google Play). Check with
   `eas config --profile preview --platform android` that `pushConfigured` is true.

## Rolling back

* Render → service → Events → pick a previous deploy → **Rollback**.
* Vercel → Deployments → previous deployment → **Promote to Production**.
* Database: migrations only move forward in production; restore from a dump
  (`DATABASE_SETUP.md` §7) if ever needed.
