import {
  AccountPage,
  ForgotPasswordPage,
  LoginPage,
  RequireAuth,
  ResetPasswordPage,
  SignUpPage,
  VerifyEmailPage,
} from '@educonnect/screens';
import { useEffect } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { AppRoot } from './AppRoot';
import { brand } from './lib/api';
import { env } from './lib/env';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { lazyPage } from './components/lazyPage';
import { PortalLayout } from './PortalLayout';
import { RouteErrorPage } from './pages/RouteErrorPage';

// Pages load on first visit (Phase 15 speed check): the home page and sign-in stay in
// the first download, so the portal opens with a much smaller file.
const AttendancePage = lazyPage(() =>
  import('./pages/AttendancePage').then((m) => m.AttendancePage),
);
const StudentAttendancePage = lazyPage(() =>
  import('./pages/AttendancePage').then((m) => m.StudentAttendancePage),
);
const InboxPage = lazyPage(() => import('./pages/InboxPage').then((m) => m.InboxPage));
const ProfilePage = lazyPage(() => import('./pages/ProfilePage').then((m) => m.ProfilePage));
const NewQueryPage = lazyPage(() => import('./pages/QueriesPage').then((m) => m.NewQueryPage));
const QueriesPage = lazyPage(() => import('./pages/QueriesPage').then((m) => m.QueriesPage));
const QueryDetailPage = lazyPage(() =>
  import('./pages/QueriesPage').then((m) => m.QueryDetailPage),
);
const FeesPage = lazyPage(() => import('./pages/FeesPage').then((m) => m.FeesPage));
const StudentFeesPage = lazyPage(() => import('./pages/FeesPage').then((m) => m.StudentFeesPage));
const FormFillPage = lazyPage(() => import('./pages/FormsPage').then((m) => m.FormFillPage));
const FormsPage = lazyPage(() => import('./pages/FormsPage').then((m) => m.FormsPage));
const AiPage = lazyPage(() => import('./pages/AiPage').then((m) => m.AiPage));
const EventsPage = lazyPage(() => import('./pages/EventsPage').then((m) => m.EventsPage));
const DocumentsPage = lazyPage(() => import('./pages/NoticesPage').then((m) => m.DocumentsPage));
const NoticeDetailPage = lazyPage(() =>
  import('./pages/NoticesPage').then((m) => m.NoticeDetailPage),
);
const NoticesPage = lazyPage(() => import('./pages/NoticesPage').then((m) => m.NoticesPage));
const MessagePreferencesPage = lazyPage(() =>
  import('./pages/MessagePreferencesPage').then((m) => m.MessagePreferencesPage),
);
const ExamResultPage = lazyPage(() => import('./pages/ResultsPage').then((m) => m.ExamResultPage));
const ResultsPage = lazyPage(() => import('./pages/ResultsPage').then((m) => m.ResultsPage));
const StudentResultsPage = lazyPage(() =>
  import('./pages/ResultsPage').then((m) => m.StudentResultsPage),
);
const ServiceStatusPage = lazyPage(() =>
  import('./pages/ServiceStatusPage').then((m) => m.ServiceStatusPage),
);
const StudentPage = lazyPage(() => import('./pages/StudentPage').then((m) => m.StudentPage));

const AUDIENCE = 'For parents and students.';
const ROLE_CHOICE = { externalLogins: { teacher: `${env.staffAppUrl}/login?role=teacher` } };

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
            signUpRoles={['student', 'parent']}
            roleChoice={ROLE_CHOICE}
          />
        ),
      },
      { path: '/forgot-password', element: <ForgotPasswordPage brand={brand} /> },
      { path: '/reset-password', element: <ResetPasswordPage brand={brand} /> },
      {
        path: '/signup',
        element: <SignUpPage brand={brand} roles={['parent', 'student']} />,
      },
      // The link from a verification email; works signed in or not.
      { path: '/verify-email', element: <VerifyEmailPage brand={brand} /> },
      // Dashboard addresses from the spec; the portal home is the dashboard for both.
      { path: '/student/dashboard', element: <Navigate to="/" replace /> },
      { path: '/parent/dashboard', element: <Navigate to="/" replace /> },
      { path: '/teacher/dashboard', element: <ExternalRedirect to={env.staffAppUrl} /> },
      {
        path: '/',
        element: (
          <RequireAuth roles={['STUDENT', 'PARENT']}>
            <PortalLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, element: <HomePage /> },
          { path: 'students/:studentId', element: <StudentPage /> },
          { path: 'attendance', element: <AttendancePage /> },
          { path: 'attendance/:studentId', element: <StudentAttendancePage /> },
          { path: 'inbox', element: <InboxPage /> },
          { path: 'queries', element: <QueriesPage /> },
          { path: 'queries/new', element: <NewQueryPage /> },
          { path: 'queries/:queryId', element: <QueryDetailPage /> },
          { path: 'profile', element: <ProfilePage /> },
          { path: 'results', element: <ResultsPage /> },
          { path: 'results/:studentId', element: <StudentResultsPage /> },
          { path: 'results/:studentId/:examId', element: <ExamResultPage /> },
          { path: 'fees', element: <FeesPage /> },
          { path: 'fees/:studentId', element: <StudentFeesPage /> },
          { path: 'forms', element: <FormsPage /> },
          { path: 'forms/:assignmentId', element: <FormFillPage /> },
          { path: 'notices', element: <NoticesPage /> },
          { path: 'notices/:noticeId', element: <NoticeDetailPage /> },
          { path: 'events', element: <EventsPage /> },
          { path: 'events/:noticeId', element: <NoticeDetailPage /> },
          { path: 'documents', element: <DocumentsPage /> },
          {
            path: 'ai',
            element: (
              <RequireAuth roles={['STUDENT']}>
                <AiPage />
              </RequireAuth>
            ),
          },
          { path: 'messages', element: <MessagePreferencesPage /> },
          { path: 'account', element: <AccountPage /> },
          { path: 'status', element: <ServiceStatusPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

/** Teachers use the staff app. */
function ExternalRedirect({ to }: { to: string }) {
  useEffect(() => window.location.replace(to), [to]);
  return null;
}

export const router = createBrowserRouter(routes);
