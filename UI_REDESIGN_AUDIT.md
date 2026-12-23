# UI redesign audit (Phase 1)

Prepared 22 December 2026 from the code at `9bc95b8` (`main`), before any visual change.
Scope: the web apps `admin/` (administrators and teachers) and `portal/` (students and
parents) with their shared packages. The Android app comes later.

## 1. How the UI is built

| Topic           | Finding                                                                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stack           | React 19, React Router 7, TanStack Query 5, Vite 7, TypeScript, Tailwind CSS 4, `lucide-react`. Nothing needs replacing                                                                                   |
| Tokens          | `packages/ui/src/tokens.ts`, mirrored by `packages/ui/src/styles/theme.css` (a unit test keeps them equal). Pages use only token classes; there are no hex colours or stock Tailwind colours in page code |
| Themes          | Light, dark and device (`theme.ts`, `data-theme` on `<html>`, ADR-051), saved per device                                                                                                                  |
| Layouts         | `SidebarLayout` (staff), `TopNavLayout` (portal, with a bottom bar on phones), `AuthShell` (signed out)                                                                                                   |
| Icons           | Lucide everywhere, except three inline SVG role icons on the Welcome screen                                                                                                                               |
| Fonts           | The system font stack; Inter is not installed                                                                                                                                                             |
| Baseline checks | 277 tests, 5 typechecks and eslint, all clean on 22 December 2026                                                                                                                                         |

**Effect on the phone app.** `mobile/src/lib/theme.tsx` imports `colors`, `darkColors` and
`radii` from `packages/ui/src/tokens.ts`. Changing that file would restyle the Android app
at its next build, so the phone needs its own copy of the current values until its redesign.

## 2. Route inventory

Every route below is in scope. "File" is relative to the app's `src/pages/`.

### 2.1 Signed out (`packages/screens`)

| Route                                                           | App    | Screen                            | Component                    |
| --------------------------------------------------------------- | ------ | --------------------------------- | ---------------------------- |
| `/login`                                                        | Portal | Welcome, a card per role          | `LoginPage` / `WelcomeCards` |
| `/login?role=student`, `?role=parent`                           | Portal | Role login                        | `LoginPage`                  |
| `/login`, `/login?role=teacher`                                 | Staff  | Staff login                       | `LoginPage`                  |
| `/signup?role=student`, `?role=parent`                          | Portal | Create account                    | `SignUpPage`                 |
| `/signup`                                                       | Staff  | Create teacher account            | `SignUpPage`                 |
| `/forgot-password`                                              | Both   | Account, code, new password, done | `ForgotPasswordPage`         |
| `/reset-password`                                               | Both   | Older emailed link                | `ResetPasswordPage`          |
| `/verify-email`                                                 | Portal | Target of the verification link   | `VerifyEmailPage`            |
| `/student/dashboard`, `/parent/dashboard`, `/teacher/dashboard` | Both   | Redirects, no screen              | –                            |

### 2.2 Staff app

| Route                                                | Screen                                                               | Roles                     | File                                                |
| ---------------------------------------------------- | -------------------------------------------------------------------- | ------------------------- | --------------------------------------------------- |
| `/`                                                  | Admin dashboard                                                      | Admins                    | `admin/DashboardPage`                               |
| `/`                                                  | Teacher dashboard                                                    | Teacher                   | `teacher/TeacherDashboardPage`                      |
| `/`                                                  | Overview (super admin before choosing a college)                     | Super admin               | `OverviewPage`                                      |
| `/analytics`                                         | Analytics                                                            | Admins                    | `reports/AnalyticsPage`                             |
| `/reports`, `/reports/:reportKey`                    | Report catalogue, one report                                         | Admins                    | `reports/ReportsPages`                              |
| `/classes`, `/classes/:divisionId`                   | My classes, class roster                                             | Teacher                   | `MyClassesPage`, `ClassRosterPage`                  |
| `/attendance`                                        | Take attendance                                                      | Teacher, admins           | `attendance/TakeAttendancePage`                     |
| `/attendance/records`, `/:sessionId`                 | Records, lecture detail and correction                               | Teacher, admins           | `attendance/AttendanceRecordsPage`                  |
| `/attendance/reports`                                | Daily, monthly, subject-wise, student history                        | Teacher, admins           | `attendance/AttendanceReportsPage`                  |
| `/attendance/shortages`                              | Shortages                                                            | Teacher, admins           | `attendance/ShortagesPage`                          |
| `/exams`                                             | Examinations                                                         | Admins                    | `exams/ExamsPage`                                   |
| `/exams/setup`                                       | Types and grading                                                    | Admins                    | `exams/ExamSetupPage`                               |
| `/exams/:examId`                                     | Timetable, marks, results, history                                   | Admins                    | `exams/ExamDetailPage`                              |
| `/marks`, `/marks/:paperId/:divisionId`              | Mark sheets, one sheet                                               | Teacher, admins           | `exams/MarkEntryPage`                               |
| `/exam-reports`                                      | Subject-wise, result sheet                                           | Teacher, admins           | `exams/ExamReportsPage`                             |
| `/fees`, `/fees/:feeId`                              | Student fees, fee detail                                             | Admins                    | `fees/StudentFeesPage`, `fees/StudentFeeDetailPage` |
| `/fees/structures`                                   | Fee structures                                                       | Admins                    | `fees/FeeStructuresPage`                            |
| `/fees/payments`                                     | Payments                                                             | Admins                    | `fees/PaymentsPage`                                 |
| `/fees/reports`                                      | Fee reports                                                          | Admins                    | `fees/FeeReportsPage`                               |
| `/notices`, `/notices/:noticeId`                     | Notices and events, one notice                                       | All staff                 | `comms/DocumentsPage`                               |
| `/announcements`, `/new`, `/:id`, `/:id/edit`        | List, editor, detail                                                 | Authors                   | `comms/AnnouncementsPage`                           |
| `/ai`                                                | EduConnect AI settings and knowledge                                 | Admins                    | `admin/AiPage`                                      |
| `/forms`, `/new`, `/:formId/edit`                    | List, editor                                                         | Form managers             | `comms/FormsPage`                                   |
| `/forms/:formId`, `/forms/submissions/:assignmentId` | Submissions, review                                                  | Form managers             | `comms/FormDetailPage`                              |
| `/documents`                                         | Student documents                                                    | Admins                    | `comms/DocumentsPage`                               |
| `/queries`, `/queries/:queryId`                      | Queries, one query                                                   | Admins, assigned teachers | `queries/QueriesPages`                              |
| `/notifications`                                     | Notification dashboard                                               | Admins                    | `notifications/NotificationsPages`                  |
| `/notifications/log`, `/log/:deliveryId`             | Delivery log, one delivery                                           | Admins                    | `notifications/NotificationsPages`                  |
| `/notifications/contacts`                            | Contact problems                                                     | Admins                    | `notifications/NotificationsPages`                  |
| `/notifications/settings`, `/templates`              | Triggers and channels, templates                                     | Admins                    | `notifications/NotificationSettingsPages`           |
| `/reminders`                                         | Reminders and scheduled publication                                  | Admins                    | `comms/DocumentsPage`                               |
| `/students`, `/students/:studentId`                  | Students, student record                                             | Admins, teachers          | `StudentsPage`, `StudentDetailPage`                 |
| `/students/import`                                   | Bulk import                                                          | Admins                    | `admin/ImportPage`                                  |
| `/teachers`, `/teachers/:teacherId`                  | Teachers, one teacher                                                | Admins                    | `admin/TeachersPages`                               |
| `/assignments`                                       | Teaching assignments                                                 | Admins                    | `admin/AssignmentsPage`                             |
| `/parents`, `/parents/:parentId`                     | Parents, one parent                                                  | Admins                    | `admin/ParentsPages`                                |
| `/signups`                                           | Accounts, parent links, guardian removals                            | Approvers                 | `admin/SignupsPage`                                 |
| `/class-requests`                                    | Class requests                                                       | Admins                    | `admin/ClassRequestsPage`                           |
| `/contact-requests`                                  | Change requests                                                      | Admins                    | `queries/QueriesPages`                              |
| `/academics/:resource`                               | Departments, courses, academic years, semesters, divisions, subjects | Admins                    | `admin/AcademicResourcePage`                        |
| `/college`                                           | College and settings                                                 | Admins                    | `admin/SettingsPages`                               |
| `/colleges`                                          | Colleges                                                             | Super admin               | `admin/SettingsPages`                               |
| `/users`                                             | Users                                                                | `users.read`              | `UsersPage`                                         |
| `/accounts`                                          | Account management                                                   | Admins                    | `admin/AccountsPage`                                |
| `/roles`                                             | Roles and permissions                                                | Admins                    | `admin/SettingsPages`                               |
| `/audit`                                             | Audit log                                                            | Admins                    | `admin/AuditLogPage`                                |
| `/account`                                           | Account settings                                                     | All staff                 | `packages/screens` `AccountPage`                    |
| `/system`                                            | System status                                                        | All staff                 | `SystemStatusPage`                                  |
| `*`                                                  | Not found                                                            | All staff                 | `NotFoundPage`                                      |

### 2.3 Portal

| Route                                                            | Screen               | Roles            | File                             |
| ---------------------------------------------------------------- | -------------------- | ---------------- | -------------------------------- |
| `/`                                                              | Home                 | Student, parent  | `HomePage`                       |
| `/`                                                              | Waiting for approval | Pending accounts | `packages/screens` `PendingHome` |
| `/students/:studentId`                                           | Student record       | Student, parent  | `StudentPage`                    |
| `/attendance`, `/attendance/:studentId`                          | Attendance           | Student, parent  | `AttendancePage`                 |
| `/results`, `/results/:studentId`, `/results/:studentId/:examId` | Results, one result  | Student, parent  | `ResultsPage`                    |
| `/fees`, `/fees/:studentId`                                      | Fees                 | Student, parent  | `FeesPage`                       |
| `/inbox`                                                         | Inbox                | All              | `InboxPage`                      |
| `/notices`, `/notices/:noticeId`                                 | Notices, one notice  | Student, parent  | `NoticesPage`                    |
| `/events`, `/events/:noticeId`                                   | Events, one event    | Student, parent  | `EventsPage`, `NoticesPage`      |
| `/forms`, `/forms/:assignmentId`                                 | Forms, fill a form   | Student, parent  | `FormsPage`                      |
| `/documents`                                                     | Documents            | Student, parent  | `NoticesPage`                    |
| `/queries`, `/queries/new`, `/queries/:queryId`                  | Ask the Office       | Student, parent  | `QueriesPage`                    |
| `/profile`                                                       | My Details           | Student, parent  | `ProfilePage`                    |
| `/ai`                                                            | EduConnect AI        | Student only     | `AiPage`                         |
| `/messages`                                                      | Message settings     | All              | `MessagePreferencesPage`         |
| `/account`                                                       | Account settings     | All              | `packages/screens` `AccountPage` |
| `/status`                                                        | Service status       | Student, parent  | `ServiceStatusPage`              |
| `*`                                                              | Not found            | All              | `NotFoundPage`                   |

Both apps also have `RouteErrorPage`, and `RequireAuth` shows the unauthorised state.

## 3. Component inventory

Uses counted in page code (tests excluded).

| Shared component | Uses | Files | Shared component | Uses | Files |
| ---------------- | ---- | ----- | ---------------- | ---- | ----- |
| Button           | 284  | 70    | StatCard         | 83   | 16    |
| Card             | 213  | 62    | Table            | 82   | 43    |
| TextField        | 173  | 48    | AdminHeader      | 57   | 36    |
| Alert            | 161  | 49    | QueryBlock       | 48   | 24    |
| Badge            | 158  | 56    | CheckboxField    | 40   | 20    |
| SelectField      | 154  | 50    | TextAreaField    | 38   | 23    |
| EmptyState       | 97   | 50    | FormModal        | 36   | 20    |

Also shared: `Modal`, `ConfirmDialog`, `PageHeader`, `Breadcrumbs`, `Pagination`,
`SortableTh`, `PagedBody`, `ListToolbar`, `DescriptionList`, `ErrorState`, `StatusPage`,
`Skeleton` family, `Spinner`, `Steps`, `CodeInput`, `PasswordField`, `ThemeChooser`,
`Toast`, `ServiceStatusPanel`.

Because pages are built from these, tokens and shared parts carry most of the redesign.
Pages that also need their own work: both dashboards, portal home, Welcome and login,
AI chat, inbox, events, attendance entry, mark entry, analytics charts and imports.

## 4. Duplicated UI

| Pattern                                                         | Where                                                                             | Plan                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------ |
| Popover menus with the same open, Escape and outside-click code | `UserMenu`, `HeaderTools` (`Popover`), `TopNavLayout` (`MoreMenu`)                | Same panel style from shared classes |
| Tabs built by hand                                              | `AccountsPage`, `SignupsPage`; link-style tabs elsewhere                          | One shared tab style                 |
| `Loading` / `LoadError` helpers                                 | Portal attendance, fees, forms, notices, queries, results                         | Same shared states                   |
| Bar charts                                                      | `AttendanceTrend`, `ColumnChart`, results trend on portal home, `ProgressSection` | Same bar, axis and tooltip styling   |
| Icon and title panel                                            | Portal `HomePage` `Panel`; `CardHeader` elsewhere                                 | `CardHeader` gains an optional icon  |
| Unread dot and count                                            | Portal bell, staff bell, home panels, inbox                                       | One style                            |

## 5. Problems found before the redesign

| #   | Problem                                                                                    | Effect                                           |
| --- | ------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| B-1 | `text-danger-700` is used 11 times but no such token exists                                | Failed marks and some error messages are not red |
| B-2 | `bg-surface-muted` is used 3 times but no such token exists                                | Disabled mark boxes and one hover look normal    |
| B-3 | Neither app's `index.css` lists `packages/screens` for Tailwind                            | A class used only there is not generated         |
| B-4 | Small buttons are 32 px high                                                               | Below a comfortable touch size on phones         |
| B-5 | `SidebarLayout` receives a waiting count (`badge`) for Sign-up requests but never draws it | Administrators do not see the count              |

## 6. Requested screens that do not exist

These are reported, not invented. A redesign must not add figures the API does not send.

| Requested                                                                                                                                           | Today                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Admin dashboard: fees collected, published results, student distribution, recent registrations, pending approvals, recent activity, upcoming events | Not all in `GET /admin/dashboard`; to be checked field by field in Phase 4. Existing endpoints may be reused, no new backend work |
| Teacher: forms, documents, own notification page                                                                                                    | Teachers see forms only when granted, documents are for administrators, notifications are in the bell                             |
| Message details as a page; notification preferences for staff                                                                                       | The inbox opens messages in place; preferences exist in the portal only                                                           |
| Online fee payment                                                                                                                                  | Left out by decision (A-187)                                                                                                      |
| Profile photos                                                                                                                                      | Not stored; initials are used                                                                                                     |

## 7. Not checked in Phase 1

- The reference image has not been received. The direction comes from the written palette and rules.
- Screens were inventoried from code; opening each one is part of Phases 4 to 9.
