# EduConnect API

Base URL (production): `https://educonnect-api.onrender.com/api/v1`. Local: `http://localhost:5000/api/v1`.

All requests and responses are JSON (file uploads use `multipart/form-data`, file downloads stream the file).

## Conventions

**Authentication.** `POST /auth/login` with `{"email", "password", "app"}` where `app` is `staff` (admin dashboard), `portal` (parents and students) or `mobile` (parents, students, teachers). It returns an access token and a refresh token. Send `Authorization: Bearer <access_token>` on every other call; refresh with `POST /auth/refresh` before it expires. A token is only valid for the app it was issued for, and each user role may only use certain apps (for example a parent is refused by `staff`). `POST /auth/logout` ends the session (`scope: "global"` ends every session; `scope: "others"` ends every other session, keeps this one and sends a security notice; the reply says how many). `GET /auth/sessions` names each device (`device_name`, `device_type`, `client`); the phone app sends its model as `X-Device-Name` when signing in.

**Authorization.** Every endpoint checks the caller's role, institution and permission on the server (`services/permissions.py`). A parent sees only their linked children; a student only themselves; a teacher only their assigned divisions and subjects; a college admin only their college. Database row-level security repeats these rules as a second line of defence.

**Success envelope.**

```json
{ "success": true, "data": { }, "meta": { "page": 1, "per_page": 25, "total": 53 }, "request_id": "0a3c…" }
```

`meta` appears on paginated lists (`?page=`, `?per_page=`).

**Error envelope.**

```json
{ "success": false, "error": { "code": "validation_error", "message": "…", "details": { "field": "reason" } }, "request_id": "0a3c…" }
```

| Status | Meaning |
| --- | --- |
| 400 | Validation failed (`details` names the fields) |
| 401 | Missing, invalid or expired token |
| 403 | Signed in but not allowed (role, app, institution or permission) |
| 404 | Not found, or not visible to this user |
| 409 | Conflict (duplicate, stale version, already submitted) |
| 413 | Upload too large |
| 429 | Rate limited (login: 10 per minute, 50 per hour per IP) |
| 500 | Unexpected error; quote the `request_id` when reporting it |

**Request ids.** Every response carries `X-Request-ID` and `request_id`; the same id appears in the server logs.

**Webhooks.** `/webhooks/brevo` requires an `Authorization` header carrying `BREVO_WEBHOOK_SECRET`, as a Bearer token or as the password of HTTP Basic auth (set in Brevo's webhook settings). `/webhooks/whatsapp` answers Meta's `GET` verification with `WHATSAPP_VERIFY_TOKEN` and accepts `POST` only with a valid `X-Hub-Signature-256` made with `WHATSAPP_APP_SECRET`.

## Endpoints (309)

Generated from the application's registered routes; the description is the handler's name. Path parameters are shown as `<name>`.

### Health

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Live |
| GET | `/health/ready` | Ready |

### Authentication

| Method | Path | Description |
| --- | --- | --- |
| POST | `/auth/login` | Login. `{login, password, app}`: `login` is an email or a mobile number (10+ digits; the last 10 are compared). `email` is still accepted. A number shared by two accounts gives `409 phone_ambiguous` |
| POST | `/auth/logout` | Logout |
| POST | `/auth/password/change` | Change password |
| POST | `/auth/password/forgot` | Forgot password (emailed link; kept for older apps) |
| POST | `/auth/password/forgot-code` | `{login}`: email a 6-digit reset code. Same answer whether or not the account exists |
| POST | `/auth/password/check-code` | `{login, code}`: check the code before the new-password screen (does not use it up) |
| POST | `/auth/password/reset-code` | `{login, code, password}`: set the new password and end every session. `"Your password has been updated successfully."` |
| POST | `/auth/password/reset` | Reset password |
| POST | `/auth/refresh` | Refresh |
| GET | `/auth/sessions` | Sessions |
| DELETE | `/auth/sessions/<session_id>` | Revoke session |
| GET | `/auth/me` | The signed-in user (same answer as `/me`), with `email_verified`, `email_verified_at`, `pending_email`, `limited` (waiting for approval) and `signup` `{status, note, created_at}` |
| GET | `/auth/email-status` | `{email, verified, verified_at, pending_email}`, read from Supabase Auth (the only source of truth) |
| POST | `/auth/send-verification` | Email a verification link to the signed-in person. `409 already_verified` when done. 3 an hour, 10 a day |
| POST | `/auth/verify-email-callback` | Public. `{token_hash, type, u?}` from the emailed link; Supabase Auth checks the token. `{status: "verified" \| "waiting", message}`; a wrong, used or expired link is `400 invalid_link`. 30 an hour per IP |
| POST | `/auth/email/change` | `{new_email, password}`: sends a link to the new address (and a notice to the old one); the login email changes only when the link is opened |
| DELETE | `/auth/email/change` | Cancel a waiting email change |

**Email verification is optional (design v3).** Nobody has to verify an email to log in
or to use the app. The app can only ask for a link; it can never mark an email verified,
and the backend never trusts a "verified" flag from a client. Accounts the college office
creates count as verified (the office checked the address).

### Self sign-up and parent links (ADR-055, design v3)

Sign-up is off until a college admin turns it on; the form lists the colleges that have it on.
Creating an account signs the person in at once ("Account Created Successfully! Welcome to
EduConnect!"). The account is `pending`: until a staff member with `signups.approve`
approves it, only the routes marked **pending ok** below work (profile, settings, email,
notifications and parent link requests); every other route answers `403 account_pending`.
Every new account waits for a person to approve it; nothing is approved automatically.

| Method | Path | Who | Description |
| --- | --- | --- | --- |
| GET | `/auth/signup/colleges` | Public | Colleges taking accounts: `[{id, name, departments}]` (empty when none) |
| POST | `/auth/signup` | Public | `{college_id, role, app?, full_name, email, phone, password, …}`. `app` is `portal` (default), `staff` (teachers) or `mobile`. Student: `enrollment_no?` (admission number). Teacher: `employee_no?`, `department_id?`, `designation?`. Parent: `children?: [{admission_no \| code, relationship}]` (max 4). Only `full_name`, `email`, `phone` and `password` are required. `201` with a session: `{access_token, refresh_token, …, user, message}`. If Supabase Auth refuses unverified emails (register A-176), `201` `{email_verification_required: true, email, message}` and the link is emailed instead. `422` on `email` or `phone` when it already belongs to an account. Limited to 20 an hour and 100 a day per IP, and 6 a day per email |
| POST | `/auth/<role>/register` | Public | The same, with the role in the path (`student`, `parent`, `teacher`) |
| GET | `/me/link-code` | Student | Parent / Guardian Access: the code (null once expired), `status`, `expires_at`, `valid_hours`, `generations_left`, guardians linked (max 4) |
| POST | `/me/link-code/regenerate` | Student | New code; the old one stops working (429 `link_code_limit` after 5 in 24 hours) |
| GET | `/me/guardians` | Student | Linked guardians (name, relationship, since) and removal requests |
| POST | `/me/guardians/<parent_id>/removal-request` | Student | `{reason}` ask the college to remove a guardian (409 if one is waiting) |
| DELETE | `/me/guardian-removals/<request_id>` | Student | Withdraw a waiting removal request |
| GET | `/me/link-requests` | Parent | The parent's link requests; the student's name appears only after approval |
| POST | `/me/link-requests` | Parent | `{code, relationship}` or `{admission_no, relationship}`. A wrong code is `422`; 5 wrong codes an hour or 10 a day give `429 link_code_locked` |
| DELETE | `/me/link-requests/<request_id>` | Parent | Withdraw a pending request |
| GET | `/me/class` | Student | Their class: `state` = `enrolled` (with `current_class`), `requested` (with `request`), `verify_email` or `choose` (with the `semesters` of their course and their divisions) (A-195) |
| POST | `/me/class-request` | Student | `{semester_id, division_id, roll_no}`: ask for a class. Needs a verified email and no class yet (`409 email_not_verified`, `409 already_enrolled`, `409 request_pending`); the division must belong to the semester of their course and the roll number be free (`422`). Admins get an in-app notice. 10 an hour |
| DELETE | `/me/class-request` | Student | Withdraw the waiting class request |
| GET | `/admin/class-requests` | `students.manage` (admins) | `?status=pending|approved|rejected|withdrawn` |
| POST | `/admin/class-requests/<request_id>/approve` | `students.manage` (admins) | `{semester_id?, division_id?, roll_no?}`: accept, with changes if needed; creates the enrollment and tells the student |
| POST | `/admin/class-requests/<request_id>/reject` | `students.manage` (admins) | `{reason?}`: the student is told and can choose again |
| POST | `/me/signup/reply` | Pending applicant | `{message}` (1–1,000 characters): answer the college's "needs more information" question. The request goes back to `pending` with the answer; approvers get an in-app notice. `409 nothing_to_answer` when no question is open. 10 an hour |
| GET | `/admin/signup-requests` | `signups.approve` | Queue (`status` = `pending`, `approved`, `needs_info`, `rejected`; `role`, `q`, paging), with possible matching records, `email_verified` and `auto_approved` (only on applications approved before v3) |
| GET | `/admin/signup-requests/summary` | `signups.approve` | Counts: `accounts`, `accounts_ready` (waiting for a decision), `links` |
| GET | `/admin/signup-requests/<request_id>` | `signups.approve` | One application |
| POST | `/admin/signup-requests/<request_id>/approve` | `signups.approve` | Student: `{student_id}`, or `{course_id, enrollment_no, date_of_birth?}` to create the student record from the application (`409 duplicate` when the admission number or email is already a student's); parent: `{parent_id}` or nothing for a new record; teacher: `{employee_no, designation?}`. An unverified email does not block approval. Sends the person an email |
| POST | `/admin/signup-requests/<request_id>/reject` | `signups.approve` | `{reason?}`; the person gets an email and can apply again |
| POST | `/admin/signup-requests/<request_id>/request-info` | `signups.approve` | `{message}` (required): ask for more information. The account stays pending; the person sees the question in `/auth/me` (`signup.note`) and answers with `POST /me/signup/reply` |
| GET | `/admin/link-requests` | `signups.approve` | Parent link queue; `method` says whether the parent used the child's `code` or only the `admission_no` |
| POST | `/admin/link-requests/<request_id>/approve` | `signups.approve` | `{is_primary, receives_notifications}`; needs the parent's account approved first (`409 account_not_approved`) |
| POST | `/admin/link-requests/<request_id>/reject` | `signups.approve` | `{reason?}` |
| GET | `/admin/guardian-removals` | `signups.approve` | `?status=pending\|approved\|rejected\|cancelled&page=` |
| POST | `/admin/guardian-removals/<request_id>/approve` | `signups.approve` | `{note?}` removes the link; the student is told |
| POST | `/admin/guardian-removals/<request_id>/reject` | `signups.approve` | `{note?}` keeps the link; the student is told |
| GET | `/admin/signup-settings` | `signups.approve` | `{signup_enabled, verification_auto_reminders, verification_first_after_hours, verification_second_after_hours, verification_final_after_hours, verification_cooldown_hours, verification_max_reminders}` |
| PUT | `/admin/signup-settings` | College admin (`users.manage`) | Any of those. Hours 1-720, reminders 1-10, first < second < final. Automatic reminders are off by default (24 h, 72 h, 7 days; 24 h apart; at most 3) |
| GET | `/admin/accounts` | Admins (`users.read`) | Account Management: `role` (`student`, `parent`, `teacher`), `email` (`verified`, `unverified`), `approval` (`pending`, `approved`, `rejected`, `needs_info`), `status`, `q` (name, email, student ID, employee ID), `since`, `until`, `institution_id` (super admin), paging. Each row has the email status, `identity_status` (`verified`, `pending`, `rejected`, `not_needed`), `approval_status`, registration and last login dates and the reminder count |
| GET | `/admin/accounts/unverified` | Admins (`users.read`) | The same list, unverified emails only |
| GET | `/admin/accounts/verification-summary` | Admins (`users.read`) | `{total, verified, unverified, pending_approval, active, by_role}` with the same date and college filters |
| POST | `/admin/accounts/<profile_id>/send-verification-reminder` | Admins (`users.manage`) | Send a reminder now. `409 already_verified`; `409 reminder_limit` inside the cooldown or at the cap. A reminder the email service refused is recorded with its reason and can be retried (it does not count) |
| GET | `/admin/accounts/<profile_id>/reminder-history` | Admins (`users.read`) | Every reminder: when, kind (`manual`, `auto_first`, `auto_second`, `auto_final`), by whom, to which address, accepted or failed |

**Approval and verification are separate.** After a rejection the login answers
`403 account_rejected`, and after **Ask for more information** `403 account_needs_info`,
each with the reason. Approval never needs a verified email, and verifying an email never
approves an account. Admins get one notification per new account ("New Account – Email
Not Verified"). Invitation links (`/auth/password/reset` with a token) still work.
Every step is in the audit log (`signup.*`, `auth.email_verification_*`, `auth.email_change_*`, `account.verification_reminder`, `link_request.*`, `link_code.*`).

### Current user (profile, sessions, push devices)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/me` | Me |
| GET | `/me/notification-preferences` | My notification preferences |
| PUT | `/me/notification-preferences` | Update my notification preferences |
| GET | `/me/notifications` | My notifications (`?unread=true&q=&category=&archived=true`); every message has a `link`, an in-app path such as `/fees` (push payloads carry the same `data.link`) |
| POST | `/me/notifications/<recipient_id>/read` | Mark notification read |
| POST | `/me/notifications/<recipient_id>/archive` | Archive a notification (also marks it read) |
| POST | `/me/notifications/<recipient_id>/unarchive` | Move a notification back to the inbox |
| POST | `/me/notifications/read-all` | Mark all notifications read |
| DELETE | `/me/push-devices` | Remove push device |
| GET | `/me/push-devices` | My push devices |
| POST | `/me/push-devices` | Register push device |

### Institutions

| Method | Path | Description |
| --- | --- | --- |
| GET | `/institutions` | Institutions |

### Staff

| Method | Path | Description |
| --- | --- | --- |
| GET | `/staff/queries` | Staff list |
| GET | `/staff/queries/<query_id>` | Staff get |
| GET | `/staff/queries/attachments/<attachment_id>/file` | Open a sender's file (admins, assignee) |
| POST | `/staff/queries/<query_id>/assign` | Assign |
| POST | `/staff/queries/<query_id>/notes` | Add note |
| POST | `/staff/queries/<query_id>/respond` | Respond |
| POST | `/staff/queries/<query_id>/status` | Set status |
| GET | `/staff/queries/options` | Staff options |

### Students

| Method | Path | Description |
| --- | --- | --- |
| GET | `/students` | List students |
| GET | `/students/<student_id>` | Get student |

### Divisions

| Method | Path | Description |
| --- | --- | --- |
| GET | `/divisions/<division_id>/students` | Division roster |

### Teacher

| Method | Path | Description |
| --- | --- | --- |
| GET | `/teacher/assignments` | Teacher assignments |
| GET | `/teacher/dashboard` | Teacher dashboard |

### Attendance

| Method | Path | Description |
| --- | --- | --- |
| GET | `/attendance/options` | Options |
| GET | `/attendance/reports/daily` | Daily report |
| GET | `/attendance/reports/monthly` | Monthly report |
| GET | `/attendance/reports/students/<student_id>` | Student report |
| GET | `/attendance/reports/subject` | Subject report |
| GET | `/attendance/sessions` | List sessions |
| POST | `/attendance/sessions` | Create session |
| GET | `/attendance/sessions/<session_id>` | Get session |
| PUT | `/attendance/sessions/<session_id>` | Update session |
| POST | `/attendance/sessions/<session_id>/cancel` | Cancel session |
| GET | `/attendance/sheet` | Sheet |
| GET | `/attendance/shortages` | Shortages |

### Fees

| Method | Path | Description |
| --- | --- | --- |
| GET | `/fees/overview` | Overview |
| GET | `/fees/payments/<payment_id>/receipt` | Receipt |
| GET | `/fees/students/<student_id>` | Student fees |

### Examinations

| Method | Path | Description |
| --- | --- | --- |
| GET | `/exams/mark-sheets` | List sheets |
| GET | `/exams/papers/<paper_id>/divisions/<division_id>/marks` | Get sheet |
| PUT | `/exams/papers/<paper_id>/divisions/<division_id>/marks` | Save marks |
| GET | `/exams/papers/<paper_id>/divisions/<division_id>/marks/history` | Mark history |
| POST | `/exams/papers/<paper_id>/divisions/<division_id>/marks/reopen` | Reopen marks |
| POST | `/exams/papers/<paper_id>/divisions/<division_id>/marks/submit` | Submit marks |
| GET | `/exams/reports/options` | Report options |
| GET | `/exams/reports/progress/<student_id>` | Staff progress |
| GET | `/exams/reports/result-sheet` | Result sheet |
| GET | `/exams/reports/subject` | Subject report |

### Results

| Method | Path | Description |
| --- | --- | --- |
| GET | `/results/overview` | Results overview |
| GET | `/results/students/<student_id>` | Student results |
| GET | `/results/students/<student_id>/exams/<exam_id>` | Exam result |
| GET | `/results/students/<student_id>/progress` | Student progress |

### Forms

| Method | Path | Description |
| --- | --- | --- |
| GET | `/forms` | List forms |
| POST | `/forms` | Create form |
| DELETE | `/forms/<form_id>` | Delete form |
| GET | `/forms/<form_id>` | Get form |
| PATCH | `/forms/<form_id>` | Update form |
| POST | `/forms/<form_id>/archive` | Archive |
| GET | `/forms/<form_id>/assignments` | Assignments |
| POST | `/forms/<form_id>/close` | Close |
| POST | `/forms/<form_id>/publish` | Publish |
| POST | `/forms/<form_id>/remind` | Remind |
| POST | `/forms/<form_id>/reopen` | Reopen |
| GET | `/forms/<form_id>/report` | Report |
| POST | `/forms/<form_id>/sync` | Sync |
| GET | `/forms/assignments/<assignment_id>` | Assignment |
| POST | `/forms/assignments/<assignment_id>/reopen` | Reopen assignment |
| POST | `/forms/assignments/<assignment_id>/review` | Review |
| GET | `/forms/options` | Options |

### Documents

| Method | Path | Description |
| --- | --- | --- |
| GET | `/documents` | Queue |
| DELETE | `/documents/<document_id>` | Delete |
| GET | `/documents/<document_id>/access-log` | Access log |
| GET | `/documents/<document_id>/file` | Download |
| POST | `/documents/<document_id>/verify` | Verify |
| GET | `/documents/students/<student_id>` | Student documents |
| POST | `/documents/students/<student_id>` | Upload |

### Announcements

| Method | Path | Description |
| --- | --- | --- |
| GET | `/announcements` | List announcements |
| POST | `/announcements` | Create |
| DELETE | `/announcements/<announcement_id>` | Delete |
| GET | `/announcements/<announcement_id>` | Get |
| PATCH | `/announcements/<announcement_id>` | Update |
| POST | `/announcements/<announcement_id>/archive` | Archive |
| POST | `/announcements/<announcement_id>/attachments` | Add attachment |
| DELETE | `/announcements/<announcement_id>/attachments/<attachment_id>` | Remove attachment |
| POST | `/announcements/<announcement_id>/publish` | Publish |
| POST | `/announcements/<announcement_id>/schedule` | Schedule |
| POST | `/announcements/<announcement_id>/unschedule` | Unschedule |
| GET | `/announcements/attachments/<attachment_id>/file` | Attachment file |
| GET | `/announcements/events` | Events (`?past=true&q=&category=`) |
| GET | `/announcements/feed` | Feed |
| GET | `/announcements/feed/<announcement_id>` | Read |
| GET | `/announcements/options` | Options |

### Parent / student portal

| Method | Path | Description |
| --- | --- | --- |
| GET | `/portal/dashboard` | Dashboard |
| GET | `/portal/forms` | Portal overview |
| GET | `/portal/forms/<assignment_id>` | Portal detail |
| POST | `/portal/forms/<assignment_id>/submit` | Portal submit (clears the draft) |
| PUT | `/portal/forms/<assignment_id>/draft` | Save answers as a draft (`{response}`) |
| DELETE | `/portal/forms/<assignment_id>/draft` | Discard the draft |
| GET | `/portal/profile` | Profile |
| PATCH | `/portal/profile` | Update profile |
| DELETE | `/portal/profile/email-request` | Withdraw email change |
| POST | `/portal/profile/email-request` | Request email change |
| POST | `/portal/profile/corrections` | Students: ask to correct name, date of birth or email |
| DELETE | `/portal/profile/corrections/<request_id>` | Withdraw a waiting correction |
| GET | `/portal/queries` | My queries |
| POST | `/portal/queries` | Submit query |
| GET | `/portal/queries/<query_id>` | My query |
| POST | `/portal/queries/<query_id>/close` | Close query |
| POST | `/portal/queries/<query_id>/messages` | Follow-up `{message}` (not when closed) |
| POST | `/portal/queries/<query_id>/attachments` | Add a file (multipart `file`; PDF, JPG, PNG; up to 3) |
| GET | `/portal/queries/attachments/<attachment_id>/file` | Open a file (sender) |
| GET | `/portal/students` | Students |

### EduConnect AI (students; A‑208)

Approved students only. Errors: 403 `ai_disabled` (the college has not turned it on),
429 `ai_limit_reached` (the college's daily limit) or `rate_limited`, 503
`ai_unavailable` (no Groq key or model on the server, or Groq is down; nothing is
stored, so the question can be sent again).

| Method | Path | Description |
| --- | --- | --- |
| GET | `/student/ai/status` | `{enabled, configured, available, daily_limit, used_today, remaining_today}` |
| POST | `/student/ai/chat` | `{message (≤1,000), conversation_id?}` → `{conversation_id, conversation_title, question, message}`; `message` has `content`, `sources[]` (`kind` data/guide/college, `title`, `link?`), `answer_kind` (model, cache, refusal, not_found) |
| GET | `/student/ai/conversations` | The student's conversations, newest first (50) |
| GET | `/student/ai/conversations/<id>` | One conversation with its messages |
| DELETE | `/student/ai/conversations/<id>` | Delete it and its messages |
| POST | `/student/ai/messages/<id>/feedback` | `{feedback: helpful \| unhelpful \| null}` on an answer |

### Parent

| Method | Path | Description |
| --- | --- | --- |
| GET | `/parent/children` | Parent children |

### Reports

| Method | Path | Description |
| --- | --- | --- |
| GET | `/reports` | Catalogue |
| GET | `/reports/<key>` | Report |
| GET | `/reports/options` | Options |

### Analytics

| Method | Path | Description |
| --- | --- | --- |
| GET | `/analytics` | Analytics |

### Administration (college admins)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/admin/academics/<resource>` | List rows |
| POST | `/admin/academics/<resource>` | Create |
| DELETE | `/admin/academics/<resource>/<row_id>` | Delete |
| GET | `/admin/academics/<resource>/<row_id>` | Get |
| PATCH | `/admin/academics/<resource>/<row_id>` | Update |
| GET | `/admin/academics/options` | Options |
| GET | `/admin/assignments` | List assignments |
| POST | `/admin/assignments` | Create assignment |
| POST | `/admin/assignments/<assignment_id>/end` | End assignment |
| GET | `/admin/audit-logs` | Audit logs |
| GET | `/admin/audit-logs/facets` | Audit facets |
| GET | `/admin/contact-requests` | Change requests: guardians' emails and students' corrections |
| POST | `/admin/contact-requests/<request_id>/approve` | Approve |
| POST | `/admin/contact-requests/<request_id>/reject` | Reject |
| GET | `/admin/dashboard` | Dashboard |
| GET | `/admin/exams` | List exams |
| POST | `/admin/exams` | Create exam |
| DELETE | `/admin/exams/<exam_id>` | Delete exam |
| GET | `/admin/exams/<exam_id>` | Get exam |
| PATCH | `/admin/exams/<exam_id>` | Update exam |
| POST | `/admin/exams/<exam_id>/cancel` | Cancel exam |
| POST | `/admin/exams/<exam_id>/papers` | Add paper |
| POST | `/admin/exams/<exam_id>/papers/add-all` | Add all papers |
| GET | `/admin/exams/<exam_id>/publications` | Publications |
| POST | `/admin/exams/<exam_id>/publish` | Publish results |
| GET | `/admin/exams/<exam_id>/results` | Preview results |
| POST | `/admin/exams/<exam_id>/schedule` | Schedule exam |
| GET | `/admin/exams/grading-presets` | Grading presets |
| GET | `/admin/exams/grading-schemes` | List schemes |
| POST | `/admin/exams/grading-schemes` | Create scheme |
| DELETE | `/admin/exams/grading-schemes/<scheme_id>` | Delete scheme |
| PATCH | `/admin/exams/grading-schemes/<scheme_id>` | Update scheme |
| DELETE | `/admin/exams/papers/<paper_id>` | Delete paper |
| PATCH | `/admin/exams/papers/<paper_id>` | Update paper |
| GET | `/admin/exams/types` | List types |
| POST | `/admin/exams/types` | Create type |
| PATCH | `/admin/exams/types/<type_id>` | Update type |
| POST | `/admin/fees/adjustments/<adjustment_id>/reverse` | Reverse adjustment |
| GET | `/admin/fees/payments` | List payments |
| POST | `/admin/fees/payments/<payment_id>/bounce` | Bounce payment |
| POST | `/admin/fees/payments/<payment_id>/clear` | Clear payment |
| POST | `/admin/fees/payments/<payment_id>/reverse` | Reverse payment |
| GET | `/admin/fees/reports/collections` | Collections report |
| GET | `/admin/fees/reports/defaulters` | Defaulters report |
| GET | `/admin/fees/reports/outstanding` | Outstanding report |
| GET | `/admin/fees/reports/structures` | Structures report |
| POST | `/admin/fees/run-daily` | Run daily |
| GET | `/admin/fees/structures` | List structures |
| POST | `/admin/fees/structures` | Create structure |
| DELETE | `/admin/fees/structures/<structure_id>` | Delete structure |
| GET | `/admin/fees/structures/<structure_id>` | Get structure |
| PATCH | `/admin/fees/structures/<structure_id>` | Update structure |
| POST | `/admin/fees/structures/<structure_id>/assign` | Assign structure |
| POST | `/admin/fees/structures/<structure_id>/assignment-preview` | Assignment preview |
| GET | `/admin/fees/student-fees` | List student fees |
| POST | `/admin/fees/student-fees` | Create obligation |
| GET | `/admin/fees/student-fees/<fee_id>` | Get student fee |
| PATCH | `/admin/fees/student-fees/<fee_id>` | Update student fee |
| POST | `/admin/fees/student-fees/<fee_id>/adjustments` | Add adjustment |
| POST | `/admin/fees/student-fees/<fee_id>/cancel` | Cancel student fee |
| POST | `/admin/fees/student-fees/<fee_id>/payments` | Record payment |
| POST | `/admin/imports/students/commit` | Import commit |
| POST | `/admin/imports/students/preview` | Import preview |
| GET | `/admin/imports/students/template` | Import template |
| GET | `/admin/institution` | Get institution |
| PATCH | `/admin/institution` | Update institution |
| PATCH | `/admin/institution/settings` | Update settings |
| GET | `/admin/institutions` | List institutions |
| POST | `/admin/institutions` | Create institution |
| GET | `/admin/administrators` | List college administrators (super admin) |
| POST | `/admin/administrators` | Add an administrator, email a set-password link |
| PATCH | `/admin/administrators/<admin_id>` | Edit name, email, phone, designation |
| POST | `/admin/administrators/<admin_id>/invite` | Resend the set-password email |
| POST | `/admin/administrators/<admin_id>/replace` | Hand the college to a new person |
| POST | `/admin/administrators/<admin_id>/remove` | Remove (access ends, history kept) |
| POST | `/admin/administrators/<admin_id>/restore` | Undo a removal |
| GET | `/admin/notifications/contact-issues` | Contact issues |
| GET | `/admin/notifications/deliveries` | Deliveries |
| GET | `/admin/notifications/deliveries/<delivery_id>` | Delivery |
| POST | `/admin/notifications/deliveries/<delivery_id>/retry` | Retry one |
| POST | `/admin/notifications/deliveries/retry` | Retry many |
| GET | `/admin/notifications/parents/<parent_id>/preferences` | Parent preferences |
| PUT | `/admin/notifications/parents/<parent_id>/preferences` | Update parent preferences |
| GET | `/admin/notifications/report` | Report |
| GET | `/admin/notifications/settings` | Get settings |
| PUT | `/admin/notifications/settings` | Put settings |
| GET | `/admin/notifications/stats` | Stats |
| GET | `/admin/notifications/templates` | Templates |
| DELETE | `/admin/notifications/templates/<code>/<channel>` | Reset template |
| PUT | `/admin/notifications/templates/<code>/email` | Save email |
| PUT | `/admin/notifications/templates/<code>/whatsapp` | Save whatsapp |
| POST | `/admin/notifications/templates/preview` | Preview |
| POST | `/admin/notifications/templates/whatsapp/sync` | Sync whatsapp |
| GET | `/admin/parents` | List parents |
| POST | `/admin/parents` | Create parent |
| DELETE | `/admin/parents/<parent_id>` | Delete parent |
| GET | `/admin/parents/<parent_id>` | Get parent |
| PATCH | `/admin/parents/<parent_id>` | Update parent |
| POST | `/admin/parents/<parent_id>/portal-access` | Parent portal access |
| POST | `/admin/reminders/run` | Run now |
| GET | `/admin/reminders/runs` | Runs |
| GET | `/admin/roles` | Roles |
| GET | `/admin/search` | Search |
| POST | `/admin/students` | Create student |
| PATCH | `/admin/students/<student_id>` | Update student. Changing the `email` of a student with a login changes the login email too (A-196): the new address counts as not verified until the student opens a verification link sent to it; the student gets an in-app notice. The same holds for `PATCH /admin/parents/<id>` and `PATCH /admin/teachers/<id>`. `409 duplicate` when another account uses the address |
| POST | `/admin/students/<student_id>/enrollments` | Add enrollment |
| PATCH | `/admin/students/<student_id>/enrollments/<enrollment_id>` | Update enrollment |
| POST | `/admin/students/<student_id>/guardians` | Link guardian |
| DELETE | `/admin/students/<student_id>/guardians/<parent_id>` | Unlink guardian |
| PATCH | `/admin/students/<student_id>/guardians/<parent_id>` | Update guardian |
| GET | `/admin/students/<student_id>/history` | Student history |
| POST | `/admin/students/<student_id>/portal-access` | Student portal access |
| POST | `/admin/students/<student_id>/status` | Student status |
| GET | `/admin/teachers` | List teachers |
| POST | `/admin/teachers` | Create teacher |
| GET | `/admin/teachers/<teacher_id>` | Get teacher |
| PATCH | `/admin/teachers/<teacher_id>` | Update teacher |
| POST | `/admin/teachers/<teacher_id>/invite` | Resend teacher invite |
| GET | `/admin/users` | List users |
| GET | `/admin/users/<profile_id>/permissions` | Get grants |
| PUT | `/admin/users/<profile_id>/permissions` | Set grants |
| POST | `/admin/users/<user_id>/activate` | Activate |
| POST | `/admin/users/<user_id>/deactivate` | Deactivate |

### EduConnect AI (college admins, `ai.manage`)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/admin/ai/settings` | `{ai_enabled, ai_daily_limit, configured, model}` (never the key) |
| PUT | `/admin/ai/settings` | `{ai_enabled?, ai_daily_limit? (1–500)}` (audited) |
| GET | `/admin/ai/usage` | `?days=1..90` questions and tokens per day, answer counts; no message text |
| GET | `/admin/ai/knowledge` | Knowledge sources |
| POST | `/admin/ai/knowledge` | Multipart `file` (PDF, TXT, Markdown; 5 MB) with `title?, source_type, status, expires_at?`, or JSON with `content`; 409 `duplicate_knowledge` for the same text |
| GET | `/admin/ai/knowledge/<id>` | One source with its extracted text |
| PATCH | `/admin/ai/knowledge/<id>` | `{title?, source_type?, status?, expires_at?, content?}`; new text re-indexes |
| DELETE | `/admin/ai/knowledge/<id>` | Delete a source and its index |
| POST | `/admin/ai/knowledge/<id>/reindex` | Rebuild its searchable parts |

### Provider webhooks (no login; signature-checked)

| Method | Path | Description |
| --- | --- | --- |
| POST | `/webhooks/brevo` | Brevo events |
| GET | `/webhooks/whatsapp` | Whatsapp verify |
| POST | `/webhooks/whatsapp` | Whatsapp events |
