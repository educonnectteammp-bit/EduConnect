# EduConnect

**Smart College Management and Parent Notification System**: a centralized platform for
D.K.T.E. Society's Yashwantrao Chavan Polytechnic, Ichalkaranji, connecting college
administration, teachers, students and parents, with automatic parent notifications for
attendance, fees, marks, forms and deadlines.

> **Status: Phase 8 (automated notification engine).** In place:
>
> - the relational schema: 61 tables, 18 reversible migrations, row-level security;
> - Supabase Auth sign-in through the API, with role- and scope-based authorization;
> - the college admin dashboard (Phase 3), attendance (Phase 4), fees (Phase 5),
>   examinations and results (Phase 6), and forms, documents, announcements and events
>   (Phase 7);
> - Phase 8, the **notification engine**:
>   - **triggers**: attendance shortage, fee deadlines and overdue fees, payments, results,
>     academic updates, incomplete forms and form deadlines, announcements, and schedule
>     changes. Each can be switched on or off, with channels set per college;
>   - **channels**: in-app always, email through Brevo, and WhatsApp through the Meta Cloud
>     API with approved templates only;
>   - **consent**: email opt-out per category; WhatsApp only after a recorded opt-in for the
>     number on file; STOP replies honoured; quiet hours;
>   - **delivery**: a background worker plans and sends each message, with idempotency
>     keys, retries with exponential backoff, a dead state, a circuit breaker and a rate
>     limit. Provider acceptance and delivery are tracked separately, through webhooks;
>   - **dashboard**: delivery figures by channel, trigger and day, a delivery log with
>     manual retry, per-student and per-parent history, CSV and PDF reports, an editable
>     template library and a consent card on each parent's page.
>
> Online payment and SMS are not built. Phase reports are in
> [`docs/reports/`](docs/reports/); the latest is
> [`phase-8-report.md`](docs/reports/phase-8-report.md).

## Repository layout

```
EduConnect/
├── admin/                 Staff dashboard (Admin, Teacher) – React + Vite + TS + Tailwind
├── portal/                Parent & student portal – React + Vite + TS + Tailwind
├── mobile/                Optional Expo app (scaffold notes only, future scope)
├── packages/
│   ├── ui/                Design tokens, Tailwind theme, shared components and layouts
│   ├── api-client/        Typed client for /api/v1, auth session store, React Query hooks
│   └── screens/           Screens both apps share: sign-in, password reset, account,
│                          route guard, student record, notice feed, events, timelines
├── backend/               Flask REST API (Python 3.12)
│   ├── app.py             App factory: create_app()
│   ├── config/            Typed settings per environment (development/production/testing)
│   ├── routes/            Blueprints, all mounted under /api/v1
│   ├── services/          Business logic
│   ├── models/            Typed response/domain models
│   ├── middleware/        Request id + access log, CORS, security headers, auth, rate limits
│   ├── utils/             Response envelope, API errors, structured logging
│   ├── database/          Connection pool, migration runner, migrations/*.sql
│   ├── tasks/             Scheduled jobs: fee_daily, communications (reminders), local_demo
│   └── tests/             Pytest suite
├── deployment/            Render blueprint + deployment guide (Render, Vercel, Supabase)
└── docs/                  Analysis (SRS etc.), architecture decisions, reports
```

## Prerequisites

- **Node.js 20.19+** (tested with 24) and npm 10+
- **Python 3.12** (Windows: `py -3.12`)
- A **PostgreSQL** database: a Supabase project (recommended) or any local Postgres 13+

## First-time setup

```bash
# 1. Frontend workspaces (admin, portal, packages/*)
npm install

# 2. Backend
cd backend
py -3.12 -m venv .venv            # macOS/Linux: python3.12 -m venv .venv
.venv\Scripts\activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
copy .env.example .env            # macOS/Linux: cp .env.example .env
```

Edit `backend/.env`: set `DATABASE_URL` to your Supabase **session pooler** URI
(_Project Settings → Database → Connection string_) and `DB_SSLMODE=require` for Supabase.

```bash
# 3. Create the schema (from backend/, venv active)
python -m database.migrate up
python -m database.migrate status

# 4. Optional: demo data (development only; needs the Supabase Auth settings in .env)
set SEED_USER_PASSWORD=<choose a password>   # macOS/Linux: export SEED_USER_PASSWORD=...
python -m database.seed            # add --no-activity to skip sample attendance, fees, exams, forms and notifications
```

Sign-in needs a Supabase project: set `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` in `backend/.env` and configure Supabase Auth as described in
[`deployment/README.md`](deployment/README.md) §1. Without them the API runs, but `/auth/*`
answers `503 auth_not_configured`.

## Running locally

| What                    | Command (from the repository root unless noted)                   | URL                                 |
| ----------------------- | ----------------------------------------------------------------- | ----------------------------------- |
| API                     | `cd backend && .venv\Scripts\python app.py`                       | http://localhost:5000/api/v1/health |
| Staff dashboard         | `npm run dev:admin`                                               | http://localhost:5173               |
| Parent & student portal | `npm run dev:portal`                                              | http://localhost:5174               |
| Notification worker     | `cd backend && .venv\Scripts\python -m tasks.notification_worker` | sends queued email and WhatsApp     |

The frontends call `http://localhost:5000` by default in development. To change it, copy
`admin/.env.example` (or `portal/.env.example`) to `.env.local` and set `VITE_API_BASE_URL`.

### API endpoints

Every endpoint except health, login, refresh and password forgot/reset needs
`Authorization: Bearer <access token>`. Records outside the caller's scope answer `404`.

| Method                | Path                                                                         | Who                                                         | Purpose                                                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                   | `/api/v1/health`                                                             | public                                                      | Liveness (no database access); Render health check                                                                                           |
| GET                   | `/api/v1/health/ready`                                                       | public                                                      | Database reachable + all migrations applied (200 / 503)                                                                                      |
| POST                  | `/api/v1/auth/login`                                                         | public, rate limited                                        | `{email, password, app: staff\|portal\|mobile}` → tokens + user                                                                              |
| POST                  | `/api/v1/auth/refresh`                                                       | public                                                      | `{refresh_token}` → new tokens                                                                                                               |
| POST                  | `/api/v1/auth/logout`                                                        | signed in                                                   | `{scope: local\|global}`                                                                                                                     |
| POST                  | `/api/v1/auth/password/forgot`                                               | public, rate limited                                        | Always 202; emails a reset link if the account exists                                                                                        |
| POST                  | `/api/v1/auth/password/reset`                                                | public                                                      | `{token_hash, new_password}`                                                                                                                 |
| POST                  | `/api/v1/auth/password/change`                                               | signed in                                                   | `{current_password, new_password}`; signs out other devices                                                                                  |
| GET                   | `/api/v1/auth/sessions`                                                      | signed in                                                   | Own signed-in devices                                                                                                                        |
| DELETE                | `/api/v1/auth/sessions/<id>`                                                 | signed in                                                   | End one of own sessions                                                                                                                      |
| GET                   | `/api/v1/me`                                                                 | signed in                                                   | Profile, role, institution, permissions                                                                                                      |
| GET                   | `/api/v1/institutions`                                                       | `institutions.read`                                         | Own institution (all for super admin)                                                                                                        |
| GET                   | `/api/v1/students`                                                           | `students.read`, scoped                                     | Paginated, `?q=&division_id=&course_id=&semester_id=&status=&sort=&page=&page_size=`                                                         |
| GET                   | `/api/v1/students/<id>`                                                      | `students.read`, scoped                                     | Record, enrollments, guardians (not for teachers)                                                                                            |
| GET                   | `/api/v1/divisions/<id>/students`                                            | `students.read`, scoped                                     | Division roster                                                                                                                              |
| GET                   | `/api/v1/teacher/assignments`                                                | teacher                                                     | Own subject / class-teacher assignments                                                                                                      |
| GET                   | `/api/v1/parent/children`                                                    | parent                                                      | Linked children                                                                                                                              |
| GET                   | `/api/v1/teacher/dashboard`                                                  | teacher                                                     | Own subjects, divisions, students, today's classes, shortages, recent updates, announcements                                                 |
| GET                   | `/api/v1/attendance/options`                                                 | `attendance.mark`                                           | Year / semester / division / subject choices the caller may mark, policy, periods                                                            |
| GET                   | `/api/v1/attendance/sheet`                                                   | `attendance.mark`, scoped                                   | `?division_id=&subject_id=&date=&period=`: the roll, or the saved lecture with edit rights                                                   |
| POST                  | `/api/v1/attendance/sessions`                                                | `attendance.mark`, scoped                                   | `{division_id, subject_id, session_date, period_no, records[]}`, or `cancelled` + `cancel_reason`; 409 `attendance_exists`                   |
| GET                   | `/api/v1/attendance/sessions[/<id>]`                                         | `attendance.read`, scoped                                   | Recorded lectures; detail has marks, change history and alerts raised                                                                        |
| PUT                   | `/api/v1/attendance/sessions/<id>`                                           | `attendance.mark` (+ `attendance.correct` after the window) | `{records[], topic?, reason?}`; reason required after the edit window (ADR-019)                                                              |
| POST                  | `/api/v1/attendance/sessions/<id>/cancel`                                    | `attendance.mark`, scoped                                   | `{reason}`; the lecture stops counting                                                                                                       |
| GET                   | `/api/v1/attendance/reports/{daily,monthly,subject}`                         | `attendance.read`, scoped                                   | Add `format=csv\|pdf` to download (ADR-021)                                                                                                  |
| GET                   | `/api/v1/attendance/reports/students/<id>`                                   | `attendance.read`, scoped                                   | One student's history; staff, the student and linked parents                                                                                 |
| GET                   | `/api/v1/attendance/shortages`                                               | `attendance.read`, scoped                                   | Students below the threshold now, `?division_id=`                                                                                            |
| GET/POST              | `/api/v1/admin/fees/structures`                                              | `fees.manage`                                               | Fee structures; `?academic_year_id=&course_id=&active=&q=`                                                                                   |
| GET/PATCH/DELETE      | `/api/v1/admin/fees/structures/<id>`                                         | `fees.manage`                                               | Amount locked once assigned (409 `fee_assigned`); `apply_to_assigned` copies name, due date and late fee                                     |
| POST                  | `/api/v1/admin/fees/structures/<id>/{assignment-preview,assign}`             | `fees.manage`                                               | `{division_ids?, student_ids?}`; students with an active enrollment; already assigned are skipped                                            |
| GET/POST              | `/api/v1/admin/fees/student-fees`                                            | `fees.manage`                                               | List with `?status=pending\|overdue\|unpaid\|partial\|paid\|waived` and a summary; POST adds a fee for one student                           |
| GET/PATCH             | `/api/v1/admin/fees/student-fees/<id>`                                       | `fees.manage`                                               | Fee with payments, adjustments, reminders and history; `POST …/cancel` (untouched fees only, reason)                                         |
| POST                  | `/api/v1/admin/fees/student-fees/<id>/payments`                              | `fees.manage`                                               | `{amount, method, paid_on?, reference_no?, idempotency_key, confirm_duplicate?}`; 409 `possible_duplicate` / `duplicate_reference` (ADR-023) |
| POST                  | `/api/v1/admin/fees/student-fees/<id>/adjustments`                           | `fees.manage` + `fees.adjust`                               | `{kind: concession\|scholarship\|waiver, amount?, reason}`; `POST /admin/fees/adjustments/<id>/reverse` `{reason}`                           |
| GET                   | `/api/v1/admin/fees/payments`                                                | `fees.manage`                                               | Payment history `?from=&to=&method=&state=&q=` with a summary                                                                                |
| POST                  | `/api/v1/admin/fees/payments/<id>/{clear,bounce,reverse}`                    | `fees.manage`                                               | Cheque clearance or bounce; reversal with a reason (nothing is deleted)                                                                      |
| GET                   | `/api/v1/admin/fees/reports/{outstanding,defaulters,collections,structures}` | `fees.manage` + `reports.read`                              | Add `format=csv\|pdf` to download                                                                                                            |
| POST                  | `/api/v1/admin/fees/run-daily`                                               | `fees.manage`                                               | Late fees and reminders for the college now; also `python -m tasks.fee_daily` (ADR-025)                                                      |
| GET                   | `/api/v1/fees/overview`                                                      | `fees.read`                                                 | Portal: a fee summary per linked child (parents) or own record (students)                                                                    |
| GET                   | `/api/v1/fees/students/<id>`                                                 | `fees.read`, scoped                                         | Portal: totals, fees, payment history, adjustments; students per `fee_student_visibility`                                                    |
| GET                   | `/api/v1/fees/payments/<id>/receipt`                                         | `fees.read`, scoped                                         | Receipt JSON, or `?format=pdf`                                                                                                               |
| GET/POST              | `/api/v1/admin/exams`                                                        | `exams.manage`                                              | Examinations `?status=&course_id=&academic_year_id=&q=`; POST creates a draft                                                                |
| GET/PATCH/DELETE      | `/api/v1/admin/exams/<id>`                                                   | `exams.manage`                                              | Detail with papers, sheets, grading bands, readiness and publications; delete drafts only                                                    |
| POST                  | `/api/v1/admin/exams/<id>/{schedule,cancel}`                                 | `exams.manage`                                              | Schedule (every paper dated) / cancel with a reason                                                                                          |
| POST                  | `/api/v1/admin/exams/<id>/papers[/add-all]`                                  | `exams.manage`                                              | Add a paper (parts default from the type) or every subject of the semester; `PATCH/DELETE /admin/exams/papers/<id>`                          |
| GET/POST/PATCH        | `/api/v1/admin/exams/types[/<id>]`                                           | `exams.manage`                                              | Examination types and their default parts                                                                                                    |
| GET/POST/PATCH/DELETE | `/api/v1/admin/exams/grading-schemes[/<id>]`                                 | `exams.manage`                                              | Grade bands (ADR-027); `GET …/grading-presets`; 409 `scheme_locked` once published                                                           |
| GET                   | `/api/v1/admin/exams/<id>/results`                                           | `exams.manage`                                              | Provisional results computed by the server                                                                                                   |
| POST                  | `/api/v1/admin/exams/<id>/publish`                                           | `marks.publish` (admins)                                    | 422 `results_not_ready` until every sheet is submitted; notifies students and guardians (ADR-029)                                            |
| GET                   | `/api/v1/admin/exams/<id>/publications`                                      | `exams.manage`                                              | Publication history (versions, reasons, affected students)                                                                                   |
| GET                   | `/api/v1/exams/mark-sheets`                                                  | `marks.read`, scoped                                        | Teachers: their subjects; admins: all `?examination_id=&status=`                                                                             |
| GET/PUT               | `/api/v1/exams/papers/<paper>/divisions/<division>/marks`                    | `marks.read` / `marks.enter`, scoped                        | Sheet with mode; PUT `{entries, reason?}`; 409 `sheet_locked` after submission (ADR-028)                                                     |
| POST                  | `/api/v1/exams/papers/<paper>/divisions/<division>/marks/{submit,reopen}`    | `marks.enter` / `exams.manage`                              | Submit when complete (422 `marks_incomplete`); reopen with a reason; `GET …/history`                                                         |
| GET                   | `/api/v1/exams/reports/{options,subject,result-sheet,progress/<student>}`    | `reports.read` + `marks.read`, scoped                       | Add `format=csv\|pdf` to download; "Provisional" before publication                                                                          |
| GET                   | `/api/v1/results/{overview,students/<id>}`                                   | `marks.read`, own/linked                                    | Portal: published results and upcoming timetables                                                                                            |
| GET                   | `/api/v1/results/students/<id>/{exams/<exam>,progress}`                      | `marks.read`, own/linked                                    | Portal: subject-wise marks of a published result (404 otherwise); progress `?format=csv\|pdf`                                                |
| GET/POST              | `/api/v1/forms`                                                              | `forms.read` / `forms.manage`, scoped                       | Forms `?status=&q=&page=`; POST creates a draft with questions, documents and targets (ADR-030)                                              |
| GET                   | `/api/v1/forms/options`                                                      | `forms.manage`                                              | Form types, field types and the groups the caller may target                                                                                 |
| GET/PATCH/DELETE      | `/api/v1/forms/<id>`                                                         | `forms.read` / `forms.manage`, scoped                       | Detail with counts and targets; questions are locked after the first submission; delete drafts only                                          |
| POST                  | `/api/v1/forms/<id>/{publish,close,reopen,archive}`                          | `forms.manage`, scoped                                      | Lifecycle; publishing assigns students and notifies them and their guardians                                                                 |
| POST                  | `/api/v1/forms/<id>/{sync,remind}`                                           | `forms.manage`, scoped                                      | Add newly matching students / remind incomplete families (once a day per student)                                                            |
| GET                   | `/api/v1/forms/<id>/{assignments,report}`                                    | `forms.read`, scoped                                        | Submission status `?status=&late=&q=`; report `?format=csv\|pdf`                                                                             |
| GET                   | `/api/v1/forms/assignments/<id>`                                             | `forms.read`, scoped                                        | One student's submission: answers, files, versions and timeline                                                                              |
| POST                  | `/api/v1/forms/assignments/<id>/{review,reopen}`                             | `forms.manage` / admins                                     | `{decision: approve\|reject, remarks, allow_resubmission, documents[]}`; reopen `{reason, until}`                                            |
| GET                   | `/api/v1/portal/forms[/<assignment>]`                                        | `forms.read`, own/linked                                    | Portal: forms to fill in, with status, deadline and history                                                                                  |
| POST                  | `/api/v1/portal/forms/<assignment>/submit`                                   | `forms.submit`, own/linked                                  | Multipart: `response` (JSON answers) + `doc_<key>` files; late submissions marked late                                                       |
| GET                   | `/api/v1/documents`                                                          | `students.read` (admins)                                    | Verification queue `?status=&category=&q=`                                                                                                   |
| GET/POST              | `/api/v1/documents/students/<id>`                                            | `students.read`, own/linked                                 | A student's documents / upload one (multipart `file`, `title`, `category`)                                                                   |
| GET                   | `/api/v1/documents/<id>/file`                                                | signed in, checked per file                                 | Download through the API; every attempt logged; refused = 404 (ADR-031)                                                                      |
| POST/DELETE           | `/api/v1/documents/<id>[/verify]`                                            | admins / uploader                                           | Verify or reject with remarks (admins); remove a record document (admins, or its uploader while unverified)                                  |
| GET                   | `/api/v1/documents/<id>/access-log`                                          | `audit.read` (admins)                                       | Who uploaded, opened or was refused, with outcome and IP                                                                                     |
| GET/POST              | `/api/v1/announcements`                                                      | `announcements.manage`, scoped                              | Staff list `?status=&kind=&q=`; POST creates a draft (ADR-032)                                                                               |
| GET/PATCH/DELETE      | `/api/v1/announcements/<id>`                                                 | `announcements.manage`, scoped                              | Detail with readership; audience locked after publication                                                                                    |
| POST                  | `/api/v1/announcements/<id>/{publish,schedule,unschedule,archive}`           | `announcements.manage`, scoped                              | Publish now and notify once; schedule `{publish_at}` (refused after the expiry)                                                              |
| POST/DELETE           | `/api/v1/announcements/<id>/attachments[/<attachment>]`                      | `announcements.manage`, scoped                              | Up to 5 PDF/JPG/PNG attachments                                                                                                              |
| GET                   | `/api/v1/announcements/{feed,feed/<id>,events}`                              | `announcements.read`                                        | Readers: targeted, published, unexpired only; opening one records a read; `?unread=true`                                                     |
| GET                   | `/api/v1/announcements/attachments/<id>/file`                                | `announcements.read`                                        | Attachment download for people who can see the announcement                                                                                  |
| POST/GET              | `/api/v1/admin/reminders/{run,runs}`                                         | `notifications.manage` (admins)                             | Run the reminder job for the college now / run history; also `python -m tasks.communications` (ADR-033)                                      |
| GET                   | `/api/v1/admin/users`                                                        | `users.read`                                                | Paginated, `?q=&role=&status=&institution_id=`                                                                                               |
| POST                  | `/api/v1/admin/users/<id>/deactivate`                                        | `users.manage`                                              | `{reason?}`; revokes sessions, bans at Supabase                                                                                              |
| POST                  | `/api/v1/admin/users/<id>/activate`                                          | `users.manage`                                              | Admin accounts need `users.manage_admins` (super admin)                                                                                      |
| GET                   | `/api/v1/me/notifications`                                                   | signed in                                                   | Own in-app inbox (header bell); `POST …/<id>/read`, `POST …/read-all`                                                                        |
| GET/PUT               | `/api/v1/me/notification-preferences`                                        | parents, students, staff                                    | Own email categories; parents opt in to or out of WhatsApp for the number on record (ADR-036)                                                |
| GET                   | `/api/v1/admin/notifications/stats`                                          | `notifications.manage` (admins)                             | `?from=&to=` dashboard: sent, delivered, read, failed and pending by channel, trigger and day; queue age; providers without secrets          |
| GET                   | `/api/v1/admin/notifications/deliveries[/<id>]`                              | `notifications.manage` (admins)                             | Log `?status=&channel=&trigger=&student_id=&parent_id=&q=&from=&to=`; detail with attempts and webhook events                                |
| POST                  | `/api/v1/admin/notifications/deliveries/{<id>/retry,retry}`                  | `notifications.manage` (admins)                             | Manual retry of failed or dead messages, one or `{ids}` (≤ 100); audited                                                                     |
| GET                   | `/api/v1/admin/notifications/{report,contact-issues}`                        | `notifications.manage` (admins)                             | Date-wise report `?format=csv\|pdf`; bounced emails and numbers not on WhatsApp                                                              |
| GET/PUT               | `/api/v1/admin/notifications/settings`                                       | `notifications.manage` (admins)                             | Triggers (on/off, channels), college channels and quiet hours                                                                                |
| GET/PUT/DELETE        | `/api/v1/admin/notifications/templates[/<code>/{email,whatsapp}]`            | `notifications.manage` (admins)                             | Email overrides per language; WhatsApp mapping to Meta templates; `POST …/templates/whatsapp/sync`, `POST …/templates/preview`               |
| GET/PUT               | `/api/v1/admin/notifications/parents/<id>/preferences`                       | `notifications.manage` (admins)                             | A guardian's consent (`consent_source`: `admission_form` or `admin`) and categories, with history                                            |
| GET/POST              | `/api/v1/webhooks/{brevo,whatsapp}`                                          | provider secret / signature                                 | Delivery events, Meta verification, STOP/START replies (ADR-038)                                                                             |
| GET                   | `/api/v1/admin/dashboard`                                                    | `reports.read`                                              | Live statistics and 14-day attendance trend (ADR-017)                                                                                        |
| GET                   | `/api/v1/admin/search?q=`                                                    | `students.read`                                             | Students, teachers and parents in one search                                                                                                 |
| GET/PATCH             | `/api/v1/admin/institution`                                                  | read / `academics.manage`                                   | College information; `PATCH …/institution/settings` for typed settings                                                                       |
| GET/POST              | `/api/v1/admin/institutions`                                                 | super admin                                                 | All colleges / add a college                                                                                                                 |
| GET/POST/PATCH        | `/api/v1/admin/administrators[/<id>]`                                        | super admin                                                 | College administrators; `POST …/<id>/invite`, `/replace`, `/remove`, `/restore`                                                              |
| GET                   | `/api/v1/admin/academics/options`                                            | `academics.read`                                            | Choices for admin forms                                                                                                                      |
| CRUD                  | `/api/v1/admin/academics/<resource>`                                         | `academics.read` / `.manage`                                | `departments`, `courses`, `academic-years`, `semesters`, `divisions`, `subjects`; list with `?q=&sort=&page=` and filters                    |
| CRUD                  | `/api/v1/admin/teachers`                                                     | `teachers.read` / `.manage`                                 | Create provisions a login and emails an invite; `POST …/<id>/invite` resends                                                                 |
| GET/POST              | `/api/v1/admin/assignments`                                                  | `academics.read` / `.manage`                                | Teacher ↔ subject/division; `POST …/<id>/end` ends one                                                                                       |
| POST/PATCH            | `/api/v1/admin/students[/<id>]`                                              | `students.manage`                                           | Create / edit; 409 `possible_duplicate` → resend with `confirm_duplicate`                                                                    |
| POST                  | `/api/v1/admin/students/<id>/status`                                         | `students.manage`                                           | `{status, reason?}`; deactivation ends the student's sessions                                                                                |
| GET                   | `/api/v1/admin/students/<id>/history`                                        | `students.read`                                             | Attendance, marks, fees, report cards, forms                                                                                                 |
| POST/PATCH            | `/api/v1/admin/students/<id>/enrollments[/<id>]`                             | `students.manage`                                           | Enroll / change an enrollment                                                                                                                |
| POST                  | `/api/v1/admin/students/<id>/portal-access`                                  | `students.manage` + `users.manage`                          | Create the student's login and email an invite                                                                                               |
| POST/PATCH/DELETE     | `/api/v1/admin/students/<id>/guardians[/<parent_id>]`                        | `parents.manage`                                            | Link, edit or unlink a guardian                                                                                                              |
| CRUD                  | `/api/v1/admin/parents`                                                      | `parents.read` / `.manage`                                  | Delete is soft and refused while linked; `POST …/<id>/portal-access`                                                                         |
| GET                   | `/api/v1/admin/imports/students/template`                                    | `students.manage`                                           | CSV template                                                                                                                                 |
| POST                  | `/api/v1/admin/imports/students/preview`                                     | `students.manage`                                           | Multipart `file` (.csv/.xlsx ≤ 2 MB); row errors, nothing written                                                                            |
| POST                  | `/api/v1/admin/imports/students/commit`                                      | `students.manage`                                           | `file`, `mode=all_or_nothing\|valid_only`, `confirm_warnings`                                                                                |
| GET                   | `/api/v1/admin/roles`                                                        | `users.read`                                                | Role → permission matrix and grantable extras                                                                                                |
| GET/PUT               | `/api/v1/admin/users/<id>/permissions`                                       | read / `users.manage`                                       | Per-person grants (ADR-013)                                                                                                                  |
| GET                   | `/api/v1/admin/audit-logs`                                                   | `audit.read`                                                | `?q=&action=&entity_type=&outcome=&actor_id=&from=&to=`; `…/facets` for filter choices                                                       |

Admin endpoints act on the caller's institution. A super admin names one with the
`X-Institution-ID` header (ADR-016).

Every response uses one envelope:

```json
{ "success": true,  "data": { }, "request_id": "…" }
{ "success": false, "error": { "code": "not_found", "message": "…", "details": { } }, "request_id": "…" }
```

## Quality checks

```bash
# Frontend
npm run typecheck        # tsc in every workspace
npm test                 # Vitest + Testing Library
npm run lint             # ESLint
npm run format:check     # Prettier (npm run format to fix)
npm run build            # production builds of admin and portal (needs VITE_API_BASE_URL)

# Backend (from backend/, venv active)
ruff check .             # lint
ruff format --check .    # formatting (ruff format . to fix)
pytest                   # unit + API tests
```

Database, migration, RLS and authorization tests run when a **throwaway PostgreSQL
server** is provided. The URL must point at a server where the user may create databases;
the suite creates (and drops) its own `educonnect_test_*` databases, migrates them, seeds
them and checks rollback:

```bash
EDUCONNECT_TEST_DATABASE_URL=postgresql://postgres@localhost:5432/postgres pytest
```

Without it those tests are skipped (the rest still run).

## Configuration and secrets

- Backend settings come from environment variables (`backend/.env.example` lists them).
  `APP_ENV=production` turns on strict validation: no debug, HTTPS-only CORS origins, TLS to
  the database, a real `SECRET_KEY` and `DATABASE_URL`.
- Frontends only receive `VITE_*` values, which are public by design. They need no Supabase
  key at all: sign-in goes through the API. **Never** put the Supabase service-role key or
  any provider secret in a frontend.
- The browser keeps only the auth session (tokens) in localStorage, never record data
  (ADR-007). Every screen reads from the API, which authorizes each request on its own.
- `.env` files are git-ignored; only `.env.example` files are committed.

## Migrations

```bash
python -m database.migrate new add_profiles   # creates database/migrations/000N_add_profiles.sql
python -m database.migrate up                 # applies pending files in order, one transaction each
```

Never edit a migration that has been applied; the runner refuses changed checksums.

Every migration has a `.down.sql`. Rolling back is for development and staging only
(refused when `APP_ENV=production`):

```bash
python -m database.migrate down --steps 1      # undo the latest migration
python -m database.migrate down --to 0004      # undo everything after 0004
```

## Deployment

Render (API) + Vercel (two frontends) + Supabase. Step by step in
[`deployment/README.md`](deployment/README.md).

## Documentation

- `docs/analysis/`: Phase 0 requirements analysis (SRS, feature inventory, roles,
  ER plan, notification workflow, security, architecture, roadmap, risk register)
- `docs/architecture/decisions.md`: implementation decisions (ADRs)
- `docs/reports/`: end-of-phase reports (what was built, test results, outstanding items)
