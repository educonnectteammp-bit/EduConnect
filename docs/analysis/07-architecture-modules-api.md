# EduConnect – Proposed Architecture, Module Dependencies, TrustTrip Comparison and API Plan

## 1. Synopsis architecture (what the college asked for)

Fig 6.1.1 has four layers `[SYN p.27–28]`:

```
Users: College Administration · Faculty · Students · Parents
        │
Presentation Layer (Web / Mobile): Dashboard · Login · Profile · Notifications · Reports
        │
Application Layer: Student Mgmt · Attendance · Fee Mgmt · Academic Performance · Form & Document Mgmt · Notification Module
        │                                         │
Centralized Database  ◀──────────────▶  Notification Service (Email / SMS / WhatsApp API) ──▶ Parents
(Student Records, Attendance, Fees, Marks, Forms…)
```

DFD‑1 diagram adds: rules/conditions entered by Admin/Teacher → **Process Updates** (checks notification history) → **Generate Notifications** (templates + personalization) → **Send Email / Send WhatsApp** → delivery status back → **Notification Logs** that parents can view.

## 2. Proposed system architecture (mandated stack)

```
 ┌───────────────────────────┐   ┌───────────────────────────┐   ┌─────────────────────────┐
 │ Staff Dashboard (Vercel)  │   │ Parent & Student Portal   │   │ Expo mobile app (OPT)   │
 │ React+Vite+TS+Tailwind    │   │ (Vercel) same stack       │   │ parents/students        │
 │ Admin + Teacher (A‑29)    │   │ responsive, PWA‑ready     │   │                         │
 └─────┬──────────────┬──────┘   └─────┬──────────────┬──────┘   └──────┬──────────────────┘
       │ supabase-js: │ HTTPS JSON      │ supabase-js: │ HTTPS JSON      │ HTTPS JSON
       │ Auth +       │ Bearer JWT      │ Auth +       │ Bearer JWT      │ Bearer JWT
       │ Realtime only│                 │ Realtime only│                 │
       ▼              ▼                 ▼              ▼                 ▼
 ┌──────────────┐  ┌────────────────────────────────────────────────────────────────────┐
 │ Supabase     │  │ Flask REST API  /api/v1   (Render, gunicorn)                       │
 │ Auth         │◀─┤  middleware: JWT verify → profile/role load → permission → scope   │
 │ (JWT issuer) │  │  blueprints: auth/me · academics · students · guardians · staff ·  │
 └──────────────┘  │  attendance · assessments · fees · forms · announcements ·         │
                   │  notifications · rules/templates · reports · audit · settings ·    │
                   │  webhooks · internal jobs · health                                 │
                   │  services: trigger engine · outbox dispatcher · channel adapters   │
                   │  (BrevoEmail, MetaWhatsApp, InApp) · storage signer · audit writer │
                   └───────┬───────────────────────┬──────────────────────┬─────────────┘
                           │ service_role          │ HTTPS                │ HTTPS
                           ▼                       ▼                      ▼
 ┌─────────────────────────────────────────┐  ┌───────────────┐  ┌─────────────────────────┐
 │ Supabase: Postgres (RLS on all tables)  │  │ Brevo API     │  │ Meta WhatsApp Cloud API │
 │ Storage (private buckets) · Realtime    │  │ + webhook ──┐ │  │ + status webhook ──┐    │
 └──────────────▲──────────────────────────┘  └─────────────┼─┘  └────────────────────┼────┘
                │                                            └──────▶ /api/v1/webhooks ◀┘
 ┌──────────────┴─────────────┐
 │ Scheduler (A‑24)           │  every 5 min: dispatch outbox; daily 07:00 IST: evaluate
 │ Render Cron / pg_cron      │  attendance, fees, forms, deadlines
 └────────────────────────────┘
```

### 2.1 Key architectural decisions (proposed)

| #    | Decision                                                                                                                                                                              | Reason                                                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| AD‑1 | Frontends use supabase‑js **only** for Auth and Realtime subscription. All data reads/writes go through Flask.                                                                        | One place for business rules, audit and authorization; matches TrustTrip; avoids leaking rules into RLS only         |
| AD‑2 | Two web apps: **Staff Dashboard** (Admin + Teacher) and **Parent & Student Portal**                                                                                                   | Matches mandated stack; different UX density; smaller attack surface on the public portal. Teacher placement is A‑29 |
| AD‑3 | Layered backend: `routes/` (HTTP only) → `services/` (business logic) → `repositories/` (DB) → `integrations/` (Brevo, WhatsApp, Storage)                                             | Testable; swaps providers; mirrors TrustTrip with an extra repository layer for clean tests                          |
| AD‑4 | **Transactional outbox** for notifications: triggers write `notifications` + `notification_deliveries` rows in the same DB transaction as the data change; a dispatcher sends them    | No lost or duplicate notifications even when Brevo/WhatsApp are down (NFR‑01, limitation p.33 #4)                    |
| AD‑5 | Triggers are **both** event‑driven (after attendance save, marks publish, announcement publish, form assignment) and **scheduled** (daily sweep for thresholds, due dates, deadlines) | Synopsis needs immediate alerts and "approaching deadline" reminders                                                 |
| AD‑6 | Business logic for transactions lives in Postgres functions (RPC) where atomicity across tables matters (e.g. save attendance + enqueue alert). Called from Flask via service role    | supabase‑py has no client‑side multi‑statement transactions                                                          |
| AD‑7 | API versioned at `/api/v1`, OpenAPI spec generated (flask‑smorest or apispec) → TypeScript types generated for both frontends                                                         | Contract shared across 3 clients; no drift                                                                           |
| AD‑8 | Repository layout = monorepo                                                                                                                                                          | One PR changes API + UI together                                                                                     |
| AD‑9 | `institution_id` on tenant tables from day 1 (single institution row) **if A‑02 approved**                                                                                            | Synopsis scalability + future multi‑institution without migration pain                                               |

### 2.2 Proposed repository layout

```
educonnect/
├── backend/                 Flask API (Python 3.12)
│   ├── app/__init__.py      create_app(), blueprints, error handlers
│   ├── app/routes/          one blueprint per module
│   ├── app/services/        business logic (attendance, triggers, dispatcher…)
│   ├── app/repositories/    Supabase queries / RPC calls
│   ├── app/integrations/    brevo.py, whatsapp.py, storage.py, auth.py
│   ├── app/security/        jwt.py, permissions.py, scopes.py, rate limits
│   ├── app/schemas/         request/response validation (pydantic)
│   ├── jobs/                scheduler entry points (run_due_triggers, dispatch_outbox)
│   ├── tests/               pytest (unit + API + authz matrix)
│   └── wsgi.py
├── supabase/
│   ├── migrations/          numbered SQL: schema, RLS, functions, seed of roles/permissions
│   └── tests/               RLS policy tests (pgTAP or pytest against local Supabase)
├── apps/
│   ├── staff/               React + Vite + TS + Tailwind (Admin, Teacher)
│   ├── portal/              React + Vite + TS + Tailwind (Parent, Student)
│   └── mobile/              Expo (optional, later)
├── packages/
│   ├── api-client/          generated TS client + types from OpenAPI
│   └── ui/                  shared design tokens/components
├── e2e/                     Playwright
├── docs/                    this analysis, ADRs, runbooks
├── render.yaml
└── .github/workflows/       CI
```

## 3. Modules and dependency matrix

| ID  | Module                                                                                         | Synopsis origin                                  |
| --- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| M01 | Identity & Access (auth, profiles, roles, permissions)                                         | DFD‑1 1.0; Security design p.25                  |
| M02 | Academic Structure (departments, programmes, years, semesters, classes, subjects, assignments) | Implied by attendance/marks per class            |
| M03 | Student Information Mgmt (students, teachers, guardians, links, requests)                      | Admin module; Student Mgmt; DFD‑1 2.0            |
| M04 | Attendance                                                                                     | Attendance module; DFD‑1 3.0                     |
| M05 | Fee Management                                                                                 | Fee Management (Fig 6.1.1)                       |
| M06 | Academic Performance                                                                           | Academic Performance; DFD‑1 3.0                  |
| M07 | Forms & Documents                                                                              | Form & Document Mgmt                             |
| M08 | Announcements                                                                                  | DFD‑1 4.0                                        |
| M09 | Notification Engine (rules, templates, triggers, outbox, inbox, logs)                          | Notification Module; DFD‑1 5.0 / diagram 2.0–3.0 |
| M10 | Dashboards & Reports                                                                           | Dashboard, Reports; DFD‑1 6.0                    |
| M11 | Audit, Settings & Admin                                                                        | Security design; p.33 limitation 6               |
| M12 | Database & Storage platform                                                                    | Database Module                                  |
| M13 | Delivery integrations (Brevo, WhatsApp, [SMS])                                                 | Notification Layer; DFD‑1 4.0/5.0                |

Dependency matrix — row module **depends on** column module (● hard dependency, ○ soft/optional):

| ↓ depends on →             | M01 | M02 | M03 | M04 | M05 | M06 | M07 | M08 | M09 | M10 | M11 | M12 | M13              |
| -------------------------- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---------------- |
| **M01** Identity           | –   |     |     |     |     |     |     |     |     |     | ○   | ●   | ○ (invite email) |
| **M02** Academic structure | ●   | –   |     |     |     |     |     |     |     |     | ●   | ●   |                  |
| **M03** Student info       | ●   | ●   | –   |     |     |     |     |     | ○   |     | ●   | ●   |                  |
| **M04** Attendance         | ●   | ●   | ●   | –   |     |     |     |     | ●   |     | ●   | ●   |                  |
| **M05** Fees               | ●   | ●   | ●   |     | –   |     |     |     | ●   |     | ●   | ●   |                  |
| **M06** Academic perf.     | ●   | ●   | ●   |     |     | –   |     |     | ●   |     | ●   | ●   |                  |
| **M07** Forms & docs       | ●   | ●   | ●   |     |     |     | –   |     | ●   |     | ●   | ●   |                  |
| **M08** Announcements      | ●   | ●   | ○   |     |     |     |     | –   | ●   |     | ●   | ●   |                  |
| **M09** Notifications      | ●   | ○   | ●   | ○   | ○   | ○   | ○   | ○   | –   |     | ●   | ●   | ●                |
| **M10** Dashboards         | ●   | ●   | ●   | ●   | ●   | ●   | ●   | ●   | ●   | –   | ○   | ●   |                  |
| **M11** Audit/settings     | ●   |     |     |     |     |     |     |     |     |     | –   | ●   |                  |
| **M12** DB/storage         |     |     |     |     |     |     |     |     |     |     |     | –   |                  |
| **M13** Integrations       |     |     |     |     |     |     |     |     |     |     | ○   | ○   | –                |

Notes:

- M09 reads M04–M08 data **through trigger providers** (each module registers its trigger evaluators with the engine), so the arrows M09→M04..M08 are "soft": the engine stays generic and modules plug in. This keeps M04–M08 from depending on each other.
- Build order that follows from the matrix: M12 → M01 → M11 → M02 → M03 → M09 (core, in‑app + email) → M04 → M06 → M05 → M07 → M08 → M13 (WhatsApp) → M10 (complete). Dashboards are built a slice at a time with each module, and finished last.

## 4. Comparison with TrustTrip AI

| Aspect              | TrustTrip AI                                                     | EduConnect (proposed)                                                                  | Reuse?                                                                                                      |
| ------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Clients             | Expo traveler app + React admin console                          | Staff dashboard + Parent/Student portal (web) + optional Expo                          | Pattern reused; EduConnect's primary end‑user client is **web**, not mobile                                 |
| Backend             | Flask 3.1, gunicorn, blueprints, services                        | Same, plus repository layer and `/api/v1` versioning                                   | ✅ Structure reused                                                                                         |
| End‑user auth       | **Custom opaque server sessions + Argon2id** (not Supabase Auth) | **Supabase Auth for all roles** (mandated)                                             | ❌ Different. Lockout, session revocation and reset come from Supabase Auth settings instead of custom code |
| Admin auth          | Supabase JWT + `admin_users` table + per‑role permissions        | Supabase JWT + `profiles` + `role_permissions` for **all** roles                       | ✅ Same pattern, generalized                                                                                |
| Authorization depth | Mostly role‑level (admin roles) + session identity for travelers | Role + **object scope** (ASSIGNED / LINKED / OWN) on every request                     | ⚠ EduConnect needs much stricter row‑level checks (minors' data)                                            |
| Database            | Supabase Postgres, SQL migrations 001–009, RLS                   | Same; migrations in `supabase/migrations` managed by Supabase CLI                      | ✅                                                                                                          |
| Realtime            | `admin_events` table to admin console                            | Per‑user `notifications` inbox + staff `admin_events`                                  | ✅ Extended                                                                                                 |
| Storage             | Guide/product photos, profile photos                             | Student documents (sensitive), attachments, photos → **private buckets + signed URLs** | ⚠ Stricter                                                                                                  |
| Email               | Brevo for password reset                                         | Brevo for all email notifications + delivery webhooks                                  | ✅ Extended                                                                                                 |
| Messaging           | Twilio Verify SMS codes, Expo push                               | **Meta WhatsApp Cloud API** templates + status webhooks; SMS unresolved                | ❌ New integration                                                                                          |
| Background work     | Synchronous calls; periodic app check‑ins                        | **Scheduler + transactional outbox** required for reminders                            | ❌ New. TrustTrip has no scheduled jobs; Render free sleep matters more here                                |
| AI, maps, payments  | Groq, OSRM, Leaflet, Razorpay                                    | Not in release 1 (AI and online fees are FUTURE; Razorpay pattern reusable for FS‑04)  | Later                                                                                                       |
| Testing             | 225 pytest unit tests with in‑memory Supabase; jest; tsc         | Pytest (fake repo + local Supabase for RLS), Vitest, **Playwright E2E**, authz matrix  | ✅ Extended                                                                                                 |
| Hosting             | Render (free), Vercel, EAS                                       | Render, Vercel (2 projects), EAS later                                                 | ✅; free‑tier sleep is a risk (R‑01)                                                                        |
| Audit               | Admin actions audit log                                          | Audit log on all writes to student data                                                | ✅ Extended                                                                                                 |
| Design system       | Lavender glass                                                   | Not specified for EduConnect; TrustTrip tokens are **not** assumed (A‑31)              | ?                                                                                                           |

**Lessons carried over from the TrustTrip README:** backend‑only secrets; CORS locked to known origins; permissions mirrored in the UI but enforced by the API; idempotent migrations; live integration tests only behind an env flag against a separate Supabase project; health endpoint; documented free‑tier limits (Render sleep, Brevo spam without a custom domain).

## 5. API module plan

Base: `https://<render-host>/api/v1`. JSON. `Authorization: Bearer <Supabase JWT>` on every route except health and webhooks. Pagination `?page=&page_size=` (max 100). Errors: `{ "error": { "code", "message", "details" } }`. All list endpoints filter by the caller's scope automatically.

| Blueprint                 | Endpoints (method path)                                                                                                                                                                                                            | Allowed roles (scope)                                              |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **health**                | `GET /health`, `GET /health/ready` (DB + provider config check)                                                                                                                                                                    | Public                                                             |
| **me**                    | `GET /me` (profile, role, permissions, linked students), `PATCH /me` (contact fields)                                                                                                                                              | All                                                                |
| **users**                 | `GET/POST /users`, `GET/PATCH /users/{id}`, `POST /users/{id}/invite`, `POST /users/{id}/deactivate`, `POST /users/{id}/reactivate`                                                                                                | Admin, Super Admin                                                 |
| **academics**             | CRUD `/departments`, `/programs`, `/academic-years`, `/semesters`, `/classes`, `/subjects`, `/teaching-assignments`                                                                                                                | Admin write; Teacher/Student/Parent scoped read                    |
| **students**              | `GET/POST /students`, `GET/PATCH /students/{id}`, `POST /students/{id}/deactivate`, `GET /students/{id}/summary` (attendance %, fees, pending forms, latest marks)                                                                 | Admin all; Teacher ASSIGNED read; Student OWN; Parent LINKED       |
| **guardians**             | `GET/POST /guardians`, `GET/PATCH /guardians/{id}`, `POST/DELETE /students/{id}/guardians/{gid}`                                                                                                                                   | Admin; Parent OWN read/limited update                              |
| **staff**                 | `GET/POST /teachers`, `GET/PATCH /teachers/{id}`                                                                                                                                                                                   | Admin; Teacher OWN                                                 |
| **imports** (OPT)         | `POST /imports/students:dry-run`, `POST /imports/students:commit`, `GET /imports/{id}`                                                                                                                                             | Admin                                                              |
| **attendance**            | `POST /attendance/sessions` (with records), `GET /attendance/sessions?class_id&subject_id&date`, `PATCH /attendance/sessions/{id}`, `GET /students/{id}/attendance?from&to`, `GET /attendance/defaulters?class_id`                 | Teacher ASSIGNED write; Admin all; Student OWN; Parent LINKED read |
| **assessments**           | CRUD `/assessments`, `PUT /assessments/{id}/marks` (bulk grid), `POST /assessments/{id}/publish`, `GET /students/{id}/marks`, `GET /students/{id}/progress-report`, CRUD `/students/{id}/remarks`                                  | Teacher ASSIGNED; Admin; Student/Parent published read             |
| **fees**                  | CRUD `/fee-structures` (OPT), `GET/POST /students/{id}/fees`, `PATCH /fees/{id}`, `POST /fees/{id}/payments`, `GET /students/{id}/fees`                                                                                            | Admin (or Fee Clerk); Parent LINKED; Student OWN (A‑12)            |
| **forms**                 | CRUD `/form-requirements`, `GET /form-requirements/{id}/submissions`, `PATCH /submissions/{id}` (verify/reject), `POST /submissions/{id}/upload-url` (OPT), `GET /students/{id}/pending-tasks`                                     | Admin; Teacher read; Student/Parent own/linked                     |
| **announcements**         | CRUD `/announcements`, `POST /announcements/{id}/publish`, `GET /announcements/feed`, `POST /announcements/{id}/attachments/upload-url` (OPT)                                                                                      | Admin; Teacher with `announcements:publish`; all read AUDIENCE     |
| **notifications (inbox)** | `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/{id}/read`, `POST /notifications/read-all`                                                                                                           | All (own)                                                          |
| **notification admin**    | CRUD `/notification-rules`, CRUD `/notification-templates`, `POST /notification-templates/{id}/preview`, `GET /notification-deliveries?status&channel`, `POST /notification-deliveries/{id}/retry`, `POST /messages` (manual, OPT) | Admin                                                              |
| **consent** (OPT)         | `GET/PUT /guardians/{id}/channel-preferences`                                                                                                                                                                                      | Parent OWN; Admin                                                  |
| **requests** (A‑13)       | `POST /student-requests`, `GET /student-requests`, `PATCH /student-requests/{id}`                                                                                                                                                  | Student/Parent create; Admin resolve                               |
| **reports**               | `GET /reports/attendance`, `/reports/fees`, `/reports/marks`, `/reports/forms`, `/reports/notifications`, `?format=csv` (OPT)                                                                                                      | Admin; Teacher ASSIGNED                                            |
| **dashboard**             | `GET /dashboard/admin`, `/dashboard/teacher`, `/dashboard/student`, `/dashboard/parent?student_id`                                                                                                                                 | Role‑specific                                                      |
| **audit**                 | `GET /audit-logs?entity&actor&from&to`                                                                                                                                                                                             | Admin / Super Admin                                                |
| **settings**              | `GET/PATCH /settings`                                                                                                                                                                                                              | Admin (subset), Super Admin                                        |
| **webhooks**              | `GET /webhooks/whatsapp` (Meta verify challenge), `POST /webhooks/whatsapp` (X‑Hub‑Signature‑256 verified), `POST /webhooks/brevo` (secret token verified)                                                                         | Providers only                                                     |
| **internal jobs**         | `POST /internal/jobs/evaluate-triggers`, `POST /internal/jobs/dispatch-outbox` (shared‑secret header, not exposed via CORS)                                                                                                        | Scheduler only                                                     |
