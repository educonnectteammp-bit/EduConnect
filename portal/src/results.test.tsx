import type {
  CurrentUser,
  PortalExamResult,
  PortalResultsView,
  ProgressView,
  PublishedResultBrief,
} from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { fail, healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

const me = (user: CurrentUser) => () => ok(user);
const STUDENT = {
  id: 'stu-1',
  full_name: 'Neha Patil',
  enrollment_no: '2501001',
  course_code: 'CO',
};

const BRIEF: PublishedResultBrief = {
  examination_id: 'ex-1',
  examination_name: 'Term End December',
  exam_type_name: 'Term End',
  semester_number: 3,
  academic_year: '2026-27',
  starts_on: '2026-12-01',
  ends_on: '2026-12-10',
  percentage: 77.5,
  grade: 'Distinction',
  result: 'pass',
  total_obtained: 155,
  total_max: 200,
  published_at: '2026-12-20T10:00:00+05:30',
  result_published_at: '2026-12-20T10:00:00+05:30',
  version: 1,
  revised: false,
  subjects_failed: 0,
};

const VIEW: PortalResultsView = {
  student: STUDENT,
  results: [BRIEF],
  upcoming: [
    {
      id: 'ex-2',
      name: 'Unit Test 2',
      exam_type_name: 'Unit Test',
      starts_on: '2027-01-10',
      ends_on: '2027-01-12',
      description: 'Bring your college ID card.',
      semester_number: 3,
      papers: [
        {
          subject_code: 'DSU',
          subject_name: 'Data Structures Using C',
          exam_date: '2027-01-10',
          start_time: '10:00:00',
          end_time: '11:00:00',
          venue: 'Room 204',
          max_marks: 20,
          internal_max_marks: 20,
          external_max_marks: null,
        },
      ],
    },
  ],
};

const PROGRESS: ProgressView = {
  student: STUDENT,
  examinations: [BRIEF],
  subjects: [
    {
      subject_code: 'DSU',
      subject_name: 'Data Structures Using C',
      points: [
        {
          examination_id: 'ex-1',
          examination_name: 'Term End December',
          total: 85,
          max_marks: 100,
          percentage: 85,
          passed: true,
          grade: 'Distinction',
        },
      ],
    },
  ],
  average_percentage: 77.5,
  passed_count: 1,
  failed_count: 0,
};

const subject = {
  examination_subject_id: 'es-1',
  subject_id: 'sub-1',
  subject_code: 'DSU',
  subject_name: 'Data Structures Using C',
  max_marks: 100,
  passing_marks: 40,
  internal_max_marks: 30,
  internal_passing_marks: 12,
  external_max_marks: 70,
  external_passing_marks: 28,
  internal_marks: 10,
  external_marks: null,
  internal_absent: false,
  external_absent: true,
  total: 10,
  percentage: 10,
  grade: 'Fail',
  absent: true,
  passed: false,
  failed_parts: ['internal' as const, 'external' as const],
};

const EXAM: PortalExamResult = {
  ...BRIEF,
  result: 'fail',
  grade: 'Fail',
  revised: true,
  version: 2,
  student: STUDENT,
  detail: {
    subjects: [subject],
    total_obtained: 10,
    total_max: 100,
    percentage: 10,
    grade: 'Fail',
    grade_point: null,
    result: 'fail',
    subjects_passed: 0,
    subjects_failed: 1,
    examination: {
      name: 'Term End December',
      exam_type: 'term_end',
      exam_type_name: 'Term End',
      course_code: 'CO',
      semester_number: 3,
      academic_year: '2026-27',
      starts_on: '2026-12-01',
      ends_on: '2026-12-10',
      grading_scheme_name: 'Class',
    },
    division_code: 'CO3A',
    roll_no: 1,
  },
};

describe('results', () => {
  it('opens the only linked student directly', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/results/overview': () =>
        ok([
          {
            student_id: 'stu-1',
            full_name: 'Neha Patil',
            enrollment_no: '2501001',
            published_count: 1,
            upcoming_count: 1,
            latest: BRIEF,
          },
        ]),
      '/api/v1/results/students/stu-1': () => ok(VIEW),
      '/api/v1/results/students/stu-1/progress': () => ok(PROGRESS),
    });
    renderRoute('/results');

    expect(
      await screen.findByRole('heading', { name: 'Results · Neha Patil' }),
    ).toBeInTheDocument();
    const timetable = screen.getByRole('table', { name: 'Timetable for Unit Test 2' });
    expect(within(timetable).getByText('10:00–11:00')).toBeInTheDocument();
    expect(within(timetable).getByText('Room 204')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Term End December' })).toHaveAttribute(
      'href',
      '/results/stu-1/ex-1',
    );
    expect(await screen.findByText('Academic progress')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
  });

  it('lets a parent choose between children', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/results/overview': () =>
        ok([
          {
            student_id: 'stu-1',
            full_name: 'Neha Patil',
            enrollment_no: '2501001',
            published_count: 1,
            upcoming_count: 0,
            latest: BRIEF,
          },
          {
            student_id: 'stu-2',
            full_name: 'Om Patil',
            enrollment_no: '2501002',
            published_count: 0,
            upcoming_count: 1,
            latest: null,
          },
        ]),
    });
    renderRoute('/results');

    expect(await screen.findByText('Om Patil')).toBeInTheDocument();
    expect(screen.getByText('No results published yet')).toBeInTheDocument();
    expect(screen.getByText(/Term End December: 77.5%/)).toBeInTheDocument();
  });

  it('shows subject-wise marks with absences and a revision notice', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/results/students/stu-1/exams/ex-1': () => ok(EXAM),
    });
    renderRoute('/results/stu-1/ex-1');

    expect(await screen.findByText('Revised result')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Subject-wise marks' });
    expect(within(table).getByText('10 / 30')).toBeInTheDocument();
    expect(within(table).getByText('AB / 70')).toBeInTheDocument();
    expect(screen.getByText('0 of 1 subjects passed')).toBeInTheDocument();
  });

  it('filters published results by year, semester and examination', async () => {
    startSignedIn();
    const older: PublishedResultBrief = {
      ...BRIEF,
      examination_id: 'ex-0',
      examination_name: 'Term End May',
      semester_number: 2,
      academic_year: '2025-26',
    };
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/results/students/stu-1': () => ok({ ...VIEW, results: [BRIEF, older] }),
      '/api/v1/results/students/stu-1/progress': () => ok(PROGRESS),
    });
    renderRoute('/results/stu-1');
    const table = await screen.findByRole('table', { name: 'Published results' });
    expect(within(table).getByRole('link', { name: 'Term End May' })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Academic year'), '2026-27');
    expect(within(table).queryByRole('link', { name: 'Term End May' })).toBeNull();
    expect(within(table).getByRole('link', { name: 'Term End December' })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Semester'), '2');
    expect(screen.getByText('No published results match these filters.')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Academic year'), '');
    await userEvent.selectOptions(screen.getByLabelText('Examination'), 'ex-0');
    expect(within(table).getByRole('link', { name: 'Term End May' })).toBeInTheDocument();
  });

  it('offers printing only when the college allows it', async () => {
    startSignedIn();
    let printable = false;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/results/students/stu-1/exams/ex-1': () => ok({ ...EXAM, printable }),
    });
    const first = renderRoute('/results/stu-1/ex-1');
    await screen.findByRole('table', { name: 'Subject-wise marks' });
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    first.unmount();

    printable = true;
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderRoute('/results/stu-1/ex-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledOnce();
    print.mockRestore();
  });

  it('does not show a result that is not published', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/results/students/stu-1/exams/ex-9': () =>
        fail(404, 'not_found', 'Result not found.'),
    });
    renderRoute('/results/stu-1/ex-9');

    expect(await screen.findByText('This result is not available')).toBeInTheDocument();
    // 404 is final: no retries.
    await waitFor(() =>
      expect(fetch.mock.calls.filter(([u]) => String(u).includes('/exams/ex-9'))).toHaveLength(1),
    );
  });
});
