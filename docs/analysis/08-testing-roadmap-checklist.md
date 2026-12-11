# EduConnect – Testing Strategy, Development Roadmap and Implementation Checklist

## 1. Testing strategy

Synopsis §5 step 8: test login, data storage, attendance updates and notification delivery `[SYN p.24]`; Phase 5: verify functionality, data accuracy and the notification process `[SYN p.12]`.

### 1.1 Test pyramid

| Level                    | Tool                                                                                              | Scope                                                                                                                             | Runs                               |
| ------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Backend unit             | Pytest                                                                                            | Services: attendance %, threshold, fee status, dedupe keys, template rendering, recipient resolution, retry/backoff, scope guards | Every push                         |
| Backend API              | Pytest + Flask test client + fake repository (TrustTrip‑style in‑memory)                          | Request validation, status codes, response shapes                                                                                 | Every push                         |
| **Authorization matrix** | Pytest, parametrized                                                                              | Every endpoint × every role × in‑scope / out‑of‑scope object → expected 2xx / 403 / 404                                           | Every push (must stay green)       |
| DB / RLS                 | Pytest against **local Supabase** (CLI, Docker) or pgTAP                                          | RLS policies, constraints, RPC atomicity, `SKIP LOCKED` claim                                                                     | Every push (CI service) or nightly |
| Integration adapters     | Pytest with `responses`/`respx` mocks                                                             | Brevo and Meta request/response formats, signature verification, error mapping                                                    | Every push                         |
| Live provider smoke      | Pytest, env‑flag gated (`EDUCONNECT_LIVE_TESTS=1`)                                                | One real email + one real WhatsApp template to a test recipient                                                                   | Manual / pre‑release               |
| Frontend unit            | **Vitest + React Testing Library**                                                                | Components, forms, permission‑based rendering, hooks                                                                              | Every push                         |
| Type checks / lint       | `tsc --noEmit`, ESLint, Ruff, mypy (backend, gradual)                                             | —                                                                                                                                 | Every push                         |
| E2E                      | **Playwright** (Chromium, Firefox, WebKit + mobile viewport) against a seeded local/staging stack | Critical journeys below                                                                                                           | PR to main + nightly               |
| Accessibility            | `@axe-core/playwright`                                                                            | Every E2E page                                                                                                                    | With E2E                           |
| Performance              | k6 or Locust                                                                                      | Attendance save, dashboards, dispatcher throughput                                                                                | Before release                     |

### 1.2 Critical E2E journeys

1. Admin invites teacher, parent, student → each signs in and lands on the right dashboard.
2. Teacher takes attendance → student below 75% → parent sees in‑app alert in real time; delivery rows created for WhatsApp/email (mocked provider in CI).
3. Teacher enters and publishes marks → student and parent see them; a different parent cannot (404).
4. Admin creates fee record due in 3 days → scheduled job → reminder; Admin records payment → no further reminders.
5. Admin creates a document requirement → student and parent see the pending task; (upload, if approved) → Admin verifies → pending task cleared.
6. Authorized teacher publishes class announcement; unauthorized teacher cannot.
7. Delivery failure → retried → marked failed → Admin sees it and retries.
8. Password reset by email.

### 1.3 Test data rule

Tests use **seeded fixtures** created by scripts against a test database; the application itself never ships dummy data or falls back to it. Live tests never point at production.

### 1.4 Quality gates

- CI blocks merge on: failing tests, type errors, lint errors, authz matrix failures, secret scan hits.
- Coverage targets (proposed): ≥ 90% on `services/` (trigger, attendance, fees, notification logic); ≥ 80% backend overall; ≥ 70% frontend.

## 2. Development roadmap

The synopsis plans 8 weeks (Weeks 1–7 listed) `[SYN p.11]`. The phase plan below keeps the synopsis phases (Planning → Design → Development → Integration → Testing → Documentation) but is ordered by the module dependency matrix. Calendar duration depends on team size; week estimates assume the 3‑student team working part‑time and are **indicative**.

| Phase  | Name                        | Content                                                                                                                                                                                                                                                                                                                                                                                                         | Exit criteria                                                                                        | Synopsis week        |
| ------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------- |
| **0**  | Analysis & decisions        | This document set; resolve blocking ambiguities; start Meta Business verification + WhatsApp template drafts + Brevo sender/domain                                                                                                                                                                                                                                                                              | Decisions A‑01…A‑10 answered; approval to start                                                      | W1–W2 (done in part) |
| **1**  | Foundation                  | Monorepo; Supabase projects (dev/staging); base migrations (institutions, profiles, roles, permissions, audit, settings); Flask app factory, JWT verify, permission & scope framework, error format, health, rate limits, CORS; OpenAPI + TS client generation; staff & portal app shells with Supabase Auth sign‑in, role routing, `GET /me`; CI (lint, types, pytest, vitest); Render + Vercel staging deploy | A user of each role signs in on staging and sees an empty role dashboard; authz framework tests pass | W3                   |
| **2**  | Academic structure & people | Departments, programmes, years, semesters, classes, subjects, assignments; students, teachers, guardians, links; invites; validation; (bulk import if approved)                                                                                                                                                                                                                                                 | Admin can set up a real class with students and parents; parents see only their child                | W4–W5                |
| **3**  | Notification core           | Rules, templates, events, inbox + Realtime, outbox, dispatcher, Brevo email adapter + webhook, scheduler, admin delivery log                                                                                                                                                                                                                                                                                    | A test trigger produces an in‑app + email notification end‑to‑end on staging                         | W6                   |
| **4**  | Attendance                  | Sessions, records, corrections, % calculation, defaulters, student/parent views, NT‑01                                                                                                                                                                                                                                                                                                                          | E2E journey 2 green                                                                                  | W5–W6                |
| **5**  | Academic performance        | Assessments, marks grid, publish, remarks, progress view/report, NT‑04/05                                                                                                                                                                                                                                                                                                                                       | E2E journey 3 green                                                                                  | W5–W6                |
| **6**  | Fees                        | Fee records, payments, status views, NT‑02/03                                                                                                                                                                                                                                                                                                                                                                   | E2E journey 4 green                                                                                  | W5–W6                |
| **7**  | Forms & documents           | Requirements, submissions, (uploads), verification, NT‑06/07/08                                                                                                                                                                                                                                                                                                                                                 | E2E journey 5 green                                                                                  | W5–W6                |
| **8**  | Announcements               | Create, target, publish, feed, (attachments), NT‑09/10                                                                                                                                                                                                                                                                                                                                                          | E2E journey 6 green                                                                                  | W5–W6                |
| **9**  | WhatsApp channel            | Meta adapter, approved templates, status webhook, consent, fallback rules                                                                                                                                                                                                                                                                                                                                       | Real template delivered to a test parent on staging                                                  | W6                   |
| **10** | Dashboards & reports        | Complete admin/teacher/student/parent dashboards; reports; (export)                                                                                                                                                                                                                                                                                                                                             | All dashboard KPIs from live data                                                                    | W4/W6                |
| **11** | Hardening & release         | Full E2E + a11y + load tests, security review, backup/restore drill, production setup, runbooks, user guides                                                                                                                                                                                                                                                                                                    | Release checklist signed off                                                                         | W7                   |
| **12** | Documentation               | Final report, diagrams updated to the built system, presentation                                                                                                                                                                                                                                                                                                                                                | Submitted                                                                                            | W8 (implied)         |
| **13** | Optional / future           | Expo app, push, MFA, multilingual, online fees, parent–teacher messaging, multi‑institution, AI analysis                                                                                                                                                                                                                                                                                                        | Per approval                                                                                         | Post‑release         |

**External lead times to start in Phase 0:** Meta Business verification and WhatsApp template approval (days to weeks), Brevo domain authentication (DNS access needed), real data export from the college.

## 3. Implementation checklist

### Phase 0 – before any code (needs your input)

- [ ] Confirm stack override of synopsis (Flask + Supabase instead of FastAPI + MySQL/SQLite) and whether the synopsis document must be updated for the college (A‑01)
- [ ] Decide SMS channel: drop, defer to future, or add a provider (A‑03)
- [ ] Attendance threshold default and calculation basis: overall vs per subject, per lecture vs per day, which statuses count as present (A‑04, A‑10)
- [ ] Roles: 4 synopsis roles + Super Admin? fee clerk? how "authorized teacher" is granted (A‑06)
- [ ] Teachers in the staff dashboard (with Admin) or the portal (A‑29)
- [ ] Account provisioning: Admin invites only? (A‑07); parents without email (A‑08)
- [ ] Single college now but `institution_id` in schema? (A‑02)
- [ ] Scheduler and hosting tier for production (A‑24, R‑01)
- [ ] Who owns the Meta Business account, Brevo account and sending domain (R‑02, R‑05)
- [ ] Sample of the college's real academic structure (programme, class names, subjects, exam types) (A‑14, A‑18)

### Phase 1 – Foundation (first build phase)

- [ ] Create repo layout (`backend/`, `apps/staff`, `apps/portal`, `supabase/`, `packages/api-client`, `e2e/`, `docs/`)
- [ ] `.gitignore`, `.env.example` files (names only), README with setup steps
- [ ] Supabase dev + staging projects; Supabase CLI migrations: `institutions`, `profiles`, `roles`, `permissions`, `role_permissions`, `user_permissions`, `audit_logs`, `app_settings`, `admin_events`; RLS on all
- [ ] Disable public sign‑up; configure Auth email (Brevo SMTP), redirect URLs, JWT expiry
- [ ] Flask app factory, config by env, structured logging with PII redaction
- [ ] JWT verification (Supabase JWKS), profile/role loader, `@require_permission`, scope guard helpers, 404‑on‑out‑of‑scope
- [ ] Pydantic validation, error envelope, CORS allow‑list, Flask‑Limiter, security headers
- [ ] `GET /health`, `GET /health/ready`, `GET /api/v1/me`, `PATCH /api/v1/me`
- [ ] Audit writer service used by all mutating endpoints
- [ ] Super‑admin bootstrap CLI (`create_admin.py` pattern from TrustTrip)
- [ ] OpenAPI generation → `packages/api-client` TypeScript types
- [ ] Staff app shell: Supabase sign‑in, password reset, role‑based routes (Admin, Teacher), layout, empty dashboards wired to `/me`
- [ ] Portal app shell: sign‑in, password reset, role routes (Student, Parent), responsive layout
- [ ] Pytest harness (fake repo + local Supabase), authz matrix scaffold; Vitest setup; Playwright setup with a sign‑in test per role
- [ ] GitHub Actions CI: ruff, mypy, pytest, tsc, eslint, vitest, build; secret scan
- [ ] `render.yaml` (staging), Vercel projects for both apps (staging), env vars set in dashboards
- [ ] Phase 1 demo: four test users sign in on staging and see role‑correct empty dashboards

### Phases 2–12

Tracked through the feature IDs and FR checklist in `02-feature-inventory-and-checklists.md`; each phase ends with its E2E journey green and a short demo.
