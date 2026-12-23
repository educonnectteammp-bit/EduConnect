import type { CurrentUser, StudentDetail } from '@educonnect/api-client';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { session } from './lib/api';
import {
  apiAnswers,
  fail,
  healthy,
  mockApi,
  ok,
  renderRoute,
  requestsMade,
  startSignedIn,
  tokens,
  users,
} from './test/render';
import { dashboard, emptyInbox, neha, rohan } from './test/fixtures';

const me = (user: CurrentUser) => () => ok(user);

const record: StudentDetail = {
  id: 'student-1',
  enrollment_no: '2501001',
  full_name: 'Neha Patil',
  date_of_birth: '2009-05-14',
  gender: 'female',
  email: 'neha@educonnect.test',
  phone: null,
  address: null,
  status: 'active',
  admission_year: 2025,
  institution_id: 'inst-a',
  course: { id: 'course-1', name: 'Diploma in Computer Engineering', code: 'CO-DIP' },
  has_portal_access: true,
  enrollments: [
    {
      id: 'enr-1',
      roll_no: 1,
      status: 'active',
      enrolled_on: '2026-06-15',
      division_id: 'div-1',
      division_name: 'A',
      semester_number: 3,
      semester_name: 'Semester 3',
      academic_year: '2026-27',
    },
  ],
  guardians: [
    {
      id: 'par-1',
      full_name: 'Sunil Patil',
      phone: '+919800000001',
      email: 'sunil@educonnect.test',
      relationship: 'father',
      is_primary: true,
      receives_notifications: true,
    },
  ],
};

describe('portal sign-in', () => {
  it('asks visitors to sign in and signs in to the portal app', async () => {
    mockApi({
      ...healthy,
      'POST /api/v1/auth/login': ({ body }) => {
        expect(body).toEqual({ login: '9876543210', password: 'Correct-pass1', app: 'portal' });
        return ok({ ...tokens, user: users.parent });
      },
      '/api/v1/portal/dashboard': () => ok(dashboard([neha])),
      '/api/v1/me/notifications': emptyInbox,
    });
    renderRoute('/');

    // The portal opens on a card per role; the Teacher card goes to the staff site.
    expect(
      await screen.findByRole('heading', { name: 'Welcome to EduConnect' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /I'm a Teacher/ })).toHaveAttribute(
      'href',
      'http://localhost:5173/login?role=teacher',
    );
    expect(screen.getByRole('link', { name: /I'm a Student/ })).toHaveAttribute(
      'href',
      '/login?role=student',
    );
    await userEvent.click(screen.getByRole('link', { name: /I'm a Parent/ }));

    expect(await screen.findByRole('heading', { name: 'Parent Login' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create Account' })).toHaveAttribute(
      'href',
      '/signup?role=parent',
    );
    expect(screen.getByRole('link', { name: '← Back to role selection' })).toHaveAttribute(
      'href',
      '/login',
    );
    // Show / Hide the password.
    const password = screen.getByLabelText('Password');
    await userEvent.type(password, 'Correct-pass1');
    expect(password).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(password).toHaveAttribute('type', 'text');
    await userEvent.type(screen.getByLabelText('Email or mobile number'), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(
      await screen.findByRole('heading', { name: /^Good (morning|afternoon|evening), Sunil!$/ }),
    ).toBeInTheDocument();
    expect(session.get()).not.toBeNull();
  });

  it('shows the API message when a staff account tries the portal', async () => {
    mockApi({
      'POST /api/v1/auth/login': () =>
        fail(403, 'wrong_app', 'Staff accounts sign in through the EduConnect staff app.'),
    });
    renderRoute('/login?role=student');
    await userEvent.type(
      await screen.findByLabelText('Email or mobile number'),
      'teacher@college.edu',
    );
    await userEvent.type(screen.getByLabelText('Password'), 'Correct-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Staff accounts sign in through the EduConnect staff app.',
    );
  });
});

describe('parents', () => {
  it('see every linked child, switch between them and open a record', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/dashboard': ({ url }) =>
        ok(dashboard([neha, rohan], url.searchParams.get('student_id') === 'stu-3' ? rohan : neha)),
      '/api/v1/students/stu-1': () => ok({ ...record, id: 'stu-1' }),
    });
    renderRoute('/');

    const switcher = await screen.findByRole('radiogroup', { name: 'Showing information for' });
    const choices = within(switcher).getAllByRole('radio');
    expect(choices).toHaveLength(2);
    expect(choices[0]).toHaveAccessibleName('Neha Patil');
    expect(choices[1]).toHaveAccessibleName('Rohan Patil');
    // The class is a description, so two children in one class still differ by name.
    expect(choices[0]).toHaveAccessibleDescription(/Semester 3 · Division A/);
    expect(choices[0]).toHaveAttribute('aria-checked', 'true');
    expect(await screen.findByRole('heading', { name: 'Neha Patil' })).toBeInTheDocument();

    await userEvent.click(choices[1]!);
    expect(await screen.findByRole('heading', { name: 'Rohan Patil' })).toBeInTheDocument();
    expect(requestsMade(fetch)).toContain('GET /api/v1/portal/dashboard?student_id=stu-3');

    await userEvent.click(within(switcher).getByRole('radio', { name: 'Neha Patil' }));
    const link = await screen.findByRole('link', { name: 'View record: Neha Patil' });
    expect(link).toHaveAttribute('href', '/students/stu-1');
    await userEvent.click(link);
    expect(
      await screen.findByRole('heading', { name: 'Parents and guardians' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/\+919800000001/)).toBeInTheDocument();
  });

  it('move between children with the arrow keys', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/dashboard': ({ url }) =>
        ok(dashboard([neha, rohan], url.searchParams.get('student_id') === 'stu-3' ? rohan : neha)),
    });
    renderRoute('/');
    const first = await screen.findByRole('radio', { name: 'Neha Patil' });
    const second = screen.getByRole('radio', { name: 'Rohan Patil' });
    // One Tab stop for the whole group.
    expect(first).toHaveAttribute('tabindex', '0');
    expect(second).toHaveAttribute('tabindex', '-1');
    first.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(await screen.findByRole('heading', { name: 'Rohan Patil' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Rohan Patil' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('radio', { name: 'Rohan Patil' })).toHaveFocus();
  });

  it('switch child from the fees page, without leaving fees', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/students': () => ok([neha, rohan]),
      '/api/v1/fees/students/stu-1': () => fail(404, 'not_found', 'Student not found.'),
      '/api/v1/fees/students/stu-3': () => fail(404, 'not_found', 'Student not found.'),
    });
    renderRoute('/fees/stu-1');
    await userEvent.click(await screen.findByRole('radio', { name: 'Rohan Patil' }));
    await waitFor(() => expect(requestsMade(fetch)).toContain('GET /api/v1/fees/students/stu-3'));
    expect(screen.getByRole('radio', { name: 'Rohan Patil' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('see shortage, overdue fee and deadline indicators', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/dashboard': () => ok(dashboard([neha])),
    });
    renderRoute('/');
    const attention = await screen.findByRole('region', { name: 'Needs attention' });
    expect(within(attention).getByText('Attendance shortage')).toBeInTheDocument();
    expect(within(attention).getByText(/Subjects: DSU/)).toBeInTheDocument();
    expect(within(attention).getByText('Fees overdue')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Overall attendance' })).toHaveAttribute(
      'aria-valuenow',
      '75',
    );
    expect(
      screen.getByRole('meter', { name: 'Data Structures Using C attendance' }),
    ).toHaveAttribute('aria-valuetext', expect.stringContaining('Below the required attendance'));
    expect(screen.getByRole('heading', { name: 'Upcoming deadlines' })).toBeInTheDocument();
    // No switcher for a single child.
    expect(screen.queryByRole('radiogroup', { name: 'Showing information for' })).toBeNull();
  });

  it('get a not-found page for a student who is not theirs', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/students/stu-9': () => fail(404, 'not_found', 'Student not found.'),
    });
    renderRoute('/students/stu-9');
    expect(await screen.findByRole('heading', { name: 'Student not found' })).toBeInTheDocument();
  });

  it('are told when a student in the address is not theirs', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/dashboard': ({ url }) =>
        url.searchParams.get('student_id')
          ? fail(404, 'not_found', 'Student not found.')
          : ok(dashboard([neha])),
    });
    renderRoute('/?student=stu-9');
    expect(
      await screen.findByText('This student is not linked to your account'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show my dashboard' }));
    expect(await screen.findByRole('heading', { name: 'Neha Patil' })).toBeInTheDocument();
  });

  it('are told when no student is linked yet', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/dashboard': () => ok(dashboard([], null)),
    });
    renderRoute('/');
    expect(await screen.findByText('No students linked to your account')).toBeInTheDocument();
  });
});

describe('students', () => {
  it('see their own dashboard without a student switcher', async () => {
    startSignedIn();
    const self = { ...neha, id: 'student-1', relationship: null, is_primary: null };
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/dashboard': () => ok(dashboard([self], self, 'STUDENT')),
    });
    renderRoute('/');

    const link = await screen.findByRole('link', { name: 'View my record: Neha Patil' });
    expect(link).toHaveAttribute('href', '/students/student-1');
    expect(screen.getByText('Division A · Semester 3 · Roll 1')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(requestsMade(fetch)).not.toContain('GET /api/v1/parent/children');
  });
});

describe('access and status', () => {
  it('does not show the portal to staff accounts', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.teacher) });
    renderRoute('/');
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
  });

  it('only links to screens that exist', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/dashboard': () => ok(dashboard([], null, 'STUDENT')),
    });
    renderRoute('/');
    // The sidebar (desktop) lists everything; the tab bar (phones) has the main five
    // and the rest under More.
    const [sidebar, tabs] = await screen.findAllByRole('navigation', { name: 'Main' });
    const links = (nav: HTMLElement) =>
      within(nav)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'));
    const main = ['/', '/attendance', '/results', '/fees', '/inbox'];
    const all = [
      ...main,
      '/notices',
      '/events',
      '/forms',
      '/documents',
      '/queries',
      '/profile',
      '/ai',
      '/account',
      '/messages',
      '/status',
    ];
    expect(links(sidebar!)).toEqual(all);
    expect(links(tabs!)).toEqual(main);
    await userEvent.click(within(tabs!).getByRole('button', { name: /More/ }));
    expect(links(tabs!)).toEqual(all);
  });

  it('lists live checks on the status page', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.parent) });
    renderRoute('/status');
    const list = await screen.findByRole('list', { name: 'Service status' });
    expect(await within(list).findAllByText('Operational')).toHaveLength(3);
  });

  it('points to the status page when a dependency is down', async () => {
    startSignedIn();
    mockApi({
      '/api/v1/health': apiAnswers.healthy,
      '/api/v1/health/ready': apiAnswers.notConfigured,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/dashboard': () => ok(dashboard([], null)),
    });
    renderRoute('/');
    const link = await screen.findByRole('link', { name: /Some services are unavailable/ });
    expect(link).toHaveAttribute('href', '/status');
  });

  it('renders a 404 page for unknown URLs', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.parent) });
    renderRoute('/nope');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
