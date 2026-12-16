import type { ClassRequest } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

/** Students choose their class; an admin checks and accepts (A-195). */

const request: ClassRequest = {
  id: 'cr-1',
  status: 'pending',
  roll_no: 7,
  created_at: '2026-12-14T10:00:00Z',
  reviewed_at: null,
  review_note: null,
  semester_id: 'sem3',
  division_id: 'd3b',
  semester: 'Semester 3',
  division: 'B',
  student_id: 'stu-1',
  full_name: 'Rohan Patil',
  enrollment_no: '12',
  course_id: 'course-1',
  course: 'Diploma in Computer Engineering',
  reviewed_by_name: null,
};

const OPTIONS = {
  departments: [],
  courses: [],
  academic_years: [],
  semesters: [
    {
      id: 'sem3',
      number: 3,
      name: 'Semester 3',
      is_current: true,
      course_id: 'course-1',
      academic_year_id: 'y',
      academic_year: '2026-27',
      course_code: 'CO',
    },
  ],
  divisions: [
    {
      id: 'd3a',
      name: 'A',
      code: 'CO3A',
      semester_id: 'sem3',
      course_id: 'course-1',
      semester_number: 3,
      academic_year: '2026-27',
    },
    {
      id: 'd3b',
      name: 'B',
      code: 'CO3B',
      semester_id: 'sem3',
      course_id: 'course-1',
      semester_number: 3,
      academic_year: '2026-27',
    },
  ],
  subjects: [],
};

function admin(extra: Record<string, Parameters<typeof mockApi>[0][string]>) {
  startSignedIn();
  return mockApi({
    ...healthy,
    '/api/v1/me': () => ok(users.collegeAdmin),
    '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 25, total: 0, unread: 0 }),
    '/api/v1/admin/academics/options': () => ok(OPTIONS),
    ...extra,
  });
}

describe('class requests', () => {
  it('accepts a class after changing the division and roll number', async () => {
    let accepted: unknown;
    admin({
      '/api/v1/admin/class-requests': () => ok([request]),
      'POST /api/v1/admin/class-requests/cr-1/approve': ({ body }) => {
        accepted = body;
        return ok({ id: 'cr-1', status: 'approved', enrollment_id: 'e-1' });
      },
    });
    renderRoute('/class-requests');
    const row = (await screen.findByRole('heading', { name: 'Rohan Patil' })).closest('li')!;
    expect(within(row).getByText('Semester 3, division B, roll number 7')).toBeVisible();
    await userEvent.click(within(row).getByRole('button', { name: 'Check and accept' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(await within(dialog).findByLabelText('Division'), 'd3a');
    const roll = within(dialog).getByLabelText('Roll number');
    await userEvent.clear(roll);
    await userEvent.type(roll, '12');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept' }));
    await waitFor(() =>
      expect(accepted).toEqual({ semester_id: 'sem3', division_id: 'd3a', roll_no: 12 }),
    );
  });

  it('refuses a class with a reason', async () => {
    let refused: unknown;
    admin({
      '/api/v1/admin/class-requests': () => ok([request]),
      'POST /api/v1/admin/class-requests/cr-1/reject': ({ body }) => {
        refused = body;
        return ok({ id: 'cr-1', status: 'rejected' });
      },
    });
    renderRoute('/class-requests');
    const row = (await screen.findByRole('heading', { name: 'Rohan Patil' })).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: "Don't accept" }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Reason (the student sees it)'),
      'You are in Semester 5.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: "Don't accept" }));
    await waitFor(() => expect(refused).toEqual({ reason: 'You are in Semester 5.' }));
  });

  it('says so when nothing is waiting', async () => {
    admin({ '/api/v1/admin/class-requests': () => ok([]) });
    renderRoute('/class-requests');
    expect(await screen.findByText('No class requests waiting')).toBeInTheDocument();
  });
});
