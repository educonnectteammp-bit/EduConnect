import type { DashboardStudent, PortalDashboard, PortalStudent } from '@educonnect/api-client';
import { ok } from './render';

export const neha: PortalStudent = {
  id: 'stu-1',
  full_name: 'Neha Patil',
  enrollment_no: '2501001',
  status: 'active',
  course_name: 'Diploma in Computer Engineering',
  course_code: 'CO',
  division_name: 'A',
  semester_number: 3,
  roll_no: 1,
  relationship: 'father',
  is_primary: true,
};

export const rohan: PortalStudent = {
  ...neha,
  id: 'stu-3',
  full_name: 'Rohan Patil',
  enrollment_no: '2501003',
  division_name: 'B',
};

export function studentSummary(
  profile: PortalStudent,
  overrides: Partial<DashboardStudent> = {},
): DashboardStudent {
  return {
    profile,
    attendance: {
      semester: {
        id: 'sem-3',
        number: 3,
        course_code: 'CO',
        academic_year: '2026-27',
        enrollment_status: 'active',
        division_code: profile.division_name ?? 'A',
      },
      threshold: 75,
      overall: {
        present: 30,
        absent: 10,
        approved_leave: 0,
        attended: 30,
        counted: 40,
        percentage: 75,
        is_short: false,
      },
      subjects: [
        {
          id: 'sub-1',
          code: 'DSU',
          name: 'Data Structures Using C',
          attended: 12,
          counted: 20,
          percentage: 60,
          is_short: true,
        },
        {
          id: 'sub-2',
          code: 'DBM',
          name: 'Database Management',
          attended: 18,
          counted: 20,
          percentage: 90,
          is_short: false,
        },
      ],
      short_subjects: [{ code: 'DSU', name: 'Data Structures Using C', percentage: 60 }],
      is_short: true,
      recent: [],
      today: '2026-12-11',
    },
    fees: {
      visibility: 'full',
      today: '2026-12-11',
      summary: {
        total_assigned: 25000,
        adjustments: 0,
        paid: 10000,
        pending_clearance: 0,
        balance: 15000,
        overdue_amount: 5000,
        overdue_count: 1,
        next_due_date: '2026-12-20',
      },
      pending: [
        {
          id: 'fee-1',
          name: 'Tuition fee',
          category: 'tuition',
          due_date: '2026-12-01',
          display_status: 'overdue',
          balance: 5000,
        },
      ],
      recent_payments: [],
    },
    results: {
      latest: null,
      published_count: 0,
      upcoming: [],
      progress: { average_percentage: null, passed_count: 0, failed_count: 0, trend: [] },
    },
    forms: {
      summary: { to_do: 0, overdue: 0, waiting_review: 0, approved: 0 },
      pending: [],
    },
    documents: { total: 0, pending: 0, verified: 0, rejected: 0, recent: [] },
    deadlines: [
      { kind: 'fee', id: 'fee-1', title: 'Tuition fee', date: '2026-12-01', overdue: true },
    ],
    ...overrides,
  };
}

export function dashboard(
  students: PortalStudent[],
  selected: PortalStudent | null = students[0] ?? null,
  role: 'PARENT' | 'STUDENT' = 'PARENT',
): PortalDashboard {
  return {
    viewer: { role, full_name: role === 'PARENT' ? 'Sunil Patil' : 'Neha Patil' },
    students,
    selected_student_id: selected?.id ?? null,
    announcements: { items: [], unread: 0 },
    events: [],
    notifications: { items: [], unread: 0 },
    student: selected ? studentSummary(selected) : null,
  };
}

/** The unread badge in the navigation asks the inbox for its count. */
export const emptyInbox = () => ok([], { page: 1, page_size: 1, total: 0, unread: 0 });
