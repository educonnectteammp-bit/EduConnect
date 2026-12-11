# EduConnect – Database Entity Relationship Plan (Supabase PostgreSQL)

Synopsis data stores: **D1 Student Database**, **D2/D3 Notification Logs** (DFD‑1); Centralized Database of "Student Records, Attendance, Fees, Marks, Forms, etc." (Fig 6.1.1); teacher records, parent contacts, announcements (p.21, p.25, p.27). Below, those stores are normalized into tables. Columns marked _(A‑xx)_ depend on an open decision.

Conventions: `id uuid pk default gen_random_uuid()`, `created_at`, `updated_at`, `created_by`, soft delete via `status`/`archived_at` (no hard delete of student data). All tenant tables carry `institution_id` **if A‑02 is approved**. RLS enabled on every table, deny by default.

## 1. Entity list

### 1.1 Identity & access (M01)

| Table              | Key columns                                                                                                                                                                      | Notes                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `institutions`     | name, code, address, timezone (`Asia/Kolkata`), settings jsonb                                                                                                                   | One row initially (A‑02)                                                  |
| `profiles`         | **id = auth.users.id**, institution_id, role (`SUPER_ADMIN`/`ADMIN`/`TEACHER`/`STUDENT`/`PARENT`), full_name, email, phone, status (`invited`/`active`/`disabled`), last_seen_at | Authoritative role source                                                 |
| `roles`            | code, name                                                                                                                                                                       | Seeded                                                                    |
| `permissions`      | code (e.g. `attendance:write`), description                                                                                                                                      | Seeded                                                                    |
| `role_permissions` | role_code → permission_code                                                                                                                                                      | Seeded; editable by Super Admin later                                     |
| `user_permissions` | profile_id, permission_code, granted_by                                                                                                                                          | Per‑user grants, e.g. "authorized teacher" `announcements:publish` (A‑06) |

### 1.2 Academic structure (M02)

| Table                  | Key columns                                                               | Notes                                 |
| ---------------------- | ------------------------------------------------------------------------- | ------------------------------------- |
| `departments`          | name, code, hod_profile_id?                                               | e.g. Computer Science & Engineering   |
| `programs`             | department_id, name, code, duration_semesters                             | e.g. Diploma in CSE (A‑14)            |
| `academic_years`       | label `2026-27`, starts_on, ends_on, is_current                           | One current per institution           |
| `semesters`            | academic_year_id, program_id, number, starts_on, ends_on                  | Attendance windows (A‑10)             |
| `classes`              | program_id, academic_year_id, semester_id, name (e.g. `CO5I‑A`), division | "Class / division" (A‑14)             |
| `subjects`             | program_id, semester_number, code, name, type (theory/practical)          |                                       |
| `class_subjects`       | class_id, subject_id                                                      | Which subjects run in which class     |
| `teaching_assignments` | teacher_id, class_subject_id, is_class_teacher                            | Drives Teacher ASSIGNED scope (BR‑03) |

### 1.3 People (M03)

| Table                     | Key columns                                                                                                                                                                                           | Notes                                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `teachers`                | profile_id (unique), employee_no (unique), department_id, designation, status                                                                                                                         |                                         |
| `students`                | profile_id (nullable until invited), enrolment_no (unique), roll_no, current_class_id, first/middle/last name, dob, gender, address, admission_date, status (`active`/`detained`/`left`/`passed_out`) | Personal info p.10                      |
| `student_enrolments`      | student_id, class_id, academic_year_id, roll_no, from/to                                                                                                                                              | History for rollover (A‑16)             |
| `guardians`               | profile_id (nullable), full_name, relation, email, phone_e164, whatsapp_e164, preferred_language (`en` now; `mr`/`hi` future), status                                                                 | "Registered parent contact information" |
| `student_guardians`       | student_id, guardian_id, relationship, is_primary, receives_notifications                                                                                                                             | Many‑to‑many (A‑09)                     |
| `student_requests` (A‑13) | student_id, raised_by_profile_id, type, subject, body, status, resolved_by, resolution                                                                                                                | DFD‑0 "requests"                        |

### 1.4 Attendance (M04)

| Table                                             | Key columns                                                                                                                   | Notes                                                     |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `attendance_sessions`                             | class_subject_id (or class_id if daily, A‑10), session_date, period_no, session_type (lecture/practical), taken_by, locked_at | unique (class_subject_id, session_date, period_no)        |
| `attendance_records`                              | session_id, student_id, status (`P`/`A`/`L` late/`OD`/`ML`, A‑10), remark                                                     | unique (session_id, student_id)                           |
| `v_attendance_summary` (view / materialized view) | student_id, class_subject_id, semester_id, conducted, attended, percentage                                                    | Refreshed after saves or computed on the fly with indexes |

### 1.5 Fees (M05)

| Table                  | Key columns                                                                                                                               | Notes                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `fee_heads` (OPT)      | name (tuition, exam, development…)                                                                                                        | A‑11                  |
| `fee_structures` (OPT) | program_id, academic_year_id, fee_head_id, amount, due_date, installment_no                                                               | A‑11                  |
| `student_fees`         | student_id, academic_year_id, fee_head/description, amount_due, concession_amount, due_date, status (`pending`/`partial`/`paid`/`waived`) | CORE fee record       |
| `fee_payments`         | student_fee_id, amount, paid_on, mode (`cash`/`cheque`/`bank`/`online`), reference_no, receipt_no, recorded_by                            | Online mode is FUTURE |

### 1.6 Academic performance (M06)

| Table              | Key columns                                                                                                                                                                | Notes                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `assessments`      | class_subject_id, name, type (unit test / mid‑term / practical / term‑end, A‑18), max_marks, pass_marks, held_on, status (`draft`/`published`), published_at, published_by |                                                           |
| `marks`            | assessment_id, student_id, marks_obtained, is_absent, remark                                                                                                               | unique (assessment_id, student_id); check 0 ≤ marks ≤ max |
| `academic_remarks` | student_id, class_subject_id?, author_id, body, visibility (`student_parent`/`staff_only`)                                                                                 | "Academic updates"                                        |

### 1.7 Forms & documents (M07)

| Table               | Key columns                                                                                                                                                    | Notes                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `form_requirements` | title, description, kind (`form`/`document`), audience (class ids / all), deadline_at, requires_upload, created_by, status                                     |                                                                        |
| `form_submissions`  | requirement_id, student_id, status (`pending`/`submitted`/`verified`/`rejected`), submitted_at, verified_by, verified_at, rejection_reason, storage_path (OPT) | One row per targeted student, created when the requirement is assigned |

### 1.8 Announcements (M08)

| Table                            | Key columns                                                                                                                      | Notes |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `announcements`                  | title, body, category (`notice`/`exam_schedule`/`event`/`academic`), publish_at, expires_at, status, created_by, notify_channels |       |
| `announcement_audiences`         | announcement_id, scope (`all`/`department`/`program`/`class`/`student`), scope_id, include_parents, include_students             | A‑20  |
| `announcement_attachments` (OPT) | announcement_id, storage_path, filename, mime, size                                                                              |       |

### 1.9 Notifications (M09) — DFD‑1 D2/D3 merged into one log model

| Table                             | Key columns                                                                                                                                                                                                                | Notes                                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `notification_rules`              | trigger_code (NT‑xx), enabled, params jsonb (threshold %, lead_days[], repeat_every_days, cooldown_days), channels[], audience (`parents`/`students`/`both`)                                                               | "Rules / Conditions"                                                                          |
| `notification_templates`          | trigger_code, channel (`in_app`/`email`/`whatsapp`/`sms`), language, subject, body (with `{{student_name}}` etc.), whatsapp_template_name, whatsapp_template_language, meta_approval_status, version, is_active            | "Message Templates & Personalization Rules"                                                   |
| `notification_events`             | trigger_code, student_id, source_entity, source_id, period_key, dedupe_key (unique), payload jsonb, created_at                                                                                                             | One per detected condition; `dedupe_key` enforces BR‑10                                       |
| `notifications`                   | event_id, recipient_profile_id?, recipient_guardian_id?, title, body, category, link, read_at                                                                                                                              | In‑app inbox row; Realtime publication on this table, RLS `recipient_profile_id = auth.uid()` |
| `notification_deliveries`         | notification_id, channel, to_address (masked in UI), status (`queued`/`sending`/`sent`/`delivered`/`read`/`failed`/`skipped`), provider, provider_message_id, attempts, next_attempt_at, last_error, sent_at, delivered_at | The outbox + delivery log ("Delivery Status")                                                 |
| `channel_preferences` (OPT, A‑21) | guardian_id, channel, opted_in, consent_source, consent_at, opted_out_at                                                                                                                                                   | WhatsApp opt‑in proof                                                                         |
| `webhook_events`                  | provider, event_id (unique), payload, received_at, processed_at                                                                                                                                                            | Idempotent webhook handling                                                                   |

### 1.10 Audit & settings (M11)

| Table          | Key columns                                                                                        | Notes                                                            |
| -------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `audit_logs`   | actor_profile_id, action, entity, entity_id, before jsonb, after jsonb, ip, user_agent, created_at | Append‑only (no update/delete grants)                            |
| `app_settings` | key, value jsonb, updated_by                                                                       | e.g. `attendance.threshold_percent`, `notifications.quiet_hours` |
| `admin_events` | type, payload, created_at                                                                          | Realtime feed for the staff dashboard (TrustTrip pattern)        |

### 1.11 Storage buckets (Supabase Storage)

| Bucket                     | Visibility           | Content                                                                                |
| -------------------------- | -------------------- | -------------------------------------------------------------------------------------- |
| `student-documents`        | private              | Form/document uploads; path `{institution}/{student_id}/{requirement_id}/{uuid}.{ext}` |
| `announcement-attachments` | private (signed URL) | Notices, timetables                                                                    |
| `avatars`                  | private (signed URL) | Profile photos (OPT)                                                                   |

## 2. Relationships (ER diagram)

```mermaid
erDiagram
  INSTITUTIONS ||--o{ PROFILES : has
  PROFILES ||--o| TEACHERS : "is"
  PROFILES ||--o| STUDENTS : "is"
  PROFILES ||--o| GUARDIANS : "is"
  ROLES ||--o{ ROLE_PERMISSIONS : grants
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : in
  PROFILES ||--o{ USER_PERMISSIONS : has

  DEPARTMENTS ||--o{ PROGRAMS : offers
  DEPARTMENTS ||--o{ TEACHERS : employs
  PROGRAMS ||--o{ SUBJECTS : contains
  ACADEMIC_YEARS ||--o{ SEMESTERS : has
  SEMESTERS ||--o{ CLASSES : runs
  CLASSES ||--o{ CLASS_SUBJECTS : teaches
  SUBJECTS ||--o{ CLASS_SUBJECTS : in
  CLASS_SUBJECTS ||--o{ TEACHING_ASSIGNMENTS : assigned
  TEACHERS ||--o{ TEACHING_ASSIGNMENTS : holds

  CLASSES ||--o{ STUDENTS : "current class"
  STUDENTS ||--o{ STUDENT_ENROLMENTS : history
  STUDENTS ||--o{ STUDENT_GUARDIANS : has
  GUARDIANS ||--o{ STUDENT_GUARDIANS : linked

  CLASS_SUBJECTS ||--o{ ATTENDANCE_SESSIONS : held
  ATTENDANCE_SESSIONS ||--o{ ATTENDANCE_RECORDS : contains
  STUDENTS ||--o{ ATTENDANCE_RECORDS : marked

  STUDENTS ||--o{ STUDENT_FEES : owes
  STUDENT_FEES ||--o{ FEE_PAYMENTS : paid_by

  CLASS_SUBJECTS ||--o{ ASSESSMENTS : has
  ASSESSMENTS ||--o{ MARKS : records
  STUDENTS ||--o{ MARKS : scores
  STUDENTS ||--o{ ACADEMIC_REMARKS : receives

  FORM_REQUIREMENTS ||--o{ FORM_SUBMISSIONS : expects
  STUDENTS ||--o{ FORM_SUBMISSIONS : submits

  ANNOUNCEMENTS ||--o{ ANNOUNCEMENT_AUDIENCES : targets

  NOTIFICATION_RULES ||--o{ NOTIFICATION_EVENTS : detects
  STUDENTS ||--o{ NOTIFICATION_EVENTS : about
  NOTIFICATION_EVENTS ||--o{ NOTIFICATIONS : creates
  NOTIFICATIONS ||--o{ NOTIFICATION_DELIVERIES : sent_via
  NOTIFICATION_TEMPLATES ||--o{ NOTIFICATION_DELIVERIES : rendered_from
  GUARDIANS ||--o{ CHANNEL_PREFERENCES : sets
  PROFILES ||--o{ AUDIT_LOGS : performs
```

## 3. Integrity rules (DB level)

- Unique: `students.enrolment_no`, `teachers.employee_no`, `(attendance_sessions.class_subject_id, session_date, period_no)`, `(attendance_records.session_id, student_id)`, `(marks.assessment_id, student_id)`, `(form_submissions.requirement_id, student_id)`, `notification_events.dedupe_key`, `webhook_events(provider, event_id)`.
- Checks: marks within 0..max_marks; payment amount > 0; percentages 0–100; phone numbers stored in E.164.
- FKs with `on delete restrict` for student data (no cascade deletion of academic history).
- Indexes: every FK; `attendance_records(student_id)`, `notification_deliveries(status, next_attempt_at)`, `student_fees(due_date, status)`, `form_requirements(deadline_at)`.
- Atomic operations as Postgres functions: `save_attendance_session(...)`, `publish_assessment(...)`, `record_fee_payment(...)`, `enqueue_notification_event(...)`.

## 4. RLS policy sketch (defense in depth)

| Table group                                                                                                   | SELECT policy                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notifications`                                                                                               | `recipient_profile_id = auth.uid()` (needed for Realtime)                                                                                                             |
| student data (`students`, `attendance_records`, `marks` (published only), `student_fees`, `form_submissions`) | staff by role/assignment; student where `students.profile_id = auth.uid()`; parent where exists `student_guardians` link to a guardian with `profile_id = auth.uid()` |
| config (`notification_rules`, `templates`, `app_settings`, `audit_logs`)                                      | admins only                                                                                                                                                           |
| writes                                                                                                        | none for `anon`/`authenticated`; writes go through the backend's service role                                                                                         |

Helper SQL functions: `auth_role()`, `is_staff()`, `teacher_can_access_student(student_id)`, `guardian_can_access_student(student_id)`, all `security definer` with a fixed `search_path`.
