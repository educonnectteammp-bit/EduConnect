# EduConnect – Feature Inventory, Functional & Non‑Functional Checklists

Tiers: **CORE** (synopsis, must build) · **OPT** (optional enhancement, build only if approved) · **FUT** (synopsis future scope, design for, not built in release 1).
Status column is for tracking during implementation: ☐ not started · ◐ in progress · ☑ done and tested.

## 1. Feature inventory

### 1.1 Identity & access (M01)

| Feature ID | Feature                                                      | Tier | Roles       | Maps to          | Status |
| ---------- | ------------------------------------------------------------ | ---- | ----------- | ---------------- | ------ |
| EC‑F001    | Sign in with email + password (Supabase Auth)                | CORE | All         | FR‑AUTH‑01       | ☐      |
| EC‑F002    | Role‑based routing and navigation after sign‑in              | CORE | All         | FR‑AUTH‑02       | ☐      |
| EC‑F003    | Server‑side role & permission enforcement (decorators + RLS) | CORE | All         | FR‑AUTH‑03       | ☐      |
| EC‑F004    | Password reset by email                                      | CORE | All         | FR‑AUTH‑05       | ☐      |
| EC‑F005    | Admin invites users (no open sign‑up)                        | OPT  | Admin       | FR‑AUTH‑06, A‑07 | ☐      |
| EC‑F006    | Phone‑number sign‑in for parents without email               | OPT  | Parent      | FR‑AUTH‑07, A‑08 | ☐      |
| EC‑F007    | Deactivate / reactivate user                                 | CORE | Admin       | FR‑AUTH‑08       | ☐      |
| EC‑F008    | Sign out / sign out of all devices                           | OPT  | All         | FR‑AUTH‑04       | ☐      |
| EC‑F009    | Multi‑factor authentication                                  | FUT  | Staff first | FR‑AUTH‑09       | ☐      |

### 1.2 Academic structure & student information (M02, M03)

| Feature ID | Feature                                                                   | Tier           | Roles          | Maps to          | Status |
| ---------- | ------------------------------------------------------------------------- | -------------- | -------------- | ---------------- | ------ |
| EC‑F010    | Departments, programmes, academic years, semesters, classes/divisions     | CORE           | Admin          | FR‑SIM‑09        | ☐      |
| EC‑F011    | Subjects and teacher‑class‑subject assignments                            | CORE           | Admin          | FR‑SIM‑09, BR‑03 | ☐      |
| EC‑F012    | Student records CRUD (personal, academic, class, status)                  | CORE           | Admin          | FR‑SIM‑01        | ☐      |
| EC‑F013    | Teacher records CRUD                                                      | CORE           | Admin          | FR‑SIM‑02        | ☐      |
| EC‑F014    | Parent/guardian records with phone, WhatsApp, email                       | CORE           | Admin          | FR‑SIM‑03        | ☐      |
| EC‑F015    | Student ↔ guardian linking (primary contact, notification recipient flag) | CORE           | Admin          | FR‑SIM‑04        | ☐      |
| EC‑F016    | Teacher view of class rosters and student details                         | CORE           | Teacher        | FR‑SIM‑05        | ☐      |
| EC‑F017    | Student own profile view                                                  | CORE           | Student        | FR‑SIM‑06        | ☐      |
| EC‑F018    | Student profile correction request                                        | OPT            | Student, Admin | FR‑SIM‑06, A‑13  | ☐      |
| EC‑F019    | Student requests (type to be defined)                                     | CORE‑UNDEFINED | Student, Admin | FR‑SIM‑07, A‑13  | ☐      |
| EC‑F020    | Validation & duplicate prevention                                         | CORE           | Admin          | FR‑SIM‑08        | ☐      |
| EC‑F021    | CSV/Excel bulk import with dry‑run report                                 | OPT            | Admin          | FR‑SIM‑10        | ☐      |
| EC‑F022    | Academic year rollover & archive                                          | OPT            | Admin          | FR‑SIM‑11        | ☐      |

### 1.3 Attendance (M04)

| Feature ID | Feature                                                   | Tier | Roles          | Maps to              | Status |
| ---------- | --------------------------------------------------------- | ---- | -------------- | -------------------- | ------ |
| EC‑F030    | Take attendance for a session (class/subject/date/period) | CORE | Teacher        | FR‑ATT‑01            | ☐      |
| EC‑F031    | Edit attendance with audit trail                          | CORE | Teacher, Admin | FR‑ATT‑02            | ☐      |
| EC‑F032    | Attendance % calculation (overall + per subject)          | CORE | System         | FR‑ATT‑03            | ☐      |
| EC‑F033    | Defaulter list below threshold                            | CORE | Admin, Teacher | FR‑ATT‑04, FR‑ATT‑08 | ☐      |
| EC‑F034    | Configurable attendance threshold                         | CORE | Admin          | FR‑ATT‑05            | ☐      |
| EC‑F035    | Student attendance view                                   | CORE | Student        | FR‑ATT‑06            | ☐      |
| EC‑F036    | Parent attendance view per child                          | CORE | Parent         | FR‑ATT‑07            | ☐      |
| EC‑F037    | QR / RFID / biometric capture                             | FUT  | —              | FR‑ATT‑09            | ☐      |

### 1.4 Fees (M05)

| Feature ID | Feature                                                | Tier              | Roles           | Maps to   | Status |
| ---------- | ------------------------------------------------------ | ----------------- | --------------- | --------- | ------ |
| EC‑F040    | Per‑student fee records (due, paid, pending, due date) | CORE              | Admin           | FR‑FEE‑01 | ☐      |
| EC‑F041    | Record offline payment with receipt number             | CORE              | Admin           | FR‑FEE‑02 | ☐      |
| EC‑F042    | Fee due / overdue reminders                            | CORE              | System          | FR‑FEE‑03 | ☐      |
| EC‑F043    | Parent/student fee status view                         | CORE              | Parent, Student | FR‑FEE‑04 | ☐      |
| EC‑F044    | Payment history view                                   | FUT (cheap; A‑11) | Parent          | FR‑FEE‑05 | ☐      |
| EC‑F045    | Fee structures, heads, installments, concessions       | OPT               | Admin           | FR‑FEE‑07 | ☐      |
| EC‑F046    | Online payment (e.g. Razorpay, TrustTrip pattern)      | FUT               | Parent          | FR‑FEE‑06 | ☐      |

### 1.5 Academic performance (M06)

| Feature ID | Feature                                                  | Tier | Roles           | Maps to          | Status |
| ---------- | -------------------------------------------------------- | ---- | --------------- | ---------------- | ------ |
| EC‑F050    | Define assessments (exam/test, subject, max marks, date) | CORE | Teacher, Admin  | FR‑ACA‑01        | ☐      |
| EC‑F051    | Marks entry (grid) with absent flag                      | CORE | Teacher         | FR‑ACA‑01        | ☐      |
| EC‑F052    | Publish marks (draft → published)                        | CORE | Teacher, Admin  | FR‑ACA‑04, BR‑09 | ☐      |
| EC‑F053    | Teacher remarks / academic updates per student           | CORE | Teacher         | FR‑ACA‑02        | ☐      |
| EC‑F054    | Student progress view (by subject, assessment, semester) | CORE | Student, Parent | FR‑ACA‑03        | ☐      |
| EC‑F055    | Progress report (on screen; export if A‑17 approved)     | CORE | All (scoped)    | FR‑ACA‑05        | ☐      |
| EC‑F056    | Exam timetable / result publication workflow             | FUT  | Admin           | FR‑ACA‑07        | ☐      |
| EC‑F057    | AI performance analysis                                  | FUT  | —               | FR‑ACA‑08        | ☐      |

### 1.6 Forms & documents (M07)

| Feature ID | Feature                                                | Tier | Roles                 | Maps to         | Status |
| ---------- | ------------------------------------------------------ | ---- | --------------------- | --------------- | ------ |
| EC‑F060    | Define required form/document with deadline and target | CORE | Admin                 | FR‑FRM‑01       | ☐      |
| EC‑F061    | Per‑student submission status tracking                 | CORE | Admin, Teacher (view) | FR‑FRM‑02       | ☐      |
| EC‑F062    | Pending tasks view for student and parent              | CORE | Student, Parent       | FR‑FRM‑03       | ☐      |
| EC‑F063    | Online document upload to private storage              | OPT  | Student, Parent       | FR‑FRM‑04, A‑19 | ☐      |
| EC‑F064    | Verify / reject submission with reason                 | CORE | Admin                 | FR‑FRM‑05       | ☐      |

### 1.7 Announcements (M08)

| Feature ID | Feature                                                              | Tier | Roles                     | Maps to      | Status |
| ---------- | -------------------------------------------------------------------- | ---- | ------------------------- | ------------ | ------ |
| EC‑F070    | Create/publish announcement (notice, exam schedule, event, academic) | CORE | Admin, authorized Teacher | FR‑ANN‑01/02 | ☐      |
| EC‑F071    | Audience targeting                                                   | CORE | Admin, Teacher            | FR‑ANN‑03    | ☐      |
| EC‑F072    | Announcement feed for students/parents                               | CORE | Student, Parent           | FR‑ANN‑04    | ☐      |
| EC‑F073    | Attachments                                                          | OPT  | Admin, Teacher            | FR‑ANN‑05    | ☐      |
| EC‑F074    | Scheduled publish & expiry                                           | OPT  | Admin                     | FR‑ANN‑06    | ☐      |

### 1.8 Notifications (M09, M13)

| Feature ID | Feature                                                           | Tier                          | Roles          | Maps to              | Status |
| ---------- | ----------------------------------------------------------------- | ----------------------------- | -------------- | -------------------- | ------ |
| EC‑F080    | Trigger evaluation engine (event + scheduled)                     | CORE                          | System         | FR‑NOT‑01            | ☐      |
| EC‑F081    | Personalized message rendering from templates                     | CORE                          | System         | FR‑NOT‑02, FR‑NOT‑08 | ☐      |
| EC‑F082    | Email channel (Brevo)                                             | CORE                          | System         | FR‑NOT‑03            | ☐      |
| EC‑F083    | WhatsApp channel (Meta Cloud API, approved templates)             | CORE                          | System         | FR‑NOT‑04            | ☐      |
| EC‑F084    | SMS channel                                                       | UNRESOLVED                    | System         | FR‑NOT‑05, A‑03      | ☐      |
| EC‑F085    | In‑app inbox with Realtime updates, unread count, mark read       | CORE                          | All            | FR‑NOT‑06            | ☐      |
| EC‑F086    | Rule configuration UI (threshold, lead days, cooldowns, channels) | CORE                          | Admin          | FR‑NOT‑07            | ☐      |
| EC‑F087    | Template management UI                                            | CORE                          | Admin          | FR‑NOT‑08            | ☐      |
| EC‑F088    | Notification log + delivery status (webhooks)                     | CORE                          | Admin          | FR‑NOT‑09            | ☐      |
| EC‑F089    | De‑duplication / cooldown                                         | CORE                          | System         | FR‑NOT‑10, BR‑10     | ☐      |
| EC‑F090    | Retry with backoff + failed‑delivery queue for Admin              | CORE                          | Admin          | FR‑NOT‑11            | ☐      |
| EC‑F091    | Guardian channel consent / opt‑out                                | OPT (compliance; recommended) | Parent, Admin  | FR‑NOT‑12, A‑21      | ☐      |
| EC‑F092    | Manual personalized message to a student's parents                | OPT                           | Admin, Teacher | FR‑NOT‑14, A‑22      | ☐      |
| EC‑F093    | Mobile push notifications                                         | FUT/OPT                       | All            | FR‑NOT‑13            | ☐      |

### 1.9 Dashboards, reports, admin (M10, M11)

| Feature ID | Feature                                                                          | Tier              | Roles                   | Maps to   | Status |
| ---------- | -------------------------------------------------------------------------------- | ----------------- | ----------------------- | --------- | ------ |
| EC‑F100    | Admin dashboard (KPIs, defaulters, fees pending, forms pending, delivery health) | CORE              | Admin                   | FR‑DSH‑02 | ☐      |
| EC‑F101    | Teacher dashboard                                                                | CORE              | Teacher                 | FR‑DSH‑03 | ☐      |
| EC‑F102    | Student dashboard                                                                | CORE              | Student                 | FR‑DSH‑04 | ☐      |
| EC‑F103    | Parent dashboard (child switcher)                                                | CORE              | Parent                  | FR‑DSH‑05 | ☐      |
| EC‑F104    | Reports (attendance, fees, marks, forms, notifications) on screen                | CORE              | Admin, Teacher (scoped) | FR‑DSH‑02 | ☐      |
| EC‑F105    | CSV / PDF export                                                                 | OPT               | Admin, Teacher          | FR‑DSH‑06 | ☐      |
| EC‑F106    | Profile page (view; edit own contact details where allowed)                      | CORE              | All                     | FR‑DSH‑07 | ☐      |
| EC‑F107    | Audit log viewer                                                                 | OPT (recommended) | Admin                   | FR‑ADM‑02 | ☐      |
| EC‑F108    | System settings                                                                  | CORE              | Admin                   | FR‑ADM‑03 | ☐      |

### 1.10 Platform / clients

| Feature ID | Feature                                   | Tier                       | Maps to | Status |
| ---------- | ----------------------------------------- | -------------------------- | ------- | ------ |
| EC‑F110    | Staff dashboard web app (Admin + Teacher) | CORE `[STACK]`             | A‑29    | ☐      |
| EC‑F111    | Parent & Student portal web app           | CORE `[STACK]`             | —       | ☐      |
| EC‑F112    | Expo React Native mobile client           | OPT / FUT                  | FS‑01   | ☐      |
| EC‑F113    | Multilingual UI and messages (EN/MR/HI)   | FUT                        | FS‑08   | ☐      |
| EC‑F114    | Parent–teacher messaging & feedback       | FUT                        | FS‑09   | ☐      |
| EC‑F115    | Multi‑institution support                 | FUT (schema‑ready if A‑02) | FS‑11   | ☐      |

**Counts:** 84 features: 58 CORE (EC‑F019 has undefined content), 15 OPT, 10 FUT (EC‑F093 and EC‑F112 counted once each, as FUT and OPT), 1 UNRESOLVED (EC‑F084 SMS).

---

## 2. Functional requirements checklist

Tick when implemented **and** covered by tests (unit + API authorization + E2E where marked).

| ✓   | FR ID      | Short title                       | Tier              | Test level                |
| --- | ---------- | --------------------------------- | ----------------- | ------------------------- |
| ☐   | FR‑AUTH‑01 | Sign in                           | CORE              | Unit, E2E                 |
| ☐   | FR‑AUTH‑02 | Role routing                      | CORE              | E2E                       |
| ☐   | FR‑AUTH‑03 | Server‑side RBAC                  | CORE              | API authz matrix          |
| ☐   | FR‑AUTH‑04 | Sign out all devices              | OPT               | Unit                      |
| ☐   | FR‑AUTH‑05 | Password reset                    | CORE              | E2E                       |
| ☐   | FR‑AUTH‑06 | Invite‑only provisioning          | OPT               | Unit, E2E                 |
| ☐   | FR‑AUTH‑07 | Phone sign‑in                     | OPT               | Unit                      |
| ☐   | FR‑AUTH‑08 | Deactivate user                   | CORE              | API authz                 |
| ☐   | FR‑SIM‑01  | Student CRUD                      | CORE              | Unit, E2E                 |
| ☐   | FR‑SIM‑02  | Teacher CRUD                      | CORE              | Unit                      |
| ☐   | FR‑SIM‑03  | Guardian CRUD                     | CORE              | Unit                      |
| ☐   | FR‑SIM‑04  | Student–guardian link             | CORE              | Unit, RLS                 |
| ☐   | FR‑SIM‑05  | Teacher class view                | CORE              | API authz                 |
| ☐   | FR‑SIM‑06  | Student profile                   | CORE              | E2E                       |
| ☐   | FR‑SIM‑07  | Student requests                  | CORE (undefined)  | —                         |
| ☐   | FR‑SIM‑08  | Validation & duplicates           | CORE              | Unit                      |
| ☐   | FR‑SIM‑09  | Academic structure                | CORE              | Unit                      |
| ☐   | FR‑SIM‑10  | Bulk import                       | OPT               | Unit                      |
| ☐   | FR‑SIM‑11  | Year rollover                     | OPT               | Unit                      |
| ☐   | FR‑ATT‑01  | Record attendance                 | CORE              | Unit, E2E                 |
| ☐   | FR‑ATT‑02  | Correct attendance (audited)      | CORE              | Unit                      |
| ☐   | FR‑ATT‑03  | Attendance %                      | CORE              | Unit (boundary values)    |
| ☐   | FR‑ATT‑04  | Below‑threshold detection         | CORE              | Unit                      |
| ☐   | FR‑ATT‑05  | Configurable threshold            | CORE              | Unit                      |
| ☐   | FR‑ATT‑06  | Student view                      | CORE              | E2E                       |
| ☐   | FR‑ATT‑07  | Parent view                       | CORE              | E2E, RLS                  |
| ☐   | FR‑ATT‑08  | Defaulter list                    | CORE              | Unit                      |
| ☐   | FR‑FEE‑01  | Fee records                       | CORE              | Unit                      |
| ☐   | FR‑FEE‑02  | Record payment                    | CORE              | Unit, E2E                 |
| ☐   | FR‑FEE‑03  | Fee reminders                     | CORE              | Unit (scheduler)          |
| ☐   | FR‑FEE‑04  | Fee status view                   | CORE              | E2E                       |
| ☐   | FR‑FEE‑05  | Payment history                   | FUT/A‑11          | —                         |
| ☐   | FR‑FEE‑07  | Fee structures                    | OPT               | Unit                      |
| ☐   | FR‑ACA‑01  | Marks entry                       | CORE              | Unit, E2E                 |
| ☐   | FR‑ACA‑02  | Academic remarks                  | CORE              | Unit                      |
| ☐   | FR‑ACA‑03  | Progress tracking                 | CORE              | Unit                      |
| ☐   | FR‑ACA‑04  | Publish marks to parents/students | CORE              | Unit, E2E                 |
| ☐   | FR‑ACA‑05  | Progress report                   | CORE              | E2E                       |
| ☐   | FR‑ACA‑06  | Exam schedule communication       | CORE              | E2E                       |
| ☐   | FR‑FRM‑01  | Define forms/documents            | CORE              | Unit                      |
| ☐   | FR‑FRM‑02  | Track submission status           | CORE              | Unit                      |
| ☐   | FR‑FRM‑03  | Pending tasks view                | CORE              | E2E                       |
| ☐   | FR‑FRM‑04  | Document upload                   | OPT               | Unit, E2E                 |
| ☐   | FR‑FRM‑05  | Verify submission                 | CORE              | Unit                      |
| ☐   | FR‑ANN‑01  | Admin announcements               | CORE              | Unit, E2E                 |
| ☐   | FR‑ANN‑02  | Authorized teacher announcements  | CORE              | API authz                 |
| ☐   | FR‑ANN‑03  | Targeting                         | CORE              | Unit                      |
| ☐   | FR‑ANN‑04  | Announcement feed                 | CORE              | E2E                       |
| ☐   | FR‑ANN‑05  | Attachments                       | OPT               | Unit                      |
| ☐   | FR‑ANN‑06  | Scheduled publish/expiry          | OPT               | Unit                      |
| ☐   | FR‑NOT‑01  | Automatic trigger detection       | CORE              | Unit                      |
| ☐   | FR‑NOT‑02  | Personalized messages             | CORE              | Unit                      |
| ☐   | FR‑NOT‑03  | Email                             | CORE              | Unit (mocked), live smoke |
| ☐   | FR‑NOT‑04  | WhatsApp                          | CORE              | Unit (mocked), live smoke |
| ☐   | FR‑NOT‑05  | SMS                               | UNRESOLVED        | —                         |
| ☐   | FR‑NOT‑06  | In‑app inbox + Realtime           | CORE              | Unit, E2E                 |
| ☐   | FR‑NOT‑07  | Rule configuration                | CORE              | Unit                      |
| ☐   | FR‑NOT‑08  | Templates                         | CORE              | Unit                      |
| ☐   | FR‑NOT‑09  | Logs + delivery status            | CORE              | Unit (webhook)            |
| ☐   | FR‑NOT‑10  | De‑duplication                    | CORE              | Unit                      |
| ☐   | FR‑NOT‑11  | Retry + failure queue             | CORE              | Unit                      |
| ☐   | FR‑NOT‑12  | Consent / opt‑out                 | OPT               | Unit                      |
| ☐   | FR‑NOT‑14  | Manual message                    | OPT               | Unit                      |
| ☐   | FR‑DSH‑01  | Centralized role dashboard        | CORE              | E2E                       |
| ☐   | FR‑DSH‑02  | Admin reports & dashboard         | CORE              | E2E                       |
| ☐   | FR‑DSH‑03  | Teacher dashboard                 | CORE              | E2E                       |
| ☐   | FR‑DSH‑04  | Student dashboard                 | CORE              | E2E                       |
| ☐   | FR‑DSH‑05  | Parent dashboard                  | CORE              | E2E                       |
| ☐   | FR‑DSH‑06  | Export                            | OPT               | Unit                      |
| ☐   | FR‑DSH‑07  | Profile                           | CORE              | E2E                       |
| ☐   | FR‑ADM‑01  | User & role management            | CORE              | API authz                 |
| ☐   | FR‑ADM‑02  | Audit log                         | OPT (recommended) | Unit                      |
| ☐   | FR‑ADM‑03  | Settings                          | CORE              | Unit                      |

---

## 3. Non‑functional requirements checklist

| ✓   | NFR ID | Requirement                                                    | Verification method                                                                 |
| --- | ------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ☐   | NFR‑01 | Reliability: no lost or duplicate notifications                | Outbox tests; idempotency tests; failure‑injection tests on provider adapters       |
| ☐   | NFR‑02 | Availability                                                   | Health endpoint; uptime monitor; scheduler independent of web instance sleep        |
| ☐   | NFR‑03 | Security: auth, RBAC, object‑level access, secrets server‑only | Authorization matrix test suite; RLS tests; secret scan in CI; bundle scan for keys |
| ☐   | NFR‑04 | Performance targets                                            | Load test (k6/Locust) on attendance save, dashboards; DB indexes reviewed           |
| ☐   | NFR‑05 | Usability for non‑technical users                              | Task walkthrough with 3 parents + 2 teachers; ≤ 2 taps to key info                  |
| ☐   | NFR‑06 | Maintainability                                                | Lint + type check + tests in CI; module boundaries; migrations reproducible         |
| ☐   | NFR‑07 | Scalability                                                    | Seeded load with 5k students; pagination everywhere; batched notification sends     |
| ☐   | NFR‑08 | Browser/device compatibility                                   | Playwright on Chromium, Firefox, WebKit; mobile viewport runs                       |
| ☐   | NFR‑09 | Data integrity                                                 | DB constraints; transaction tests; duplicate import tests                           |
| ☐   | NFR‑10 | Accessibility (WCAG 2.1 AA)                                    | axe‑core in Playwright; keyboard‑only pass                                          |
| ☐   | NFR‑11 | Privacy (DPDP alignment)                                       | Data inventory; consent records; PII‑free logs check                                |
| ☐   | NFR‑12 | Auditability                                                   | Audit rows asserted in tests for every mutating endpoint                            |
| ☐   | NFR‑13 | Observability                                                  | Structured logs; delivery dashboard; alert on failure spike                         |
| ☐   | NFR‑14 | Backup & recovery                                              | Documented backup + restore drill                                                   |
