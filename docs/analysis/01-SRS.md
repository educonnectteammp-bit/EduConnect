# EduConnect – Software Requirements Specification (SRS)

**Product:** EduConnect – Smart College Management and Parent Notification System
**Source of truth:** Project synopsis (39 pages), D.K.T.E. Society's Yashwantrao Chavan Polytechnic, Ichalkaranji, Dept. of Computer Science & Engineering, Academic Year 2026‑27
**Technical reference:** TrustTrip AI README (architecture and stack patterns only)
**Document status:** DRAFT v0.1, analysis only. Nothing here is implemented yet.
**Date:** 2026‑12‑04

---

## 0. How to read this document

Every requirement has a **source tag**:

| Tag           | Meaning                                                                                                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[SYN p.N]`   | Stated in the synopsis on page N (PDF page number)                                                                                                                                                   |
| `[SYN-FIG x]` | Shown in a synopsis diagram (Fig 6.1.1 architecture, 6.2.1 DFD‑0, 6.3.1 DFD‑1)                                                                                                                       |
| `[STACK]`     | Comes from the mandated technology stack in the project brief                                                                                                                                        |
| `[PROP]`      | **Proposed by this analysis.** Not in the synopsis. Needs approval before it is built. Each one links to a decision in the risk and ambiguity register (`09-risk-ambiguity-register.md`, IDs `A-xx`) |

Every feature has a **tier**:

| Tier         | Meaning                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **CORE**     | In the synopsis scope, objectives, model description, DFDs or architecture. Must be built.                                                 |
| **OPTIONAL** | Called for by the mandated stack or needed for real college use, but not stated in the synopsis. Built only if approved.                   |
| **FUTURE**   | Listed in synopsis §8 _Future Scope_. Designed for (no dead ends in the schema or API) but not built in the first release unless approved. |

No synopsis feature has been removed. Where the synopsis puts the same capability in both _Scope_ and _Future Scope_ (fees, exams, notifications), the core part and the future part are split explicitly and the split is logged as an ambiguity.

---

## 1. Introduction

### 1.1 Purpose

EduConnect is a centralized web platform that connects college administration, faculty, students and parents. It keeps student records (attendance, fees, marks, forms and documents) and **automatically sends personalized notifications to parents** when conditions in those records need attention. `[SYN p.7, p.8]`

### 1.2 Problem being solved `[SYN p.8]`

- Colleges rely on phone calls, notice boards, WhatsApp groups and manual records.
- Parents learn too late about low attendance, pending fees, exam performance, incomplete forms and deadlines.
- Staff contact parents one by one, which adds workload and leaves gaps.
- Messaging apps carry general announcements, not personalized updates from each student's records.

### 1.3 Objectives `[SYN p.9]`

| ID    | Objective                                                                                            |
| ----- | ---------------------------------------------------------------------------------------------------- |
| OBJ‑1 | Improve communication between administration and parents with timely updates                         |
| OBJ‑2 | Automate attendance alerts when attendance falls below the required percentage                       |
| OBJ‑3 | Keep fee records; remind about unpaid fees and approaching payment deadlines                         |
| OBJ‑4 | Share exam marks, progress reports and performance information with parents                          |
| OBJ‑5 | Notify parents **and students** about incomplete forms, pending documents and submission dates       |
| OBJ‑6 | Provide a centralized dashboard for attendance, fees, academic records and other student information |
| OBJ‑7 | Reduce repetitive manual communication for staff                                                     |
| OBJ‑8 | Increase parental involvement                                                                        |

### 1.4 Scope `[SYN p.10]`

In scope (initial, **single college**): Student Information Management, Attendance Monitoring, Fee Management (records and reminders), Academic Performance Tracking, Form & Document Management, Automated Parent Notifications, Centralized role‑based Dashboard. Announcements (notices, exam schedules, events) are in scope through the Admin/Teacher modules and DFD process 4.0. `[SYN p.21, p.31]`

Out of scope for the first release (future scope `[SYN p.35–36]`): multiple institutions, native mobile apps, online fee payment, AI performance analysis, automated attendance hardware (QR/RFID/biometric), multilingual UI, parent–teacher messaging, MFA and advanced encryption.

### 1.5 Definitions

| Term              | Meaning                                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Parent / Guardian | An adult registered as a student's contact who receives notifications. The synopsis uses "parent"; the DFD‑1 uses "Parent / Guardian". |
| Staff             | Admin and Teacher users                                                                                                                |
| Trigger           | A condition in student data that creates a notification (for example attendance < threshold)                                           |
| Outbox            | A durable queue table of notifications waiting to be delivered                                                                         |
| Delivery          | One attempt to send one notification on one channel (in‑app, email or WhatsApp)                                                        |

### 1.6 References

Synopsis §1–§10; architecture Fig 6.1.1; DFD Level‑0 Fig 6.2.1; DFD Level‑1 Fig 6.3.1; literature: See et al. (2021), Kraft & Rogers (2015), Musaddiq et al. (2024). The 2024 attendance‑messaging study says it matters to _check whether notifications reach parents_, which is why delivery‑status tracking is CORE (FR‑NOT‑09). `[SYN p.14]`

---

## 2. Overall description

### 2.1 Product perspective

A new system replacing manual and WhatsApp‑group communication. The synopsis describes a four‑layer architecture (Presentation, Application, Database, Notification) `[SYN p.27–28]`, realized here with the mandated stack:

| Synopsis layer               | Realization `[STACK]`                                                                                                                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Presentation (Web / Mobile)  | Staff dashboard (React + Vite + TS + Tailwind), Parent & Student portal (same stack), optional Expo mobile app                                                        |
| Application (business logic) | Python 3.12 Flask REST API on Render                                                                                                                                  |
| Database                     | Supabase PostgreSQL (+ Storage for documents, Realtime for live inbox)                                                                                                |
| Notification                 | In‑app inbox (Supabase Realtime), Email (Brevo API), WhatsApp (Meta WhatsApp Business Cloud API). SMS appears in the synopsis but not in the mandated stack, see A‑03 |

### 2.2 User classes `[SYN p.21, p.29, Fig 6.1.1]`

| Role                                   | Description                                                                                      | Technical skill                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Administrator (College Administration) | Manages students, teachers, parents, fees, forms, announcements, rules and reports               | Moderate                                   |
| Teacher (Faculty)                      | Records attendance, enters marks and academic updates, publishes announcements (when authorized) | Moderate                                   |
| Student                                | Views own attendance, marks, notices and pending tasks; submits profile details and requests     | Basic                                      |
| Parent / Guardian                      | Views linked child's attendance, progress, fees, pending forms and notices; receives alerts      | Basic, possibly very low (§7 limitation 2) |

Roles beyond these four (Super Admin, HOD, Accountant/Fee Clerk, Class Teacher/Mentor) are **not** in the synopsis; see A‑06.

### 2.3 Operating environment

- Users: current Chrome, Edge, Firefox on desktop, laptop, tablet and smartphone (responsive). `[SYN p.16–17, p.19]`
- Development: Windows 10/11, VS Code. `[SYN p.18]` (Production hosting is Linux on Render/Vercel, which differs from the synopsis, see A‑01.)
- Minimum hardware for users and developers: Core i3, 4 GB RAM (8 GB recommended), 256 GB storage, stable internet. `[SYN p.16]`

### 2.4 Design and implementation constraints

| ID   | Constraint                                                                                                 | Source                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| C‑01 | Backend: Python 3.12 + Flask REST API                                                                      | `[STACK]` (synopsis says FastAPI, see A‑01)                               |
| C‑02 | Database: Supabase PostgreSQL                                                                              | `[STACK]` (synopsis says MySQL or SQLite, see A‑01)                       |
| C‑03 | Frontends: React + Vite + TypeScript + Tailwind                                                            | `[STACK]`, compatible with "HTML, CSS, React.js, JavaScript" `[SYN p.18]` |
| C‑04 | Auth: Supabase Auth; roles and permissions enforced on the server                                          | `[STACK]` + `[SYN p.25]`                                                  |
| C‑05 | Email via Brevo API; WhatsApp via Meta Cloud API                                                           | `[STACK]` + `[SYN-FIG 6.1.1, 6.3.1]`                                      |
| C‑06 | Hosting: Render (API), Vercel (frontends)                                                                  | `[STACK]`                                                                 |
| C‑07 | Secrets (service_role key, Brevo key, WhatsApp token) live **only** on the backend                         | Project brief                                                             |
| C‑08 | No localStorage as a database; no dummy data in place of real backend features; no disconnected UI screens | Project brief                                                             |
| C‑09 | Tests: Pytest, frontend unit tests, Playwright E2E                                                         | `[STACK]`                                                                 |

### 2.5 Assumptions and dependencies

- The college will supply real academic structure (departments, programmes, classes, subjects) and student/parent data. Format unknown (A‑15).
- Parents have at least one reachable contact (email or WhatsApp‑capable mobile number). Not guaranteed (A‑08).
- WhatsApp sending needs a verified Meta Business account, a registered phone number and **pre‑approved message templates**. Lead time is outside the team's control (R‑02).
- Brevo needs a verified sender; a custom domain is needed for good inbox placement (R‑05).

---

## 3. Functional requirements

Format: `FR-<MODULE>-<nn>` · requirement · tier · source. The checklist in `02-feature-inventory-and-checklists.md` tracks the same IDs.

### 3.1 Authentication & access (DFD‑1 process 1.0) — module M01

| ID         | Requirement                                                                                              | Tier                                   | Source                            |
| ---------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------- | --------------------------------- |
| FR‑AUTH‑01 | All users (Admin, Teacher, Student, Parent) sign in with authorized credentials before using any feature | CORE                                   | p.21, p.31                        |
| FR‑AUTH‑02 | After sign‑in the system routes the user to features permitted for their role only                       | CORE                                   | p.31                              |
| FR‑AUTH‑03 | Role and permissions are decided on the server from the database, never from client‑supplied data        | CORE                                   | p.25, `[STACK]`                   |
| FR‑AUTH‑04 | Users can sign out; staff can sign out of all devices                                                    | OPTIONAL                               | `[PROP]` A‑07                     |
| FR‑AUTH‑05 | Password reset by email                                                                                  | CORE (needed for secure login to work) | p.19 "secure login"               |
| FR‑AUTH‑06 | Accounts are provisioned by Admin (invite) rather than open self‑registration                            | OPTIONAL                               | `[PROP]` A‑07                     |
| FR‑AUTH‑07 | Parents without email can sign in with a phone number                                                    | OPTIONAL                               | `[PROP]` A‑08                     |
| FR‑AUTH‑08 | Admin can deactivate a user; deactivated users cannot sign in or receive data                            | CORE                                   | p.21 "manages … user information" |
| FR‑AUTH‑09 | Multi‑factor authentication                                                                              | FUTURE                                 | p.35 (6)                          |

### 3.2 Student Information Management (DFD‑1 2.0 / diagram 1.0) — module M03

| ID        | Requirement                                                                                                                                            | Tier                                                                | Source                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | --------------------------------------------------- |
| FR‑SIM‑01 | Admin can add, update, view and deactivate student records: personal info, academic details, class, status                                             | CORE                                                                | p.10, p.31                                          |
| FR‑SIM‑02 | Admin can add, update, view and deactivate teacher records                                                                                             | CORE                                                                | p.21, p.31                                          |
| FR‑SIM‑03 | Admin can add, update and view parent/guardian records, including contact details (phone, WhatsApp number, email)                                      | CORE                                                                | p.10, p.21                                          |
| FR‑SIM‑04 | Each student is linked to one or more registered parents/guardians; a parent may be linked to more than one student (siblings)                         | CORE (linking) / `[PROP]` cardinality A‑09                          | p.10 "registered parent contact information"        |
| FR‑SIM‑05 | Teachers can view student details and class records for classes they teach                                                                             | CORE                                                                | DFD‑0 "Student details and class records" → Teacher |
| FR‑SIM‑06 | Students can view their own profile and submit profile details/corrections                                                                             | CORE (view) / OPTIONAL (edit flow)                                  | DFD‑0 "Profile/details and requests" A‑13           |
| FR‑SIM‑07 | Students can raise requests to the college                                                                                                             | CORE (named in DFD‑0) – **content undefined**                       | DFD‑0, A‑13                                         |
| FR‑SIM‑08 | Validation stops duplicate or incorrect records (unique enrolment no., valid phone/email, required fields)                                             | CORE                                                                | p.19 (Data Integrity)                               |
| FR‑SIM‑09 | Maintain the academic structure: departments, programmes, academic years, semesters, classes/divisions, subjects, teacher‑to‑class‑subject assignments | CORE (implied by attendance/marks per class) / detail `[PROP]` A‑14 | p.10, p.31                                          |
| FR‑SIM‑10 | Bulk import students, parents and teachers from CSV/Excel with a validation report                                                                     | OPTIONAL                                                            | `[PROP]` A‑15                                       |
| FR‑SIM‑11 | Academic‑year rollover (promote classes, archive past years)                                                                                           | OPTIONAL                                                            | `[PROP]` A‑16                                       |

### 3.3 Attendance Monitoring (DFD‑1 3.0) — module M04

| ID        | Requirement                                                                                              | Tier   | Source                                              |
| --------- | -------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------- |
| FR‑ATT‑01 | Teachers record attendance for their assigned class (and subject, if per‑subject, A‑10) per session/date | CORE   | p.10, p.21, p.31                                    |
| FR‑ATT‑02 | Teachers can correct attendance they recorded; corrections are audited                                   | CORE   | p.10 "update attendance records", p.33 limitation 6 |
| FR‑ATT‑03 | The system calculates each student's attendance percentage (overall and per subject, A‑10)               | CORE   | p.10                                                |
| FR‑ATT‑04 | The system identifies students below the college's required percentage                                   | CORE   | p.9 OBJ‑2, p.10                                     |
| FR‑ATT‑05 | The required percentage is configurable by Admin (default value to be confirmed, A‑04)                   | CORE   | p.10 "the college's required percentage"            |
| FR‑ATT‑06 | Students view their own attendance details                                                               | CORE   | p.21, p.29                                          |
| FR‑ATT‑07 | Parents view their linked child's attendance                                                             | CORE   | p.21                                                |
| FR‑ATT‑08 | Admin/teachers see a list of students below threshold (defaulter list)                                   | CORE   | p.10 "identify students"                            |
| FR‑ATT‑09 | QR / RFID / biometric attendance capture                                                                 | FUTURE | p.35 (7)                                            |

### 3.4 Fee Management — module M05

| ID        | Requirement                                                                  | Tier                                                        | Source                        |
| --------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------- |
| FR‑FEE‑01 | Admin keeps each student's fee records: amount due, paid, pending, due dates | CORE                                                        | p.10 (3), p.9 OBJ‑3           |
| FR‑FEE‑02 | Admin records payments received (offline: cash/cheque/bank)                  | CORE                                                        | p.10 "paid and pending fees"  |
| FR‑FEE‑03 | The system creates reminders for unpaid fees and upcoming payment deadlines  | CORE                                                        | p.9, p.10                     |
| FR‑FEE‑04 | Parents (and students, A‑12) view fee status and pending amounts             | CORE                                                        | p.9 OBJ‑6 "fees" on dashboard |
| FR‑FEE‑05 | Parents view payment history                                                 | FUTURE (listed in future scope) / low‑cost to include, A‑11 | p.35 (4)                      |
| FR‑FEE‑06 | Online fee payment                                                           | FUTURE                                                      | p.35 (4), p.10                |
| FR‑FEE‑07 | Fee structures by programme/year (fee heads, installments, concessions)      | `[PROP]` A‑11                                               | —                             |

### 3.5 Academic Performance Tracking — module M06

| ID        | Requirement                                                                        | Tier   | Source                                  |
| --------- | ---------------------------------------------------------------------------------- | ------ | --------------------------------------- |
| FR‑ACA‑01 | Teachers enter exam marks for their assigned class‑subjects                        | CORE   | p.10 (4), p.21, DFD‑0                   |
| FR‑ACA‑02 | Teachers enter other academic updates (remarks, progress information)              | CORE   | p.21 "update academic information"      |
| FR‑ACA‑03 | The system keeps academic progress per student (by assessment, subject, semester)  | CORE   | p.9 OBJ‑4, p.10                         |
| FR‑ACA‑04 | Marks are shared with parents and students when published                          | CORE   | p.9 OBJ‑4, DFD‑0                        |
| FR‑ACA‑05 | Academic progress reports are viewable (and exportable, A‑17)                      | CORE   | p.9 OBJ‑4 "academic progress reports"   |
| FR‑ACA‑06 | Exam schedules are communicated (through announcements)                            | CORE   | p.5, p.21, p.31                         |
| FR‑ACA‑07 | Exam timetable management, online result publication workflow, performance reports | FUTURE | p.35 (5) — overlaps with core, see A‑18 |
| FR‑ACA‑08 | AI performance analysis                                                            | FUTURE | p.35 (2)                                |

### 3.6 Form & Document Management — module M07

| ID        | Requirement                                                                                              | Tier                                       | Source                                            |
| --------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------- |
| FR‑FRM‑01 | Admin defines required forms/documents with description, target students/classes and submission deadline | CORE                                       | p.10 (5)                                          |
| FR‑FRM‑02 | The system tracks per‑student status (pending / submitted / verified / rejected, A‑19)                   | CORE                                       | p.10 "track", p.7 "incomplete form notifications" |
| FR‑FRM‑03 | Students (and parents) see their pending forms, documents and deadlines                                  | CORE                                       | p.9 OBJ‑5, DFD‑0 "pending tasks"                  |
| FR‑FRM‑04 | Students upload documents online (Supabase Storage)                                                      | `[PROP]` A‑19 (synopsis only says "track") | —                                                 |
| FR‑FRM‑05 | Staff mark a submission received/verified                                                                | CORE                                       | implied by tracking                               |

### 3.7 Announcements (DFD‑1 4.0) — module M08

| ID        | Requirement                                                                        | Tier                               | Source                               |
| --------- | ---------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------ |
| FR‑ANN‑01 | Admin publishes college notices, exam schedules, events and academic announcements | CORE                               | p.21, p.31                           |
| FR‑ANN‑02 | **Authorized** teachers publish announcements                                      | CORE                               | p.21, p.31 (authorization rule A‑06) |
| FR‑ANN‑03 | Announcements are targeted (whole college / department / class / individual, A‑20) | CORE (targeting) / levels `[PROP]` | p.31 "appropriate parents and users" |
| FR‑ANN‑04 | Students and parents view announcements relevant to them                           | CORE                               | p.21, p.29, p.31                     |
| FR‑ANN‑05 | Announcements can carry attachments (PDF/image)                                    | `[PROP]` A‑20                      | —                                    |
| FR‑ANN‑06 | Scheduled publishing and expiry                                                    | `[PROP]` A‑20                      | —                                    |

### 3.8 Notification Engine (DFD‑1 5.0; diagram 2.0–5.0) — module M09

| ID        | Requirement                                                                                                                                                 | Tier                                                                   | Source                                                   |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| FR‑NOT‑01 | The system detects trigger conditions in student records automatically (attendance below threshold, fees pending, deadlines approaching, documents pending) | CORE                                                                   | p.7, p.15                                                |
| FR‑NOT‑02 | It creates **personalized** notifications for the concerned parents (and students where stated)                                                             | CORE                                                                   | p.7, p.8                                                 |
| FR‑NOT‑03 | It sends notifications through Email                                                                                                                        | CORE                                                                   | p.18, p.23, Fig 6.1.1, DFD‑1 4.0                         |
| FR‑NOT‑04 | It sends notifications through WhatsApp                                                                                                                     | CORE                                                                   | Fig 6.1.1, DFD‑1 5.0, `[STACK]`                          |
| FR‑NOT‑05 | It sends notifications through SMS                                                                                                                          | **UNRESOLVED** (in synopsis text and Fig 6.1.1; not in mandated stack) | A‑03                                                     |
| FR‑NOT‑06 | In‑app notification inbox for all roles (Presentation layer "Notifications") with live updates                                                              | CORE (inbox) / Realtime `[STACK]`                                      | Fig 6.1.1, DFD‑1 "D3 → View Updates"                     |
| FR‑NOT‑07 | Admin/teacher define **rules/conditions** (attendance, fees, forms, exams, events)                                                                          | CORE                                                                   | DFD‑1 diagram "Rules / Conditions"                       |
| FR‑NOT‑08 | Message **templates and personalization rules** are managed                                                                                                 | CORE                                                                   | DFD‑1 diagram                                            |
| FR‑NOT‑09 | Each notification's details (status, timestamp, recipient, channel) are logged, and **delivery status** from the providers is recorded                      | CORE                                                                   | DFD‑1 "D2/D3 Notification Logs", "Delivery Status"; p.14 |
| FR‑NOT‑10 | Notification history is kept and checked so duplicates are not sent ("Past Notifications History" → Process Updates)                                        | CORE                                                                   | DFD‑1                                                    |
| FR‑NOT‑11 | Failed deliveries are retried and shown to Admin for action                                                                                                 | CORE (from limitation p.33 #4)                                         | p.33                                                     |
| FR‑NOT‑12 | Parents' channel consent and opt‑out are recorded (WhatsApp policy needs opt‑in)                                                                            | `[PROP]` A‑21 (compliance)                                             | —                                                        |
| FR‑NOT‑13 | Mobile push notifications                                                                                                                                   | FUTURE / OPTIONAL with Expo app                                        | p.35 (3)                                                 |
| FR‑NOT‑14 | Manual "send now" by staff to a student's parents (ad‑hoc personalized message)                                                                             | `[PROP]` A‑22                                                          | —                                                        |

### 3.9 Dashboards & Reports — module M10

| ID        | Requirement                                                                                                        | Tier          | Source                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------ | ------------- | -------------------------------------------------- |
| FR‑DSH‑01 | Role‑based centralized dashboard giving access to attendance, fees, academic records and other student information | CORE          | p.9 OBJ‑6, p.10 (7)                                |
| FR‑DSH‑02 | Admin gets reports and a dashboard (counts, defaulters, fee pending, delivery stats)                               | CORE          | DFD‑0 "Reports and dashboard", Fig 6.1.1 "Reports" |
| FR‑DSH‑03 | Teacher dashboard: assigned classes, attendance to take, marks to enter                                            | CORE          | DFD‑0                                              |
| FR‑DSH‑04 | Student dashboard: attendance status, marks, notices, pending tasks                                                | CORE          | DFD‑0                                              |
| FR‑DSH‑05 | Parent dashboard: per child, attendance, progress, fee status, pending forms, notices                              | CORE          | p.21, DFD‑0                                        |
| FR‑DSH‑06 | Report export (CSV/PDF)                                                                                            | `[PROP]` A‑17 | —                                                  |
| FR‑DSH‑07 | Profile page for every role                                                                                        | CORE          | Fig 6.1.1 "Profile"                                |

### 3.10 Administration, audit and settings — module M11

| ID        | Requirement                                                                                                | Tier                                                 | Source     |
| --------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------- |
| FR‑ADM‑01 | Admin manages users and their roles                                                                        | CORE                                                 | p.21, p.31 |
| FR‑ADM‑02 | Changes to attendance, marks, fees and records are written to an audit log (who, what, when, before/after) | `[PROP]` strongly recommended (answers limitation 6) | p.33       |
| FR‑ADM‑03 | System settings: attendance threshold, reminder lead times, channels on/off, college details               | CORE (threshold) / rest `[PROP]`                     | p.10       |

### 3.11 Future‑scope features (kept, not built in release 1) — `[SYN p.35–36]`

| ID    | Feature                                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------ |
| FS‑01 | Dedicated Android/iOS app (optional Expo client in stack)                                              |
| FS‑02 | AI‑based student performance analysis                                                                  |
| FS‑03 | Advanced notifications: SMS, email, mobile push for attendance, exams, assignments, activities         |
| FS‑04 | Online fee management: fee details, payment history, reminders, online payments                        |
| FS‑05 | Examination & result management: timetables, result publication, marks management, performance reports |
| FS‑06 | Improved security: MFA, data encryption, security monitoring                                           |
| FS‑07 | Attendance automation: QR, RFID, biometric                                                             |
| FS‑08 | Multilingual support: English, Marathi, Hindi                                                          |
| FS‑09 | Parent–teacher messaging and feedback                                                                  |
| FS‑10 | Cloud deployment for scalability, backups, availability (largely met by the mandated stack)            |
| FS‑11 | Multiple institutions `[SYN p.10]`                                                                     |

---

## 4. Business rules

| ID    | Rule                                                                                                                                                | Source / status                                                                                     |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| BR‑01 | A parent sees data **only** for students linked to them                                                                                             | p.15 "only information relevant to them"                                                            |
| BR‑02 | A student sees **only** their own data                                                                                                              | p.15                                                                                                |
| BR‑03 | A teacher may record and modify attendance and marks **only** for class‑subjects assigned to them                                                   | p.15 "authorized faculty"; assignment model `[PROP]` A‑06                                           |
| BR‑04 | Only Admin and _authorized_ teachers may publish announcements                                                                                      | p.21, p.31                                                                                          |
| BR‑05 | Attendance % = present sessions ÷ conducted sessions × 100 for the chosen window. What counts as present (late, OD, medical leave) is **undefined** | A‑10                                                                                                |
| BR‑06 | A student is a defaulter when attendance % < configured threshold                                                                                   | p.10; value A‑04                                                                                    |
| BR‑07 | A fee is _pending_ when amount paid < amount due; _overdue_ when pending after the due date                                                         | p.10                                                                                                |
| BR‑08 | A form/document is _incomplete_ when its status is not submitted/verified for a targeted student; _overdue_ after its deadline                      | p.10                                                                                                |
| BR‑09 | Marks become visible to students and parents only when published by the teacher/admin (no drafts shown)                                             | `[PROP]` A‑18                                                                                       |
| BR‑10 | The same trigger for the same student and period must not notify the same recipient more than once inside its cooldown window                       | DFD‑1 "past notification history"; cooldowns `[PROP]` A‑05                                          |
| BR‑11 | Notifications go only to guardians marked as notification recipients, on channels they have consented to                                            | `[PROP]` A‑21                                                                                       |
| BR‑12 | Corrections to records that already caused a notification must be audited; whether a correction message is sent is **undefined**                    | p.33 limitation 6, A‑23                                                                             |
| BR‑13 | Deactivated students/guardians do not receive notifications                                                                                         | `[PROP]`                                                                                            |
| BR‑14 | Only Admin can change the attendance threshold, reminder schedules, templates and channel settings                                                  | DFD‑1 "College Admin / Teacher" sets rules, **conflict**: diagram lets teachers set rules too, A‑06 |

---

## 5. Notification triggers (summary; full workflow in `05-notification-workflow.md`)

| ID    | Trigger                                                            | Recipients                   | Kind                                               | Source                          |
| ----- | ------------------------------------------------------------------ | ---------------------------- | -------------------------------------------------- | ------------------------------- |
| NT‑01 | Attendance % falls below threshold                                 | Parents (+ student `[PROP]`) | Event (after attendance save) + scheduled re‑check | p.7, p.9                        |
| NT‑02 | Fee due date approaching                                           | Parents (+ student)          | Scheduled                                          | p.9, p.10                       |
| NT‑03 | Fee pending past due date                                          | Parents                      | Scheduled                                          | p.7                             |
| NT‑04 | Exam marks published                                               | Parents, student             | Event                                              | p.9, DFD‑0                      |
| NT‑05 | Academic progress report published                                 | Parents, student             | Event                                              | p.9                             |
| NT‑06 | New required form/document assigned                                | Parents **and students**     | Event                                              | p.9 OBJ‑5                       |
| NT‑07 | Form/document deadline approaching                                 | Parents and students         | Scheduled                                          | p.9, p.15                       |
| NT‑08 | Form/document still pending after deadline                         | Parents and students         | Scheduled                                          | p.7                             |
| NT‑09 | Announcement published (notice / exam schedule / event / academic) | Targeted audience            | Event                                              | p.21, p.31                      |
| NT‑10 | Generic important deadline alert                                   | Targeted audience            | Scheduled                                          | p.7 "important deadline alerts" |
| NT‑11 | Delivery failed after retries                                      | Admin                        | System                                             | p.33                            |
| NT‑12 | Account invitation / password reset                                | The user                     | System (Supabase Auth)                             | `[PROP]`                        |

---

## 6. External interface requirements

### 6.1 User interfaces `[SYN p.25, Fig 6.1.1]`

- Common elements: Dashboard, Login, Profile, Notifications, Reports.
- Simple navigation, organized menus, readable text, usable by people with little technical knowledge. `[SYN p.19–20, p.25]`
- Responsive from 375 px phones to desktops. `[SYN p.19]`
- Accessibility: WCAG 2.1 AA target `[PROP]` (synopsis asks for "accessibility", p.20).

### 6.2 Software interfaces

| System                        | Purpose                                             | Direction                                    |
| ----------------------------- | --------------------------------------------------- | -------------------------------------------- |
| Supabase Auth                 | Identity, sessions, password reset, invites         | Frontends ↔ Auth; backend verifies JWT       |
| Supabase Postgres             | System of record                                    | Backend (service role) only for writes       |
| Supabase Storage              | Documents, announcement attachments, profile photos | Backend issues signed URLs                   |
| Supabase Realtime             | Live in‑app notifications                           | Frontends subscribe (RLS‑protected)          |
| Brevo Transactional Email API | Email notifications + delivery webhooks             | Backend → Brevo; Brevo → backend webhook     |
| Meta WhatsApp Cloud API       | Template messages + status webhooks                 | Backend → Graph API; Meta → backend webhook  |
| Scheduler                     | Runs time‑based triggers                            | Scheduler → backend internal endpoint (A‑24) |

### 6.3 Communication interfaces

HTTPS only; JSON REST; signed webhooks.

---

## 7. Non‑functional requirements

Synopsis §3.3 lists 10 attributes `[SYN p.19–20]`. Measurable targets are **proposed** (the synopsis gives none, A‑25).

| ID     | Attribute                 | Requirement                                                                                           | Proposed measurable target                                                                                             |
| ------ | ------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| NFR‑01 | Reliability               | Accurate information and notifications with minimum errors                                            | Zero lost notifications (outbox + retry); idempotent triggers; ≥ 95% backend test coverage on trigger logic            |
| NFR‑02 | Availability              | Available whenever users need it                                                                      | 99.5% monthly for API/frontends **on paid tiers**; Render free tier sleeps (R‑01)                                      |
| NFR‑03 | Security                  | Protect student details, parent contacts, attendance, academic data; secure login; access permissions | See `06-security-plan.md`; OWASP ASVS L2 controls for auth/access                                                      |
| NFR‑04 | Performance               | Fast responses without needless delay                                                                 | p95 API < 500 ms for reads on a warm instance; dashboard first load < 3 s on 4G; attendance save for 80 students < 2 s |
| NFR‑05 | Usability                 | Simple, clear, user‑friendly for non‑technical users                                                  | Core parent tasks (see attendance, fees, notices) ≤ 2 taps from the dashboard                                          |
| NFR‑06 | Maintainability           | Easy to update without breaking existing functions                                                    | Modular blueprints/services, migrations, CI tests on every push, typed API contracts                                   |
| NFR‑07 | Scalability               | Support more students, parents, teachers and institutions                                             | Design for 5,000 students / 10,000 guardians per college; `institution_id` on tenant tables if A‑02 is approved        |
| NFR‑08 | Compatibility             | Chrome, Edge (Firefox listed in p.18); desktops, laptops, tablets, phones                             | Last 2 versions of Chrome/Edge/Firefox; Safari iOS for parents `[PROP]`                                                |
| NFR‑09 | Data integrity            | Accurate and consistent records; validation against incorrect or duplicate data                       | DB constraints (FK, unique, check), server‑side validation, transactions                                               |
| NFR‑10 | Usability & accessibility | Clear navigation, readable text, organized sections                                                   | WCAG 2.1 AA, 16 px base font, keyboard access                                                                          |
| NFR‑11 | Privacy                   | Student and parent data protected against misuse                                                      | `[PROP]` India DPDP Act 2023 alignment; many polytechnic students are under 18 (A‑21)                                  |
| NFR‑12 | Auditability              | Know who changed what                                                                                 | `[PROP]` audit log on all writes to student data                                                                       |
| NFR‑13 | Observability             | Notification failures are visible                                                                     | Delivery dashboard; structured logs; health endpoint                                                                   |
| NFR‑14 | Backup & recovery         | Data recoverable                                                                                      | `[PROP]` daily backups; Supabase free tier limits apply (R‑04)                                                         |

---

## 8. Data requirements (summary; full plan in `04-database-er-plan.md`)

Stores named in the synopsis: D1 Student Database, D2/D3 Notification Logs `[DFD‑1]`; Centralized Database holding "Student Records, Attendance, Fees, Marks, Forms, etc." `[Fig 6.1.1]`; teacher records, parent contact information, announcements `[p.21, p.25, p.27]`.

---

## 9. Synopsis inconsistencies found during analysis

Logged in the risk and ambiguity register. The main ones:

1. Backend/database stack in synopsis (FastAPI, MySQL/SQLite) ≠ mandated stack (Flask, Supabase Postgres). → A‑01
2. Notification channels differ by section: text = email/SMS; Fig 6.1.1 = Email/SMS/WhatsApp; DFD‑1 = Email + WhatsApp only; stack = Brevo + WhatsApp. → A‑03
3. DFD Level‑1 **text** (6 processes: Auth, Manage Student Info, Attendance & Academic, Announcements, Generate Notifications, View Info) ≠ DFD Level‑1 **diagram** (5 processes: Manage Student Data, Process Updates, Generate Notifications, Send Email, Send WhatsApp). The diagram also repeats "Notification Logs" as both D2 and D3. → A‑26
4. Fees, exams and notifications appear in both core scope and future scope. → A‑11, A‑18, A‑03
5. Schedule says "eight weeks" but lists Weeks 1–7 (Phase 6 Documentation has no week). → A‑27
6. Literature Paper 1 is listed twice, with year 2020 in §2 and 2021 in §10. → A‑27
7. DFD‑0 text list is garbled (Administrator item merged into items 1 and 4). → A‑26
