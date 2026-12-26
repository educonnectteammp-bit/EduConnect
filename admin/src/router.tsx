import type { Role } from '@educonnect/api-client';
import {
  ForgotPasswordPage,
  LoginPage,
  RequireAuth,
  ResetPasswordPage,
  SignUpPage,
  AccountPage,
  lazyPage,
  NotFoundPage,
  RouteErrorPage,
} from '@educonnect/screens';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { AppRoot } from './AppRoot';
import { brand } from './lib/api';
import { env } from './lib/env';
import { ClassRosterPage } from './pages/ClassRosterPage';
import { MyClassesPage } from './pages/MyClassesPage';
import { StudentsPage } from './pages/StudentsPage';
import { UsersPage } from './pages/UsersPage';
import { StaffLayout } from './StaffLayout';
import { RequireAnyPermission } from './components/RequireAnyPermission';
import { RequireInstitution } from './components/RequireInstitution';
import { HomePage } from './pages/HomePage';
import { AiAdminPage } from './pages/admin/AiPage';

const StudentDetailPage = lazyPage(() =>
  import('./pages/StudentDetailPage').then((m) => m.StudentDetailPage),
);
const SystemStatusPage = lazyPage(() =>
  import('./pages/SystemStatusPage').then((m) => m.SystemStatusPage),
);

// Administration screens load on first visit (keeps the first download small).
const AcademicResourcePage = lazyPage(() =>
  import('./pages/admin/AcademicResourcePage').then((m) => m.AcademicResourcePage),
);
const AssignmentsPage = lazyPage(() =>
  import('./pages/admin/AssignmentsPage').then((m) => m.AssignmentsPage),
);
const AuditLogPage = lazyPage(() =>
  import('./pages/admin/AuditLogPage').then((m) => m.AuditLogPage),
);
const ImportPage = lazyPage(() => import('./pages/admin/ImportPage').then((m) => m.ImportPage));
const ParentDetailPage = lazyPage(() =>
  import('./pages/admin/ParentsPages').then((m) => m.ParentDetailPage),
);
const AccountsPage = lazyPage(() =>
  import('./pages/admin/AccountsPage').then((m) => m.AccountsPage),
);
const SignupsPage = lazyPage(() => import('./pages/admin/SignupsPage').then((m) => m.SignupsPage));
const ClassRequestsPage = lazyPage(() =>
  import('./pages/admin/ClassRequestsPage').then((m) => m.ClassRequestsPage),
);
const ParentsPage = lazyPage(() => import('./pages/admin/ParentsPages').then((m) => m.ParentsPage));
const InstitutionPage = lazyPage(() =>
  import('./pages/admin/SettingsPages').then((m) => m.InstitutionPage),
);
const AdministratorsPage = lazyPage(() =>
  import('./pages/admin/AdministratorsPage').then((m) => m.AdministratorsPage),
);
const InstitutionsPage = lazyPage(() =>
  import('./pages/admin/SettingsPages').then((m) => m.InstitutionsPage),
);
const RolesPage = lazyPage(() => import('./pages/admin/SettingsPages').then((m) => m.RolesPage));
const TeacherDetailPage = lazyPage(() =>
  import('./pages/admin/TeachersPages').then((m) => m.TeacherDetailPage),
);
const TeachersPage = lazyPage(() =>
  import('./pages/admin/TeachersPages').then((m) => m.TeachersPage),
);

const AnalyticsPage = lazyPage(() =>
  import('./pages/reports/AnalyticsPage').then((m) => m.AnalyticsPage),
);
const ReportsPage = lazyPage(() =>
  import('./pages/reports/ReportsPages').then((m) => m.ReportsPage),
);
const ReportPage = lazyPage(() => import('./pages/reports/ReportsPages').then((m) => m.ReportPage));
const QueriesPage = lazyPage(() =>
  import('./pages/queries/QueriesPages').then((m) => m.QueriesPage),
);
const QueryDetailPage = lazyPage(() =>
  import('./pages/queries/QueriesPages').then((m) => m.QueryDetailPage),
);
const ContactRequestsPage = lazyPage(() =>
  import('./pages/queries/QueriesPages').then((m) => m.ContactRequestsPage),
);

const TakeAttendancePage = lazyPage(() =>
  import('./pages/attendance/TakeAttendancePage').then((m) => m.TakeAttendancePage),
);
const AttendanceRecordsPage = lazyPage(() =>
  import('./pages/attendance/AttendanceRecordsPage').then((m) => m.AttendanceRecordsPage),
);
const AttendanceSessionPage = lazyPage(() =>
  import('./pages/attendance/AttendanceRecordsPage').then((m) => m.AttendanceSessionPage),
);
const AttendanceReportsPage = lazyPage(() =>
  import('./pages/attendance/AttendanceReportsPage').then((m) => m.AttendanceReportsPage),
);
const ShortagesPage = lazyPage(() =>
  import('./pages/attendance/ShortagesPage').then((m) => m.ShortagesPage),
);

const StudentFeesPage = lazyPage(() =>
  import('./pages/fees/StudentFeesPage').then((m) => m.StudentFeesPage),
);
const StudentFeeDetailPage = lazyPage(() =>
  import('./pages/fees/StudentFeeDetailPage').then((m) => m.StudentFeeDetailPage),
);
const FeeStructuresPage = lazyPage(() =>
  import('./pages/fees/FeeStructuresPage').then((m) => m.FeeStructuresPage),
);
const PaymentsPage = lazyPage(() =>
  import('./pages/fees/PaymentsPage').then((m) => m.PaymentsPage),
);
const FeeReportsPage = lazyPage(() =>
  import('./pages/fees/FeeReportsPage').then((m) => m.FeeReportsPage),
);

const ExamsPage = lazyPage(() => import('./pages/exams/ExamsPage').then((m) => m.ExamsPage));
const ExamSetupPage = lazyPage(() =>
  import('./pages/exams/ExamSetupPage').then((m) => m.ExamSetupPage),
);
const ExamDetailPage = lazyPage(() =>
  import('./pages/exams/ExamDetailPage').then((m) => m.ExamDetailPage),
);
const MarkSheetsPage = lazyPage(() =>
  import('./pages/exams/MarkEntryPage').then((m) => m.MarkSheetsPage),
);
const MarkEntryPage = lazyPage(() =>
  import('./pages/exams/MarkEntryPage').then((m) => m.MarkEntryPage),
);
const ExamReportsPage = lazyPage(() =>
  import('./pages/exams/ExamReportsPage').then((m) => m.ExamReportsPage),
);

const FormsPage = lazyPage(() => import('./pages/comms/FormsPage').then((m) => m.FormsPage));
const FormEditorPage = lazyPage(() =>
  import('./pages/comms/FormsPage').then((m) => m.FormEditorPage),
);
const FormDetailPage = lazyPage(() =>
  import('./pages/comms/FormDetailPage').then((m) => m.FormDetailPage),
);
const SubmissionReviewPage = lazyPage(() =>
  import('./pages/comms/FormDetailPage').then((m) => m.SubmissionReviewPage),
);
const AnnouncementsPage = lazyPage(() =>
  import('./pages/comms/AnnouncementsPage').then((m) => m.AnnouncementsPage),
);
const AnnouncementEditorPage = lazyPage(() =>
  import('./pages/comms/AnnouncementsPage').then((m) => m.AnnouncementEditorPage),
);
const AnnouncementDetailPage = lazyPage(() =>
  import('./pages/comms/AnnouncementsPage').then((m) => m.AnnouncementDetailPage),
);
const DocumentsPage = lazyPage(() =>
  import('./pages/comms/DocumentsPage').then((m) => m.DocumentsPage),
);
const NoticesPage = lazyPage(() =>
  import('./pages/comms/DocumentsPage').then((m) => m.NoticesPage),
);
const NoticeDetailPage = lazyPage(() =>
  import('./pages/comms/DocumentsPage').then((m) => m.NoticeDetailPage),
);
const RemindersPage = lazyPage(() =>
  import('./pages/comms/DocumentsPage').then((m) => m.RemindersPage),
);

const NotificationDashboardPage = lazyPage(() =>
  import('./pages/notifications/NotificationsPages').then((m) => m.NotificationDashboardPage),
);
const DeliveryLogPage = lazyPage(() =>
  import('./pages/notifications/NotificationsPages').then((m) => m.DeliveryLogPage),
);
const DeliveryDetailPage = lazyPage(() =>
  import('./pages/notifications/NotificationsPages').then((m) => m.DeliveryDetailPage),
);
const ContactIssuesPage = lazyPage(() =>
  import('./pages/notifications/NotificationsPages').then((m) => m.ContactIssuesPage),
);
const NotificationSettingsPage = lazyPage(() =>
  import('./pages/notifications/NotificationSettingsPages').then((m) => m.NotificationSettingsPage),
);
const TemplatesPage = lazyPage(() =>
  import('./pages/notifications/NotificationSettingsPages').then((m) => m.TemplatesPage),
);

const AUDIENCE = 'For college administrators and teachers.';
const ADMINS: Role[] = ['SUPER_ADMIN', 'COLLEGE_ADMIN'];

export const routes: RouteObject[] = [
  {
    element: <AppRoot />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        path: '/login',
        element: (
          <LoginPage
            brand={brand}
            audience={AUDIENCE}
            signUpPath="/signup"
            signUpRoles={['teacher']}
            welcomeUrl={`${env.portalAppUrl}/login`}
          />
        ),
      },
      { path: '/forgot-password', element: <ForgotPasswordPage brand={brand} /> },
      { path: '/reset-password', element: <ResetPasswordPage brand={brand} /> },
      { path: '/signup', element: <SignUpPage brand={brand} roles={['teacher']} /> },
      // Dashboard address from the spec; the staff app's home is the teacher dashboard.
      { path: '/teacher/dashboard', element: <Navigate to="/" replace /> },
      {
        path: '/',
        element: (
          <RequireAuth roles={['SUPER_ADMIN', 'COLLEGE_ADMIN', 'TEACHER']}>
            <StaffLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, element: <HomePage /> },
          {
            path: 'classes',
            element: <RequireAuth roles={['TEACHER']} />,
            children: [
              { index: true, element: <MyClassesPage /> },
              { path: ':divisionId', element: <ClassRosterPage /> },
            ],
          },
          {
            // Attendance: teachers for their assigned classes, administrators for the
            // college (super admins pick a college first). The API enforces the scope.
            path: 'attendance',
            element: <RequireInstitution />,
            children: [
              {
                index: true,
                element: (
                  <RequireAuth permissions={['attendance.mark']}>
                    <TakeAttendancePage />
                  </RequireAuth>
                ),
              },
              {
                element: <RequireAuth permissions={['attendance.read']} />,
                children: [
                  { path: 'records', element: <AttendanceRecordsPage /> },
                  { path: 'records/:sessionId', element: <AttendanceSessionPage /> },
                  { path: 'reports', element: <AttendanceReportsPage /> },
                  { path: 'shortages', element: <ShortagesPage /> },
                ],
              },
            ],
          },
          {
            // Marks entry and examination reports: teachers for their assigned subjects
            // and classes, administrators for the college. The API enforces the scope.
            element: <RequireInstitution />,
            children: [
              {
                path: 'marks',
                element: <RequireAuth permissions={['marks.read']} />,
                children: [
                  { index: true, element: <MarkSheetsPage /> },
                  { path: ':paperId/:divisionId', element: <MarkEntryPage /> },
                ],
              },
              {
                path: 'exam-reports',
                element: (
                  <RequireAuth permissions={['reports.read', 'marks.read']}>
                    <ExamReportsPage />
                  </RequireAuth>
                ),
              },
            ],
          },
          {
            // Communication (Phase 7). Forms: forms.manage or forms.read (checked by the
            // page and the API); announcements: authors with announcements.manage.
            element: <RequireInstitution />,
            children: [
              {
                path: 'forms',
                element: <RequireAnyPermission permissions={['forms.manage', 'forms.read']} />,
                children: [
                  { index: true, element: <FormsPage /> },
                  {
                    path: 'new',
                    element: (
                      <RequireAuth permissions={['forms.manage']}>
                        <FormEditorPage />
                      </RequireAuth>
                    ),
                  },
                  { path: 'submissions/:assignmentId', element: <SubmissionReviewPage /> },
                  { path: ':formId', element: <FormDetailPage /> },
                  {
                    path: ':formId/edit',
                    element: (
                      <RequireAuth permissions={['forms.manage']}>
                        <FormEditorPage />
                      </RequireAuth>
                    ),
                  },
                ],
              },
              {
                path: 'announcements',
                element: <RequireAuth permissions={['announcements.manage']} />,
                children: [
                  { index: true, element: <AnnouncementsPage /> },
                  { path: 'new', element: <AnnouncementEditorPage /> },
                  { path: ':announcementId', element: <AnnouncementDetailPage /> },
                  { path: ':announcementId/edit', element: <AnnouncementEditorPage /> },
                ],
              },
              {
                path: 'notices',
                element: <RequireAuth permissions={['announcements.read']} />,
                children: [
                  { index: true, element: <NoticesPage /> },
                  { path: ':noticeId', element: <NoticeDetailPage /> },
                ],
              },
              {
                // Queries from the portal (Phase 9): administrators see the college's
                // queue, teachers only what is assigned to them (outside the admin-only
                // group on purpose). The API enforces the scope.
                path: 'queries',
                element: <RequireAuth permissions={['feedback.read', 'feedback.respond']} />,
                children: [
                  { index: true, element: <QueriesPage /> },
                  { path: ':queryId', element: <QueryDetailPage /> },
                ],
              },
            ],
          },
          {
            path: 'students',
            element: <RequireAuth permissions={['students.read']} />,
            children: [
              {
                element: <RequireInstitution />,
                children: [
                  { index: true, element: <StudentsPage /> },
                  {
                    path: 'import',
                    element: (
                      <RequireAuth roles={ADMINS} permissions={['students.manage']}>
                        <ImportPage />
                      </RequireAuth>
                    ),
                  },
                  { path: ':studentId', element: <StudentDetailPage /> },
                ],
              },
            ],
          },
          {
            // College administration (super admins pick a college first).
            element: (
              <RequireAuth roles={ADMINS}>
                <RequireInstitution />
              </RequireAuth>
            ),
            children: [
              {
                // Central reports and analytics (Phase 10, administrators only).
                path: 'analytics',
                element: <RequireAuth permissions={['reports.read']} />,
                children: [{ index: true, element: <AnalyticsPage /> }],
              },
              {
                path: 'reports',
                element: <RequireAuth permissions={['reports.read']} />,
                children: [
                  { index: true, element: <ReportsPage /> },
                  { path: ':reportKey', element: <ReportPage /> },
                ],
              },
              {
                path: 'teachers',
                element: <RequireAuth permissions={['teachers.read']} />,
                children: [
                  { index: true, element: <TeachersPage /> },
                  { path: ':teacherId', element: <TeacherDetailPage /> },
                ],
              },
              {
                // Examinations: college administrators (exams.manage is not grantable
                // to teachers). Publishing additionally needs marks.publish.
                path: 'exams',
                element: <RequireAuth permissions={['exams.manage']} />,
                children: [
                  { index: true, element: <ExamsPage /> },
                  { path: 'setup', element: <ExamSetupPage /> },
                  { path: ':examId', element: <ExamDetailPage /> },
                ],
              },
              {
                // Fee management: college administrators only (fees.manage is not
                // grantable to teachers). The API checks the same permission.
                path: 'fees',
                element: <RequireAuth permissions={['fees.manage']} />,
                children: [
                  { index: true, element: <StudentFeesPage /> },
                  { path: 'structures', element: <FeeStructuresPage /> },
                  { path: 'payments', element: <PaymentsPage /> },
                  {
                    path: 'reports',
                    element: (
                      <RequireAuth permissions={['reports.read']}>
                        <FeeReportsPage />
                      </RequireAuth>
                    ),
                  },
                  { path: ':feeId', element: <StudentFeeDetailPage /> },
                ],
              },
              {
                path: 'documents',
                element: (
                  <RequireAuth permissions={['students.read']}>
                    <DocumentsPage />
                  </RequireAuth>
                ),
              },
              {
                path: 'reminders',
                element: (
                  <RequireAuth permissions={['notifications.manage']}>
                    <RemindersPage />
                  </RequireAuth>
                ),
              },
              {
                // Notification engine (Phase 8): administrators with notifications.manage.
                path: 'notifications',
                element: <RequireAuth permissions={['notifications.manage']} />,
                children: [
                  { index: true, element: <NotificationDashboardPage /> },
                  { path: 'log', element: <DeliveryLogPage /> },
                  { path: 'log/:deliveryId', element: <DeliveryDetailPage /> },
                  { path: 'contacts', element: <ContactIssuesPage /> },
                  { path: 'settings', element: <NotificationSettingsPage /> },
                  { path: 'templates', element: <TemplatesPage /> },
                ],
              },
              {
                path: 'assignments',
                element: (
                  <RequireAuth permissions={['academics.read']}>
                    <AssignmentsPage />
                  </RequireAuth>
                ),
              },
              {
                path: 'contact-requests',
                element: (
                  <RequireAuth
                    roles={['SUPER_ADMIN', 'COLLEGE_ADMIN']}
                    permissions={['parents.manage']}
                  >
                    <ContactRequestsPage />
                  </RequireAuth>
                ),
              },
              {
                path: 'parents',
                element: <RequireAuth permissions={['parents.read']} />,
                children: [
                  { index: true, element: <ParentsPage /> },
                  { path: ':parentId', element: <ParentDetailPage /> },
                ],
              },
              {
                path: 'academics/:resource',
                element: (
                  <RequireAuth permissions={['academics.read']}>
                    <AcademicResourcePage />
                  </RequireAuth>
                ),
              },
              {
                path: 'college',
                element: (
                  <RequireAuth permissions={['institutions.read']}>
                    <InstitutionPage />
                  </RequireAuth>
                ),
              },
              {
                path: 'audit',
                element: (
                  <RequireAuth permissions={['audit.read']}>
                    <AuditLogPage />
                  </RequireAuth>
                ),
              },
            ],
          },
          {
            path: 'colleges',
            element: (
              <RequireAuth roles={['SUPER_ADMIN']}>
                <InstitutionsPage />
              </RequireAuth>
            ),
          },
          {
            path: 'administrators',
            element: (
              <RequireAuth roles={['SUPER_ADMIN']} permissions={['users.manage_admins']}>
                <AdministratorsPage />
              </RequireAuth>
            ),
          },
          {
            path: 'roles',
            element: (
              <RequireAuth roles={ADMINS} permissions={['users.read']}>
                <RolesPage />
              </RequireAuth>
            ),
          },
          {
            path: 'ai',
            element: (
              <RequireAuth roles={ADMINS} permissions={['ai.manage']}>
                <AiAdminPage />
              </RequireAuth>
            ),
          },
          {
            path: 'signups',
            element: (
              <RequireAuth permissions={['signups.approve']}>
                <SignupsPage />
              </RequireAuth>
            ),
          },
          {
            // Students who chose their own class (A-195).
            path: 'class-requests',
            element: (
              <RequireAuth roles={ADMINS} permissions={['students.manage']}>
                <ClassRequestsPage />
              </RequireAuth>
            ),
          },
          {
            path: 'users',
            element: (
              <RequireAuth permissions={['users.read']}>
                <UsersPage />
              </RequireAuth>
            ),
          },
          {
            // Account Management: email verification, identity and approval (design v3).
            path: 'accounts',
            element: (
              <RequireAuth roles={ADMINS} permissions={['users.read']}>
                <AccountsPage />
              </RequireAuth>
            ),
          },
          { path: 'account', element: <AccountPage /> },
          { path: 'system', element: <SystemStatusPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
