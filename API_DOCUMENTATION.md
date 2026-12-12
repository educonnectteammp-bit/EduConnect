# EduConnect API

Base URL (production): `https://educonnect-api.onrender.com/api/v1`. Local: `http://localhost:5000/api/v1`.

All requests and responses are JSON (file uploads use `multipart/form-data`, file downloads stream the file).

## Conventions

**Authentication.** `POST /auth/login` with `{"email", "password", "app"}` where `app` is `staff` (admin dashboard), `portal` (parents and students) or `mobile` (parents, students, teachers). It returns an access token and a refresh token. Send `Authorization: Bearer <access_token>` on every other call; refresh with `POST /auth/refresh` before it expires. A token is only valid for the app it was issued for, and each user role may only use certain apps (for example a parent is refused by `staff`). `POST /auth/logout` ends the session (`scope: "global"` ends every session).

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

## Endpoints (238)

Generated from the application's registered routes; the description is the handler's name. Path parameters are shown as `<name>`.

### Health

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Live |
| GET | `/health/ready` | Ready |

### Authentication

| Method | Path | Description |
| --- | --- | --- |
| POST | `/auth/login` | Login |
| POST | `/auth/logout` | Logout |
| POST | `/auth/password/change` | Change password |
| POST | `/auth/password/forgot` | Forgot password |
| POST | `/auth/password/reset` | Reset password |
| POST | `/auth/refresh` | Refresh |
| GET | `/auth/sessions` | Sessions |
| DELETE | `/auth/sessions/<session_id>` | Revoke session |

### Current user (profile, sessions, push devices)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/me` | Me |
| GET | `/me/notification-preferences` | My notification preferences |
| PUT | `/me/notification-preferences` | Update my notification preferences |
| GET | `/me/notifications` | My notifications |
| POST | `/me/notifications/<recipient_id>/read` | Mark notification read |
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
| GET | `/announcements/events` | Events |
| GET | `/announcements/feed` | Feed |
| GET | `/announcements/feed/<announcement_id>` | Read |
| GET | `/announcements/options` | Options |

### Parent / student portal

| Method | Path | Description |
| --- | --- | --- |
| GET | `/portal/dashboard` | Dashboard |
| GET | `/portal/forms` | Portal overview |
| GET | `/portal/forms/<assignment_id>` | Portal detail |
| POST | `/portal/forms/<assignment_id>/submit` | Portal submit |
| GET | `/portal/profile` | Profile |
| PATCH | `/portal/profile` | Update profile |
| DELETE | `/portal/profile/email-request` | Withdraw email change |
| POST | `/portal/profile/email-request` | Request email change |
| GET | `/portal/queries` | My queries |
| POST | `/portal/queries` | Submit query |
| GET | `/portal/queries/<query_id>` | My query |
| POST | `/portal/queries/<query_id>/close` | Close query |
| GET | `/portal/students` | Students |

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
| GET | `/admin/contact-requests` | Contact requests |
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
| PATCH | `/admin/students/<student_id>` | Update student |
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

### Provider webhooks (no login; signature-checked)

| Method | Path | Description |
| --- | --- | --- |
| POST | `/webhooks/brevo` | Brevo events |
| GET | `/webhooks/whatsapp` | Whatsapp verify |
| POST | `/webhooks/whatsapp` | Whatsapp events |
