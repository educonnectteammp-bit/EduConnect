import type {
  CurrentUser,
  ExamPaper,
  ExamReportOptions,
  ExaminationDetail,
  MarkRow,
  MarkSheet,
  ResultPreview,
  StudentResultRow,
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
const asTeacher = { ...healthy, '/api/v1/me': me(users.teacher) };

const SHEET_URL = '/api/v1/exams/papers/es-1/divisions/div-1/marks';

function paper(overrides: Partial<ExamPaper> = {}): ExamPaper {
  return {
    id: 'es-1',
    examination_id: 'ex-1',
    subject_id: 'sub-1',
    subject_code: 'DSU',
    subject_name: 'Data Structures Using C',
    subject_type: 'theory',
    exam_date: '2026-12-15',
    start_time: '10:00',
    end_time: '13:00',
    venue: null,
    max_marks: 100,
    passing_marks: 40,
    internal_max_marks: 30,
    internal_passing_marks: 12,
    external_max_marks: 70,
    external_passing_marks: 28,
    ...overrides,
  };
}

function row(overrides: Partial<MarkRow> = {}): MarkRow {
  return {
    student_id: 'stu-1',
    full_name: 'Asha Patil',
    enrollment_no: 'EN001',
    roll_no: 1,
    mark_id: null,
    internal_marks: null,
    external_marks: null,
    internal_absent: null,
    external_absent: null,
    remarks: null,
    change_count: null,
    updated_at: null,
    total: null,
    complete: false,
    passed: null,
    grade: null,
    ...overrides,
  };
}

function sheet(overrides: Partial<MarkSheet> = {}): MarkSheet {
  return {
    exam: {
      id: 'ex-1',
      name: 'Term End December',
      status: 'scheduled',
      exam_type: 'term_end',
      exam_type_name: 'Term End',
      course_code: 'CO',
      semester_number: 3,
      academic_year: '2026-27',
      result_published_at: null,
      result_version: 0,
      grading_scheme_name: 'Class',
    },
    paper: paper(),
    division: { id: 'div-1', code: 'CO3A', name: 'Division A' },
    sheet: { status: 'draft', reopen_count: 0 },
    mode: 'entry',
    read_only_reason: null,
    reason_required: false,
    can_submit: true,
    can_reopen: false,
    complete: false,
    students: [
      row(),
      row({ student_id: 'stu-2', full_name: 'Rohan More', enrollment_no: 'EN002', roll_no: 2 }),
    ],
    summary: {
      students: 2,
      appeared: 0,
      absent: 0,
      incomplete: 2,
      passed: 0,
      failed: 0,
      pass_percentage: null,
      highest: null,
      lowest: null,
      average: null,
    },
    ...overrides,
  };
}

function student(overrides: Partial<StudentResultRow> = {}): StudentResultRow {
  return {
    student_id: 'stu-1',
    full_name: 'Asha Patil',
    enrollment_no: 'EN001',
    roll_no: 1,
    division_id: 'div-1',
    division_code: 'CO3A',
    complete: true,
    subjects: [
      {
        ...paper(),
        examination_subject_id: 'es-1',
        subject_id: 'sub-1',
        internal_marks: 25,
        external_marks: 60,
        internal_absent: false,
        external_absent: false,
        total: 85,
        percentage: 85,
        grade: 'Distinction',
        absent: false,
        passed: true,
        failed_parts: [],
      },
    ],
    total_obtained: 85,
    total_max: 100,
    percentage: 85,
    grade: 'Distinction',
    grade_point: null,
    result: 'pass',
    subjects_passed: 1,
    subjects_failed: 0,
    ...overrides,
  };
}

function exam(overrides: Partial<ExaminationDetail> = {}): ExaminationDetail {
  return {
    id: 'ex-1',
    name: 'Term End December',
    description: null,
    status: 'scheduled',
    semester_id: 'sem-3',
    semester_number: 3,
    semester_name: 'Semester 3',
    course_id: 'c-1',
    course_code: 'CO',
    course_name: 'Computer Engineering',
    academic_year_id: 'y-1',
    academic_year: '2026-27',
    examination_type_id: 'type-1',
    exam_type: 'term_end',
    exam_type_name: 'Term End',
    grading_scheme_id: 'gs-1',
    grading_scheme_name: 'Class',
    starts_on: '2026-12-15',
    ends_on: '2026-12-20',
    result_published_at: null,
    result_version: 0,
    cancelled_at: null,
    cancel_reason: null,
    created_at: '2026-12-01T09:00:00+05:30',
    updated_at: '2026-12-01T09:00:00+05:30',
    paper_count: 1,
    papers: [paper()],
    bands: [
      { label: 'Distinction', min_percentage: 75, grade_point: null, is_pass: true },
      { label: 'Pass Class', min_percentage: 40, grade_point: null, is_pass: true },
      { label: 'Fail', min_percentage: 0, grade_point: null, is_pass: false },
    ],
    readiness: { ready: true, issues: [], sheets: 1, submitted: 1 },
    publications: [],
    ...overrides,
  };
}

function preview(detail: ExaminationDetail): ResultPreview {
  return {
    exam: detail,
    papers: detail.papers,
    bands: detail.bands,
    readiness: detail.readiness,
    statistics: { students: 1, passed: 1, failed: 0, pass_percentage: 100, by_grade: {} },
    students: [student()],
  };
}

describe('marks entry', () => {
  it('saves only the changed students and shows server errors on their row', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asTeacher,
      [`GET ${SHEET_URL}`]: () => ok(sheet()),
      [`PUT ${SHEET_URL}`]: () =>
        fail(422, 'validation_error', 'Some marks are not valid.', {
          'entries.0.internal_marks': ['Cannot be more than the maximum of 30.'],
        }),
    });
    renderRoute('/marks/es-1/div-1');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Internal marks for Rohan More'), '35');
    await user.click(screen.getByLabelText('Rohan More absent from the external part'));
    expect(screen.getByRole('button', { name: 'Submit marks' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save 1 student' }));

    expect(await screen.findByText('Cannot be more than the maximum of 30.')).toBeInTheDocument();
    const put = fetch.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      entries: [
        {
          student_id: 'stu-2',
          internal_marks: '35',
          external_marks: null,
          internal_absent: false,
          external_absent: true,
          remarks: null,
        },
      ],
    });
  });

  it('asks for a reason when an administrator corrects submitted marks', async () => {
    startSignedIn();
    const submitted = sheet({
      mode: 'correction',
      reason_required: true,
      can_submit: false,
      can_reopen: true,
      sheet: { status: 'submitted', reopen_count: 0, submitted_at: '2026-12-16T10:00:00+05:30' },
      students: [row({ internal_marks: 20, external_marks: 50, total: 70, complete: true })],
    });
    const fetch = mockApi({
      ...asAdmin,
      [`GET ${SHEET_URL}`]: () => ok(submitted),
      [`PUT ${SHEET_URL}`]: () => ok({ ...submitted, saved: 1 }),
    });
    renderRoute('/marks/es-1/div-1');
    const user = userEvent.setup();

    expect(await screen.findByText('Correcting submitted marks')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reopen for the teacher' })).toBeInTheDocument();
    const input = screen.getByLabelText('External marks for Asha Patil');
    await user.clear(input);
    await user.type(input, '55');
    await user.type(screen.getByLabelText('Reason for the correction'), 'Totalling error');
    await user.click(screen.getByRole('button', { name: 'Save 1 student' }));

    await waitFor(() =>
      expect(requestsMade(fetch)).toContain('PUT /api/v1/exams/papers/es-1/divisions/div-1/marks'),
    );
    const put = fetch.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toMatchObject({
      reason: 'Totalling error',
      entries: [{ student_id: 'stu-1', internal_marks: '20', external_marks: '55' }],
    });
  });

  it('shows a read-only sheet with the reason and no inputs to change', async () => {
    startSignedIn();
    mockApi({
      ...asTeacher,
      [`GET ${SHEET_URL}`]: () =>
        ok(
          sheet({
            mode: 'read',
            read_only_reason: 'Submitted. Ask the college office to reopen it for changes.',
            can_submit: false,
            sheet: { status: 'submitted', reopen_count: 0 },
          }),
        ),
    });
    renderRoute('/marks/es-1/div-1');

    expect(await screen.findByText(/Ask the college office to reopen it/)).toBeInTheDocument();
    expect(screen.getByLabelText('Internal marks for Asha Patil')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit marks' })).not.toBeInTheDocument();
  });
});

describe('examinations', () => {
  it('keeps teachers out of examination management without calling the API', async () => {
    startSignedIn();
    const fetch = mockApi(asTeacher);
    renderRoute('/exams/ex-1');

    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
    expect(requestsMade(fetch).some((r) => r.includes('/admin/exams'))).toBe(false);
  });

  it('publishes ready results and reports the notifications queued', async () => {
    startSignedIn();
    const detail = exam();
    const published = exam({
      status: 'published',
      result_version: 1,
      result_published_at: '2026-12-22T10:00:00+05:30',
      publication: {
        id: 'pub-1',
        version: 1,
        action: 'published',
        affected: 1,
        notifications: 3,
        students: 1,
        passed: 1,
        failed: 0,
      },
    });
    const fetch = mockApi({
      ...asAdmin,
      'GET /api/v1/admin/exams/ex-1': () => ok(detail),
      'GET /api/v1/admin/exams/ex-1/results': () => ok(preview(detail)),
      'POST /api/v1/admin/exams/ex-1/publish': () => ok(published),
    });
    renderRoute('/exams/ex-1?tab=results');
    const user = userEvent.setup();

    expect(await screen.findByText('Ready to publish')).toBeInTheDocument();
    expect(screen.getByText('Provisional results')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Publish results' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/gets a personal message/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Publish results' }));

    expect(await screen.findByText(/3 notifications queued/)).toBeInTheDocument();
    expect(requestsMade(fetch)).toContain('POST /api/v1/admin/exams/ex-1/publish');
  });

  it('offers no publish button to an administrator without the permission', async () => {
    startSignedIn();
    const detail = exam();
    const limited = {
      ...users.collegeAdmin,
      permissions: users.collegeAdmin.permissions.filter((p) => p !== 'marks.publish'),
    };
    mockApi({
      ...healthy,
      '/api/v1/me': me(limited),
      'GET /api/v1/admin/exams/ex-1': () => ok(detail),
      'GET /api/v1/admin/exams/ex-1/results': () => ok(preview(detail)),
    });
    renderRoute('/exams/ex-1?tab=results');

    expect(await screen.findByText('Ready to publish')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish results' })).not.toBeInTheDocument();
  });

  it('lists why results are not ready to publish', async () => {
    startSignedIn();
    const detail = exam({
      readiness: {
        ready: false,
        issues: ['DSU · Division A: marks not submitted.'],
        sheets: 1,
        submitted: 0,
      },
    });
    mockApi({
      ...asAdmin,
      'GET /api/v1/admin/exams/ex-1': () => ok(detail),
      'GET /api/v1/admin/exams/ex-1/results': () => ok(preview(detail)),
    });
    renderRoute('/exams/ex-1?tab=results');

    expect(await screen.findByText('Not ready to publish')).toBeInTheDocument();
    expect(screen.getByText('DSU · Division A: marks not submitted.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish results' })).not.toBeInTheDocument();
  });
});

describe('examination reports', () => {
  const OPTIONS: ExamReportOptions = {
    papers: [
      {
        examination_id: 'ex-1',
        examination_name: 'Term End December',
        status: 'scheduled',
        course_code: 'CO',
        semester_number: 3,
        examination_subject_id: 'es-1',
        subject_code: 'DSU',
        subject_name: 'Data Structures Using C',
        division_id: 'div-1',
        division_code: 'CO3A',
      },
    ],
    examinations: [],
    all_divisions: false,
  };

  it('lets a teacher open the subject report of their own class only', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asTeacher,
      '/api/v1/exams/reports/options': () => ok(OPTIONS),
      '/api/v1/exams/reports/subject': () =>
        ok({
          exam: { id: 'ex-1', name: 'Term End December', status: 'scheduled' },
          paper: paper(),
          statistics: {
            students: 2,
            appeared: 2,
            absent: 0,
            incomplete: 0,
            passed: 1,
            failed: 1,
            pass_percentage: 50,
            highest: 85,
            lowest: 30,
            average: 57.5,
          },
          students: [],
          table: {
            title: 'Subject-wise report: DSU Data Structures Using C',
            subtitle: ['Term End December', 'Provisional: results not yet published'],
            columns: ['Roll', 'Student', 'Total', 'Result'],
            rows: [
              [1, 'Asha Patil', '85', 'Pass'],
              [2, 'Rohan More', '30', 'Fail'],
            ],
          },
        }),
    });
    renderRoute('/exam-reports');
    const user = userEvent.setup();

    await user.selectOptions(await screen.findByLabelText('Examination'), 'ex-1');
    await user.selectOptions(screen.getByLabelText('Subject'), 'es-1');
    // A teacher has no "all divisions" choice: the report waits for their class.
    expect(requestsMade(fetch).some((r) => r.includes('/reports/subject'))).toBe(false);
    await user.selectOptions(screen.getByLabelText('Division'), 'div-1');

    expect(await screen.findByText('Provisional: results not yet published')).toBeInTheDocument();
    expect(screen.getByText('Rohan More')).toBeInTheDocument();
    expect(requestsMade(fetch)).toContain(
      'GET /api/v1/exams/reports/subject?examination_subject_id=es-1&division_id=div-1',
    );
  });

  it('explains when a teacher has no result sheet to open', async () => {
    startSignedIn();
    mockApi({ ...asTeacher, '/api/v1/exams/reports/options': () => ok(OPTIONS) });
    renderRoute('/exam-reports?tab=result-sheet');

    expect(await screen.findByText('No result sheets for you')).toBeInTheDocument();
  });
});
