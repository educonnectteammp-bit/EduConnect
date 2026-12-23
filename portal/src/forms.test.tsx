import type {
  CurrentUser,
  FeedItem,
  NoticeDetail,
  PortalFormDetail,
  PortalFormItem,
} from '@educonnect/api-client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  fail,
  healthy,
  mockApi,
  ok,
  renderRoute,
  requestsMade,
  startSignedIn,
  users,
} from './test/render';

const me = (user: CurrentUser) => () => ok(user);
const asParent = { ...healthy, '/api/v1/me': me(users.parent) };

function item(overrides: Partial<PortalFormItem> = {}): PortalFormItem {
  return {
    id: 'asg-1',
    form_id: 'form-1',
    student_id: 'stu-1',
    student_name: 'Neha Patil',
    title: 'Scholarship documents',
    form_type: 'document_upload',
    opens_at: null,
    due_at: '2026-12-20T18:30:00+00:00',
    form_status: 'published',
    status: 'pending',
    is_late: false,
    submission_count: 0,
    submitted_at: null,
    reviewed_at: null,
    review_notes: null,
    reopened_until: null,
    can_submit: true,
    would_be_late: false,
    closed_reason: null,
    is_overdue: false,
    ...overrides,
  };
}

function detail(overrides: Partial<PortalFormDetail> = {}): PortalFormDetail {
  return {
    ...item(),
    description: 'Upload the income certificate for the state scholarship.',
    fields: [
      { key: 'family_income', label: 'Annual family income', type: 'number', required: true },
      {
        key: 'declaration',
        label: 'I declare the details are true',
        type: 'checkbox',
        required: true,
      },
    ],
    required_documents: [
      { key: 'income_certificate', label: 'Income certificate', required: true },
    ],
    allow_resubmission: true,
    response: {},
    upload_max_mb: 5,
    accepted_types: ['application/pdf', 'image/jpeg', 'image/png'],
    versions: [],
    documents: [],
    events: [],
    ...overrides,
  };
}

describe('portal forms', () => {
  it('lists assigned forms with the to-do summary', async () => {
    startSignedIn();
    mockApi({
      ...asParent,
      '/api/v1/portal/forms': () =>
        ok({
          students: [
            { id: 'stu-1', full_name: 'Neha Patil' },
            { id: 'stu-3', full_name: 'Rohan Patil' },
          ],
          summary: { to_do: 1, overdue: 1, waiting_review: 0, approved: 0 },
          forms: [item({ is_overdue: true, due_at: '2026-12-01T18:30:00+00:00' })],
        }),
    });
    renderRoute('/forms');

    const link = await screen.findByRole('link', { name: /Scholarship documents/ });
    expect(link).toHaveAttribute('href', '/forms/asg-1');
    expect(link).toHaveTextContent('Overdue');
    expect(link).toHaveTextContent('Neha Patil'); // two children: whose form it is
  });

  it('sends the answers and the file in one multipart submission', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asParent,
      '/api/v1/portal/forms/asg-1': () => ok(detail()),
      'POST /api/v1/portal/forms/asg-1/submit': () =>
        ok({
          id: 'asg-1',
          submission_id: 'sub-1',
          version: 1,
          is_late: false,
          status: 'submitted',
          uploaded: ['income_certificate'],
        }),
      '/api/v1/portal/forms': () => ok({ students: [], summary: {}, forms: [] }),
    });
    renderRoute('/forms/asg-1');

    await userEvent.type(await screen.findByLabelText(/Annual family income/), '180000');
    await userEvent.click(screen.getByLabelText(/I declare the details are true/));
    const file = new File(['%PDF-1.4 test'], 'income.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText(/Income certificate/), file);
    await userEvent.click(screen.getByRole('button', { name: 'Send form' }));

    expect(await screen.findByText('Form sent')).toBeInTheDocument();
    const call = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    const body = call?.[1]?.body as FormData;
    expect(JSON.parse(body.get('response') as string)).toEqual({
      family_income: '180000',
      declaration: true,
    });
    expect((body.get('doc_income_certificate') as File).name).toBe('income.pdf');
  });

  it('refuses a file over the college limit before uploading', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asParent,
      '/api/v1/portal/forms/asg-1': () => ok(detail({ fields: [] })),
    });
    renderRoute('/forms/asg-1');

    const big = new File([new Uint8Array(6 * 1024 * 1024)], 'scan.png', { type: 'image/png' });
    await userEvent.upload(await screen.findByLabelText(/Income certificate/), big);

    expect(await screen.findByText('The file is larger than 5 MB.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send form' }));
    expect(requestsMade(fetch).some((r) => r.startsWith('POST'))).toBe(false);
  });

  it('shows the correction asked for and the server errors per answer', async () => {
    startSignedIn();
    mockApi({
      ...asParent,
      '/api/v1/portal/forms/asg-1': () =>
        ok(
          detail({
            status: 'resubmission_requested',
            review_notes: 'The certificate is not signed.',
            would_be_late: true,
            response: { family_income: 180000, declaration: true },
          }),
        ),
      'POST /api/v1/portal/forms/asg-1/submit': () =>
        fail(422, 'validation_error', 'Check the highlighted fields.', {
          'response.family_income': ['Must be 0 or more.'],
        }),
    });
    renderRoute('/forms/asg-1');

    expect(await screen.findByText('The certificate is not signed.')).toBeInTheDocument();
    expect(screen.getByText('The closing date has passed')).toBeInTheDocument();
    expect(screen.getByLabelText(/Annual family income/)).toHaveValue(180000);
    await userEvent.click(screen.getByRole('button', { name: 'Send again' }));
    expect(await screen.findByText('Must be 0 or more.')).toBeInTheDocument();
  });

  it('shows a closed form read-only with the reason', async () => {
    startSignedIn();
    mockApi({
      ...asParent,
      '/api/v1/portal/forms/asg-1': () =>
        ok(
          detail({
            can_submit: false,
            form_status: 'closed',
            closed_reason: 'The college has closed this form. Contact the office.',
          }),
        ),
    });
    renderRoute('/forms/asg-1');

    expect(
      await screen.findByText('The college has closed this form. Contact the office.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send form' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Annual family income/)).toBeDisabled();
  });
});

const feedItem: FeedItem = {
  id: 'ann-1',
  title: 'Unit test 1 timetable',
  excerpt: 'The first unit test starts on Monday.',
  kind: 'exam_schedule',
  kind_label: 'Examination schedule',
  category: 'exam',
  priority: 'important',
  published_at: '2026-12-05T04:30:00+00:00',
  expires_at: null,
  event_starts_at: null,
  event_ends_at: null,
  event_venue: null,
  edited_at: null,
  examination_name: 'Unit test 1',
  created_by_name: 'Office',
  is_read: false,
  attachment_count: 1,
};

const notice: NoticeDetail = {
  id: 'ann-1',
  title: 'Unit test 1 timetable',
  body: 'The first unit test starts on Monday.\n\nBring your identity card.',
  kind: 'exam_schedule',
  kind_label: 'Examination schedule',
  category: 'exam',
  priority: 'important',
  published_at: '2026-12-05T04:30:00+00:00',
  expires_at: null,
  event_starts_at: null,
  event_ends_at: null,
  event_venue: null,
  examination_id: 'ex-1',
  examination_name: 'Unit test 1',
  created_by_name: 'Office',
  published_by_name: 'Office',
  edited_at: null,
  attachments: [
    {
      id: 'att-1',
      original_name: 'timetable.pdf',
      mime_type: 'application/pdf',
      size_bytes: 2048,
      created_at: '2026-12-05T04:30:00+00:00',
    },
  ],
  timetable: {
    id: 'ex-1',
    name: 'Unit test 1',
    status: 'scheduled',
    starts_on: '2026-12-14',
    ends_on: '2026-12-16',
    semester_name: 'Semester 3',
    course_code: 'CO',
    papers: [
      {
        subject_code: 'DSU',
        subject_name: 'Data Structures',
        exam_date: '2026-12-14',
        start_time: '10:00:00',
        end_time: '11:00:00',
        venue: 'Hall 2',
        max_marks: 30,
      },
    ],
  },
  can_manage: false,
};

describe('portal form drafts and statuses (Phase 7)', () => {
  it('shows the spec status words in the list', async () => {
    startSignedIn();
    mockApi({
      ...asParent,
      '/api/v1/portal/forms': () =>
        ok({
          students: [{ id: 'stu-1', full_name: 'Neha Patil' }],
          summary: { to_do: 1, overdue: 0, waiting_review: 1, approved: 0 },
          forms: [
            item({ id: 'a1', title: 'Hostel form', display_status: 'draft' }),
            item({
              id: 'a2',
              title: 'Bus pass',
              status: 'submitted',
              display_status: 'under_review',
            }),
            item({ id: 'a3', title: 'Library card', status: 'resubmission_requested' }),
          ],
        }),
    });
    renderRoute('/forms');
    expect(await screen.findByRole('link', { name: /Hostel form/ })).toHaveTextContent('Draft');
    expect(screen.getByRole('link', { name: /Bus pass/ })).toHaveTextContent('Under review');
    expect(screen.getByRole('link', { name: /Library card/ })).toHaveTextContent(
      'Changes requested',
    );
  });

  it('opens with the saved draft, answers a radio question and saves a draft', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asParent,
      '/api/v1/portal/forms/asg-1': () =>
        ok(
          detail({
            display_status: 'draft',
            draft_saved_at: '2026-12-14T05:00:00Z',
            draft: { family_income: 90000 },
            fields: [
              {
                key: 'family_income',
                label: 'Annual family income',
                type: 'number',
                required: true,
              },
              {
                key: 'hostel',
                label: 'Hostel needed',
                type: 'radio',
                required: true,
                options: ['Yes', 'No'],
              },
            ],
          }),
        ),
      'PUT /api/v1/portal/forms/asg-1/draft': ({ body }) =>
        ok({
          id: 'asg-1',
          draft: (body as { response: object }).response,
          draft_saved_at: '2026-12-15T05:00:00Z',
        }),
      '/api/v1/portal/forms': () => ok({ students: [], summary: {}, forms: [] }),
    });
    renderRoute('/forms/asg-1');
    expect(await screen.findByLabelText(/Annual family income/)).toHaveValue(90000);
    expect(screen.getByText(/^Draft saved/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'No' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(requestsMade(fetch)).toContain('PUT /api/v1/portal/forms/asg-1/draft'),
    );
    const call = fetch.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(call?.[1]?.body as string)).toEqual({
      response: { family_income: 90000, hostel: 'No' },
    });
    expect(await screen.findByRole('button', { name: 'Discard draft' })).toBeInTheDocument();
  });

  it('explains that a form under review cannot be changed', async () => {
    startSignedIn();
    mockApi({
      ...asParent,
      '/api/v1/portal/forms/asg-1': () =>
        ok(
          detail({
            status: 'submitted',
            display_status: 'under_review',
            can_submit: false,
            closed_reason:
              'The college is reviewing this form. You can change it if they ask for changes.',
          }),
        ),
    });
    renderRoute('/forms/asg-1');
    expect(await screen.findByText(/The college is reviewing this form/)).toBeInTheDocument();
    expect(screen.getAllByText('Under review').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
  });
});

describe('portal notices', () => {
  it('lists unread notices and opens one, which records the read', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asParent,
      '/api/v1/announcements/feed': () =>
        ok([feedItem], { page: 1, page_size: 20, total: 1, unread: 1 }),
      '/api/v1/announcements/events': () => ok([]),
      '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 10, total: 0, unread: 0 }),
      '/api/v1/announcements/feed/ann-1': () => ok(notice),
    });
    renderRoute('/notices');

    expect(await screen.findByRole('button', { name: 'Unread (1)' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('link', { name: /Unit test 1 timetable/ }));

    expect(await screen.findByText('Bring your identity card.')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Examination timetable' })).toHaveTextContent(
      'Hall 2',
    );
    expect(screen.getByRole('button', { name: 'Download timetable.pdf' })).toBeInTheDocument();
    await waitFor(() =>
      expect(requestsMade(fetch)).toContain('GET /api/v1/announcements/feed/ann-1'),
    );
  });

  it('explains when a notice has expired', async () => {
    startSignedIn();
    mockApi({
      ...asParent,
      '/api/v1/announcements/feed/ann-9': () => fail(404, 'not_found', 'Announcement not found.'),
    });
    renderRoute('/notices/ann-9');
    expect(await screen.findByText('It may have expired or been withdrawn.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});
