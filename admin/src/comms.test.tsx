import type {
  AnnouncementDetail,
  CurrentUser,
  FormAssignmentDetail,
  FormDetail,
  FormOptions,
  StudentDocument,
} from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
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
const asAdmin = { ...healthy, '/api/v1/me': me(users.collegeAdmin) };

const OPTIONS: FormOptions = {
  target_types: ['institution', 'department', 'course', 'semester', 'division', 'student'],
  departments: [],
  courses: [],
  semesters: [],
  divisions: [
    {
      id: 'div-1',
      code: 'CO3-A',
      name: 'Division A',
      semester_number: 3,
      course_code: 'CO',
      is_current: true,
    },
  ],
  students: [],
  field_types: ['text', 'textarea', 'number', 'date', 'select', 'checkbox', 'email', 'phone'],
  form_types: ['document_upload', 'information', 'consent', 'survey'],
};

function form(overrides: Partial<FormDetail> = {}): FormDetail {
  return {
    id: 'form-1',
    title: 'Scholarship documents',
    description: null,
    form_type: 'document_upload',
    opens_at: null,
    due_at: '2026-12-20T18:30:00+00:00',
    status: 'draft',
    allow_resubmission: true,
    published_at: null,
    closed_at: null,
    archived_at: null,
    created_by: 'p-admin',
    created_by_name: 'College Admin',
    created_by_role: 'COLLEGE_ADMIN',
    created_at: '2026-12-01T00:00:00+00:00',
    updated_at: '2026-12-01T00:00:00+00:00',
    can_manage: true,
    is_open: false,
    is_overdue: false,
    fields: [
      { key: 'family_income', label: 'Annual family income', type: 'number', required: true },
    ],
    required_documents: [
      { key: 'income_certificate', label: 'Income certificate', required: true },
    ],
    targets: [{ target_type: 'division', target_id: 'div-1', label: 'CO3-A' }],
    counts: {
      total: 0,
      pending: 0,
      submitted: 0,
      approved: 0,
      rejected: 0,
      resubmission_requested: 0,
      late: 0,
    },
    can_reopen_students: true,
    definition_locked: false,
    notifications: [],
    ...overrides,
  };
}

function assignment(overrides: Partial<FormAssignmentDetail> = {}): FormAssignmentDetail {
  return {
    id: 'asg-1',
    form_id: 'form-1',
    student_id: 'stu-1',
    status: 'submitted',
    is_late: true,
    submission_count: 1,
    submitted_at: '2026-12-21T05:00:00+00:00',
    reviewed_at: null,
    review_notes: null,
    reopened_until: null,
    reopen_reason: null,
    reopened_at: null,
    assigned_at: '2026-12-02T05:00:00+00:00',
    student: {
      id: 'stu-1',
      full_name: 'Asha Patil',
      enrollment_no: 'EN001',
      division_code: 'CO3-A',
      roll_no: 1,
    },
    form: form({ status: 'published' }),
    can_review: true,
    can_reopen: true,
    versions: [
      {
        id: 'sub-1',
        version: 1,
        response: { family_income: 180000 },
        submitted_at: '2026-12-21T05:00:00+00:00',
        is_late: true,
        status: 'submitted',
        submitted_by_role: 'PARENT',
        submitted_by_name: 'Sunil Patil',
        reviewed_at: null,
        review_remarks: null,
        reviewed_by_name: null,
      },
    ],
    documents: [
      {
        id: 'doc-1',
        document_key: 'income_certificate',
        title: 'Income certificate',
        original_name: 'income.pdf',
        mime_type: 'application/pdf',
        size_bytes: 2048,
        version: 1,
        verification_status: 'pending',
        verification_remarks: null,
        verified_at: null,
        verified_by_name: null,
        created_at: '2026-12-21T05:00:00+00:00',
        uploaded_by_name: 'Sunil Patil',
        uploaded_by_role: 'PARENT',
        submission_id: 'sub-1',
      },
    ],
    events: [
      {
        action: 'submitted',
        remarks: null,
        created_at: '2026-12-21T05:00:00+00:00',
        actor_role: 'PARENT',
        actor_name: 'Sunil Patil',
        submission_id: 'sub-1',
      },
    ],
    ...overrides,
  };
}

describe('forms (staff)', () => {
  it('creates a draft with a question, a document and a division', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...asAdmin,
      '/api/v1/forms/options': () => ok(OPTIONS),
      'POST /api/v1/forms': ({ body }) => {
        sent = body;
        return ok(form(), undefined);
      },
      '/api/v1/forms/form-1': () => ok(form()),
    });
    renderRoute('/forms/new');

    await userEvent.type(await screen.findByLabelText(/^Title/), 'Scholarship documents');
    await userEvent.click(screen.getByRole('button', { name: 'Add question' }));
    await userEvent.type(screen.getByLabelText('Question'), 'Annual family income');
    await userEvent.selectOptions(screen.getByLabelText('Answer type'), 'number');
    await userEvent.click(screen.getByRole('button', { name: 'Add document' }));
    await userEvent.type(screen.getByLabelText('Document'), 'Income certificate');
    await userEvent.selectOptions(screen.getByLabelText('Group type'), 'division');
    await userEvent.selectOptions(screen.getByLabelText('Division'), 'div-1');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create draft' }));

    expect(
      await screen.findByRole('heading', { name: /Scholarship documents/ }),
    ).toBeInTheDocument();
    expect(sent).toMatchObject({
      title: 'Scholarship documents',
      fields: [{ label: 'Annual family income', type: 'number', required: true }],
      required_documents: [{ label: 'Income certificate', required: true }],
      targets: [{ target_type: 'division', target_id: 'div-1' }],
    });
  });

  it('shows the server errors of the definition on the right fields', async () => {
    startSignedIn();
    mockApi({
      ...asAdmin,
      '/api/v1/forms/options': () => ok(OPTIONS),
      'POST /api/v1/forms': () =>
        fail(422, 'validation_error', 'Check the highlighted fields.', {
          fields: ['Add at least one question or one document.'],
          due_at: ['The closing date must be after the opening date.'],
        }),
    });
    renderRoute('/forms/new');
    await userEvent.type(await screen.findByLabelText(/^Title/), 'Empty');
    await userEvent.click(screen.getByRole('button', { name: 'Create draft' }));
    expect(
      await screen.findByText('Add at least one question or one document.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The closing date must be after the opening date.'),
    ).toBeInTheDocument();
  });

  it('publishes a draft after confirmation and reports who was told', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/forms/form-1': () => ok(form()),
      'POST /api/v1/forms/form-1/publish': () =>
        ok(
          form({
            status: 'published',
            published: { assigned: 3, unassigned: 0, notifications: 7 },
          }),
        ),
      '/api/v1/forms/form-1/assignments': () => ok([], { page: 1, page_size: 25, total: 0 }),
      '/api/v1/forms': () => ok([], { page: 1, page_size: 25, total: 0 }),
    });
    renderRoute('/forms/form-1');

    await userEvent.click(await screen.findByRole('button', { name: 'Publish form' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish form' }));

    expect(await screen.findByText(/3 students assigned, 7 messages/)).toBeInTheDocument();
    expect(requestsMade(fetch)).toContain('POST /api/v1/forms/form-1/publish');
  });

  it('returns a submission for correction with remarks and a file decision', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...asAdmin,
      '/api/v1/forms/assignments/asg-1': () => ok(assignment()),
      'POST /api/v1/forms/assignments/asg-1/review': ({ body }) => {
        sent = body;
        return ok(
          assignment({
            status: 'resubmission_requested',
            can_review: false,
            review_notes: 'Not signed.',
          }),
        );
      },
    });
    renderRoute('/forms/submissions/asg-1');

    expect(await screen.findByText('180000')).toBeInTheDocument();
    expect(screen.getByText('Late')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('File decision'), 'rejected');
    await userEvent.type(screen.getByLabelText(/File remarks/), 'Not signed by the officer.');
    await userEvent.click(screen.getByRole('button', { name: 'Reject or return' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/What must be corrected/), 'Not signed.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Return for correction' }));

    expect(
      await screen.findByText(/Returned for correction\. The student and parents are told\./),
    ).toBeInTheDocument();
    expect(sent).toEqual({
      decision: 'reject',
      remarks: 'Not signed.',
      allow_resubmission: true,
      documents: [{ id: 'doc-1', status: 'rejected', remarks: 'Not signed by the officer.' }],
    });
  });

  it('reopens a closed form for one student with a reason and an end time', async () => {
    startSignedIn();
    let sent: { reason?: string; until?: string } = {};
    mockApi({
      ...asAdmin,
      '/api/v1/forms/assignments/asg-1': () =>
        ok(assignment({ status: 'approved', can_review: false, form: form({ status: 'closed' }) })),
      'POST /api/v1/forms/assignments/asg-1/reopen': ({ body }) => {
        sent = body as typeof sent;
        return ok(
          assignment({
            status: 'approved',
            reopened_until: '2099-01-01T00:00:00+00:00',
            reopen_reason: 'Wrong file',
          }),
        );
      },
    });
    renderRoute('/forms/submissions/asg-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Reopen for this student' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Wrong file');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reopen for student' }));
    expect(await screen.findByText('Reopened for this student')).toBeInTheDocument();
    expect(sent.reason).toBe('Wrong file');
    expect(sent.until).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });
});

function announcement(overrides: Partial<AnnouncementDetail> = {}): AnnouncementDetail {
  return {
    id: 'ann-1',
    title: 'Annual sports day',
    body: 'All students take part.',
    kind: 'event',
    category: 'event',
    priority: 'important',
    status: 'draft',
    display_status: 'draft',
    publish_at: null,
    published_at: null,
    expires_at: null,
    event_starts_at: '2026-12-18T03:30:00+00:00',
    event_ends_at: '2026-12-18T11:30:00+00:00',
    event_venue: 'College ground',
    examination_id: null,
    examination_name: null,
    created_by: 'p-admin',
    created_by_name: 'College Admin',
    created_by_role: 'COLLEGE_ADMIN',
    published_by_name: null,
    archived_at: null,
    edited_at: null,
    edit_count: 0,
    notification_count: 0,
    created_at: '2026-12-01T00:00:00+00:00',
    updated_at: '2026-12-01T00:00:00+00:00',
    targets: [
      {
        target_type: 'institution',
        target_id: null,
        label: 'Whole college',
        audiences: ['parents', 'students'],
      },
    ],
    audiences: ['parents', 'students'],
    attachments: [],
    timetable: null,
    readership: {
      notified: 0,
      with_account: 0,
      without_account: 0,
      students: 0,
      guardians: 0,
      staff: 0,
      reads: 0,
      reads_notified: 0,
      recent_readers: [],
    },
    ...overrides,
  };
}

describe('a detail page that cannot be shown', () => {
  it('keeps its title and offers a retry when the server fails', async () => {
    startSignedIn();
    let attempts = 0;
    mockApi({
      ...asAdmin,
      '/api/v1/forms/form-1': () =>
        ++attempts === 1 ? fail(500, 'internal_error', 'Something went wrong.') : ok(form()),
    });
    renderRoute('/forms/form-1');

    expect(await screen.findByText('The form could not be loaded')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Form' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Scholarship documents/ }),
    ).toBeInTheDocument();
  });

  it('says so when the record does not exist, with a way back and no retry', async () => {
    startSignedIn();
    mockApi({
      ...asAdmin,
      '/api/v1/forms/gone': () => fail(404, 'not_found', 'Form not found.'),
    });
    renderRoute('/forms/gone');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Form not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Forms' })).toHaveAttribute('href', '/forms');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});

describe('announcements (staff)', () => {
  it('publishes an event and shows its readership', async () => {
    startSignedIn();
    mockApi({
      ...asAdmin,
      '/api/v1/announcements/ann-1': () => ok(announcement()),
      'POST /api/v1/announcements/ann-1/publish': () =>
        ok(
          announcement({
            status: 'published',
            display_status: 'published',
            published_at: '2026-12-06T05:00:00+00:00',
            notifications_sent: 12,
            readership: {
              notified: 12,
              with_account: 8,
              without_account: 4,
              students: 4,
              guardians: 8,
              staff: 0,
              reads: 2,
              reads_notified: 2,
              recent_readers: [],
            },
          }),
        ),
      '/api/v1/announcements': () => ok([], { page: 1, page_size: 25, total: 0 }),
    });
    renderRoute('/announcements/ann-1');

    expect(await screen.findByText('College ground')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish now' }),
    );

    expect(await screen.findByText('Published · 12 people messaged')).toBeInTheDocument();
    expect(screen.getByText('25%')).toBeInTheDocument(); // 2 of the 8 who can sign in
  });

  it('schedules publication at the chosen time', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...asAdmin,
      '/api/v1/announcements/ann-1': () => ok(announcement()),
      'POST /api/v1/announcements/ann-1/schedule': ({ body }) => {
        sent = body;
        return ok(
          announcement({
            status: 'scheduled',
            display_status: 'scheduled',
            publish_at: '2026-12-10T04:30:00+00:00',
          }),
        );
      },
      '/api/v1/announcements': () => ok([], { page: 1, page_size: 25, total: 0 }),
    });
    renderRoute('/announcements/ann-1');

    await userEvent.click(await screen.findByRole('button', { name: 'Schedule' }));
    const field = within(await screen.findByRole('dialog')).getByLabelText(/Publish at/);
    await userEvent.clear(field);
    await userEvent.type(field, '2026-12-10T10:00');
    await userEvent.click(screen.getByRole('button', { name: 'Schedule announcement' }));

    expect(await screen.findByText(/^Scheduled for/)).toBeInTheDocument();
    expect(sent).toEqual({ publish_at: '2026-12-10T10:00' });
  });
});

describe('documents (staff)', () => {
  const doc: StudentDocument = {
    id: 'doc-9',
    student_id: 'stu-1',
    assignment_id: null,
    submission_id: null,
    document_key: null,
    category: 'certificate',
    category_label: 'Certificate',
    title: 'Caste certificate',
    original_name: 'caste.pdf',
    mime_type: 'application/pdf',
    size_bytes: 4096,
    version: 1,
    verification_status: 'pending',
    verification_remarks: null,
    verified_at: null,
    verified_by_name: null,
    uploaded_by: 'p-parent',
    uploaded_by_name: 'Sunil Patil',
    uploaded_by_role: 'PARENT',
    created_at: '2026-12-05T05:00:00+00:00',
    student_name: 'Asha Patil',
    enrollment_no: 'EN001',
    form_title: null,
  };

  it('lists waiting documents and asks for remarks when rejecting', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/documents': () => ok([doc], { page: 1, page_size: 25, total: 1 }),
      'POST /api/v1/documents/doc-9/verify': () =>
        fail(422, 'validation_error', 'Check the highlighted fields.', {
          remarks: ['Say what is wrong.'],
        }),
    });
    renderRoute('/documents');

    expect(await screen.findByText('Caste certificate')).toBeInTheDocument();
    expect(
      requestsMade(fetch).some((r) => r.includes('/documents?') && r.includes('status=pending')),
    ).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText('Decision'), 'rejected');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject document' }));
    expect(await within(dialog).findByText('Say what is wrong.')).toBeInTheDocument();
  });

  it('runs the reminder job and lists what it did', async () => {
    startSignedIn();
    let runs = 0;
    mockApi({
      ...asAdmin,
      '/api/v1/admin/reminders/runs': () =>
        ok(
          runs === 0
            ? []
            : [
                {
                  id: 'run-1',
                  trigger_kind: 'manual',
                  counts: { form_overdue: 4, announcements_published: 1, event_reminders: 0 },
                  started_at: '2026-12-06T05:00:00+00:00',
                  finished_at: '2026-12-06T05:00:01+00:00',
                  triggered_by_name: 'College Admin',
                },
              ],
        ),
      'POST /api/v1/admin/reminders/run': () => {
        runs += 1;
        return ok({
          id: 'run-1',
          started_at: '2026-12-06T05:00:00+00:00',
          counts: { form_overdue: 4 },
        });
      },
    });
    renderRoute('/reminders');

    expect(await screen.findByText('The job has not run yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Run now' }));
    expect(await screen.findByText('Overdue reminders: 4')).toBeInTheDocument();
    expect(screen.getByText('Scheduled announcements published: 1')).toBeInTheDocument();
    expect(screen.queryByText(/Event reminders/)).not.toBeInTheDocument();
  });

  it('keeps teachers without the grant out of announcements', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.teacher) });
    renderRoute('/announcements');
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('New announcement')).not.toBeInTheDocument());
  });
});
