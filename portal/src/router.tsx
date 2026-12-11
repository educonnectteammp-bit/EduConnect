import {
  AccountPage,
  ForgotPasswordPage,
  LoginPage,
  RequireAuth,
  ResetPasswordPage,
} from '@educonnect/screens';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { AppRoot } from './AppRoot';
import { AttendancePage, StudentAttendancePage } from './pages/AttendancePage';
import { InboxPage } from './pages/InboxPage';
import { ProfilePage } from './pages/ProfilePage';
import { NewQueryPage, QueriesPage, QueryDetailPage } from './pages/QueriesPage';
import { brand } from './lib/api';
import { FeesPage, StudentFeesPage } from './pages/FeesPage';
import { FormFillPage, FormsPage } from './pages/FormsPage';
import { DocumentsPage, NoticeDetailPage, NoticesPage } from './pages/NoticesPage';
import { HomePage } from './pages/HomePage';
import { MessagePreferencesPage } from './pages/MessagePreferencesPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PortalLayout } from './PortalLayout';
import { ExamResultPage, ResultsPage, StudentResultsPage } from './pages/ResultsPage';
import { RouteErrorPage } from './pages/RouteErrorPage';
import { ServiceStatusPage } from './pages/ServiceStatusPage';
import { StudentPage } from './pages/StudentPage';

const AUDIENCE = 'For parents and students. Use the email your college registered.';

export const routes: RouteObject[] = [
  {
    element: <AppRoot />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <LoginPage brand={brand} audience={AUDIENCE} /> },
      { path: '/forgot-password', element: <ForgotPasswordPage brand={brand} /> },
      { path: '/reset-password', element: <ResetPasswordPage brand={brand} /> },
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
          { path: 'documents', element: <DocumentsPage /> },
          { path: 'messages', element: <MessagePreferencesPage /> },
          { path: 'account', element: <AccountPage /> },
          { path: 'status', element: <ServiceStatusPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
