/** Central reports and analytics (Phase 10). Administrators only. */
import type { ReportTable } from './attendance-types';

export type ReportFilterName =
  | 'from'
  | 'to'
  | 'academic_year_id'
  | 'semester_id'
  | 'department_id'
  | 'course_id'
  | 'division_id'
  | 'subject_id'
  | 'student_id'
  | 'notification_type'
  | 'delivery_status'
  | 'channel'
  | 'examination_id'
  | 'form_id'
  | 'parent_id'
  | 'status';

export type ReportFilters = Partial<Record<ReportFilterName, string>>;

/** One entry of the catalogue: which filters the report uses and which it needs. */
export interface ReportDefinition {
  key: string;
  title: string;
  group: string;
  description: string;
  filters: ReportFilterName[];
  required: ReportFilterName[];
  /** Values of the report's own "status" filter, if it has one. */
  statuses: string[];
}

/** Values for the filter lists, limited to the administrator's college. */
export interface ReportOptions {
  academic_years: { id: string; label: string; is_current: boolean }[];
  departments: { id: string; name: string; code: string | null }[];
  courses: { id: string; code: string; name: string; department_id: string }[];
  semesters: {
    id: string;
    number: number;
    name: string | null;
    course_id: string;
    course_code: string;
    academic_year_id: string;
    academic_year: string;
    is_current: boolean;
  }[];
  divisions: { id: string; code: string; name: string | null; semester_id: string }[];
  subjects: {
    id: string;
    code: string;
    name: string;
    course_id: string;
    semester_number: number;
  }[];
  examinations: {
    id: string;
    name: string;
    status: string;
    starts_on: string | null;
    semester_id: string;
  }[];
  forms: { id: string; title: string; status: string }[];
  notification_types: { value: string; label: string }[];
  delivery_statuses: string[];
  channels: ('email' | 'whatsapp' | 'push')[];
}

export interface ReportResult {
  key: string;
  title: string;
  institution_id: string;
  generated_on: string;
  filters: ReportFilters;
  /** Totals of the report; the keys depend on the report. */
  summary: Record<string, unknown>;
  truncated: boolean;
  table: ReportTable;
}

export type AnalyticsFilters = Partial<
  Record<'from' | 'to' | 'academic_year_id' | 'department_id' | 'course_id', string>
>;

export interface Analytics {
  range: { from: string; to: string };
  filters: AnalyticsFilters;
  enrollment: {
    total: number;
    active: number;
    by_status: Record<string, number>;
    by_department: { id: string; name: string; students: number }[];
    by_course: { code: string; name: string; students: number }[];
    by_semester: { course_code: string; semester: number; students: number }[];
    by_admission_year: { year: number; students: number }[];
  };
  attendance: {
    threshold: number;
    leave_policy: string;
    overall: number | null;
    trend: { week: string; percentage: number | null; marked: number }[];
  };
  shortages: {
    students: number;
    overall: number;
    by_subject: { code: string; name: string; students: number }[];
  };
  fees: {
    collected: number;
    by_month: { month: string; amount: number }[];
    by_method: { method: string; label: string; amount: number }[];
    assigned: number;
    paid: number;
    outstanding: number;
    overdue: number;
    defaulters: number;
  };
  examinations: {
    examinations: {
      id: string;
      name: string;
      course_code: string;
      semester_number: number;
      students: number;
      passed: number;
      failed: number;
      pass_rate: number | null;
      average_percentage: number | null;
    }[];
  };
  forms: {
    open_forms: number;
    assigned: number;
    incomplete: number;
    overdue: number;
    forms: {
      id: string;
      title: string;
      due_at: string | null;
      assigned: number;
      submitted: number;
      incomplete: number;
      overdue: number;
    }[];
  };
  notifications: {
    totals: { sent: number; failed: number; pending: number; skipped: number };
    success_rate: number | null;
    by_channel: {
      channel: 'email' | 'whatsapp' | 'push';
      sent: number;
      failed: number;
      pending: number;
      skipped: number;
    }[];
    daily: {
      date: string;
      email: { sent: number; failed: number };
      whatsapp: { sent: number; failed: number };
    }[];
  };
  departments: {
    id: string;
    name: string;
    code: string | null;
    students: number;
    attendance_percentage: number | null;
    short_students: number;
    collected: number;
    outstanding: number;
    pass_rate: number | null;
  }[];
}
