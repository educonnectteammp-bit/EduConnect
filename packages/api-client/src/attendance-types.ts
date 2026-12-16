/**
 * Attendance management and teacher dashboard (Phase 4). These mirror the JSON the
 * backend returns from /attendance/* and /teacher/dashboard. Percentages are always
 * computed by the server from attendance records; the client never sends one.
 */

export type AttendanceStatus = 'present' | 'absent' | 'approved_leave';
export type SessionStatus = 'submitted' | 'locked' | 'cancelled' | 'draft';
export type LeavePolicy = 'exclude' | 'present' | 'absent';
export type AlertScope = 'overall_and_subject' | 'overall';

export interface AttendancePolicy {
  threshold: number;
  leave_policy: LeavePolicy;
  min_sessions: number;
  edit_window_hours: number;
  alert_scope: AlertScope;
  cooldown_days: number;
  notify_on_recovery: boolean;
  alerts_enabled: boolean;
}

/** Server-computed summary for one student (overall or one subject). */
export interface AttendanceSummary {
  present: number;
  absent: number;
  approved_leave: number;
  attended: number;
  counted: number;
  percentage: number | null;
  is_short: boolean;
}

export interface AttendanceCounts {
  present: number;
  absent: number;
  approved_leave: number;
}

/** One (year, semester, division, subject) the caller may take attendance for. */
export interface AttendanceClassOption {
  academic_year_id: string;
  academic_year: string;
  is_current: boolean;
  semester_id: string;
  semester_number: number;
  course_code: string;
  course_name: string;
  division_id: string;
  division_name: string;
  division_code: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  is_class_teacher: boolean;
}

export interface AttendanceOptions {
  classes: AttendanceClassOption[];
  periods_per_day: number;
  today: string;
  policy: AttendancePolicy | null;
  can_correct: boolean;
}

export interface EditRights {
  can_edit: boolean;
  reason_required: boolean;
  deadline: string | null;
  message: string | null;
}

export interface AttendanceDivision {
  id: string;
  name: string;
  code: string;
  semester_id: string;
  semester_number: number;
  course_id: string;
  course_name: string;
  course_code: string;
  academic_year_id: string;
  academic_year: string;
}

export interface AttendanceSubject {
  id: string;
  code: string;
  name: string;
}

export interface RollStudent {
  student_id: string;
  full_name: string;
  enrollment_no: string;
  roll_no: number | null;
}

export interface AttendanceRecord extends RollStudent {
  status: AttendanceStatus;
  remarks: string | null;
  marked_by: string | null;
  marked_by_name: string | null;
  marked_at: string | null;
  updated_at: string | null;
}

export interface AttendanceChange {
  id: string;
  student_id: string;
  full_name: string;
  change_type: 'marked' | 'corrected';
  old_status: AttendanceStatus | null;
  new_status: AttendanceStatus;
  old_remarks: string | null;
  new_remarks: string | null;
  reason: string | null;
  changed_by: string | null;
  changed_by_name: string | null;
  changed_at: string;
}

export interface AttendanceAlertEvent {
  id: string;
  student_id?: string;
  full_name?: string;
  subject_id?: string | null;
  subject_code?: string | null;
  event_type: 'crossed_below' | 'reminder' | 'recovered';
  condition: {
    percentage?: number | null;
    threshold?: number;
    attended?: number;
    counted?: number;
    scope?: string;
    [key: string]: unknown;
  };
  notification_count: number;
  created_at: string;
}

export interface AttendanceSessionDetail {
  id: string;
  division_id: string;
  subject_id: string;
  session_date: string;
  period_no: number;
  topic: string | null;
  status: SessionStatus;
  cancel_reason: string | null;
  submitted_at: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  last_edited_by: string | null;
  last_edited_by_name: string | null;
  last_edited_at: string | null;
  edit_count: number;
  division: AttendanceDivision;
  subject: AttendanceSubject;
  records: AttendanceRecord[];
  unrecorded_students: RollStudent[];
  counts: AttendanceCounts;
  changes: AttendanceChange[];
  rights: EditRights;
  alert_events?: AttendanceAlertEvent[];
}

export type AttendanceSheet =
  | { exists: true; session: AttendanceSessionDetail }
  | {
      exists: false;
      division: AttendanceDivision;
      subject: AttendanceSubject;
      session_date: string;
      period_no: number;
      students: RollStudent[];
      rights: EditRights;
    };

export interface RecordInput {
  student_id: string;
  status: AttendanceStatus;
  remarks?: string | null;
}

export interface CreateSessionInput {
  division_id: string;
  subject_id: string;
  session_date: string;
  period_no: number;
  topic?: string | null;
  records?: RecordInput[];
  reason?: string | null;
  cancelled?: boolean;
  cancel_reason?: string | null;
}

export interface UpdateSessionInput {
  records?: RecordInput[];
  topic?: string | null;
  reason?: string | null;
}

export interface AttendanceSessionSummary extends AttendanceCounts {
  id: string;
  session_date: string;
  period_no: number;
  status: SessionStatus;
  topic: string | null;
  cancel_reason: string | null;
  submitted_at: string | null;
  last_edited_at: string | null;
  edit_count: number;
  division_id: string;
  division_name: string;
  division_code: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  semester_number: number;
  marked_by_name: string | null;
}

/** Every report carries a printable table (also used for CSV / PDF export). */
export interface ReportTable {
  title: string;
  subtitle: string[];
  columns: string[];
  rows: (string | number | null)[][];
}

export interface DailySessionRow extends AttendanceCounts {
  id: string;
  period_no: number;
  status: SessionStatus;
  cancel_reason: string | null;
  division_code: string;
  division_name: string;
  subject_code: string;
  subject_name: string;
  marked_by_name: string | null;
  percentage: number | null;
}

export interface DailyReport {
  kind: 'daily';
  date: string;
  division?: AttendanceDivision;
  sessions: (DailySessionRow | { id: string; period_no: number; status: SessionStatus })[];
  students?: (RollStudent & AttendanceSummary & { statuses: Record<string, string | null> })[];
  table: ReportTable;
}

export interface MonthlyReport {
  kind: 'monthly';
  month: string;
  division: AttendanceDivision;
  subjects: (AttendanceSubject & { held: number; cancelled: number })[];
  students: (RollStudent & {
    subjects: Record<string, AttendanceSummary>;
    overall: AttendanceSummary | null;
  })[];
  show_overall: boolean;
  table: ReportTable;
}

export interface SubjectReport {
  kind: 'subject';
  division: AttendanceDivision;
  subject: AttendanceSubject;
  from: string | null;
  to: string | null;
  lectures_held: number;
  lectures_cancelled: number;
  policy: AttendancePolicy;
  students: (RollStudent & AttendanceSummary)[];
  table: ReportTable;
}

export interface StudentAttendanceSemester {
  id: string;
  number: number;
  course_code: string;
  academic_year: string;
  enrollment_status: string;
  division_code: string;
}

export interface StudentAttendanceEntry {
  session_id: string;
  session_date: string;
  period_no: number;
  session_status: SessionStatus;
  subject_code: string;
  subject_name: string;
  status: AttendanceStatus;
  remarks: string | null;
  marked_by_name: string | null;
  updated_at: string | null;
  corrections: number;
}

export interface StudentAttendanceReport {
  kind: 'student';
  student: { id: string; full_name: string; enrollment_no: string; status: string };
  semesters: StudentAttendanceSemester[];
  semester_id: string | null;
  policy: AttendancePolicy;
  today: string;
  overall: AttendanceSummary | null;
  /** Day counts (A-198); null when the viewer sees only some subjects. */
  days?: { working: number; present: number; absent: number; leave: number } | null;
  subjects: (AttendanceSubject & AttendanceSummary)[];
  history: StudentAttendanceEntry[];
  alert_events: AttendanceAlertEvent[];
  table: ReportTable;
}

export interface ShortageRow extends AttendanceSummary {
  student_id: string;
  division_id: string;
  subject_id: string | null;
  full_name: string | null;
  enrollment_no: string | null;
  division_code: string;
  subject_code: string | null;
  subject_name: string | null;
}

export interface ShortageList {
  policy: AttendancePolicy;
  students: ShortageRow[];
  /** Rows: a student can be short overall and in several subjects. */
  total: number;
  /** Distinct students. */
  student_count: number;
}

export type ReportFormat = 'csv' | 'pdf';

export interface TeacherDashboardAssignment {
  id: string;
  assignment_type: 'subject' | 'class_teacher';
  division_id: string;
  division_name: string;
  division_code: string;
  semester_id: string;
  semester_number: number;
  course_code: string;
  course_name: string;
  academic_year: string;
  subject_id: string | null;
  subject_code: string | null;
  subject_name: string | null;
  student_count: number;
}

export interface TeacherDashboardClass extends TeacherDashboardAssignment {
  status: 'marked' | 'cancelled' | 'not_marked';
  sessions: {
    id: string;
    period_no: number;
    status: SessionStatus;
    present: number;
    marked: number;
  }[];
}

export interface TeacherDashboardUpdate {
  id: string;
  session_date: string;
  period_no: number;
  status: SessionStatus;
  edit_count: number;
  at: string | null;
  kind: 'marked' | 'corrected' | 'cancelled';
  division_code: string;
  subject_code: string;
  subject_name: string;
  by_name: string | null;
}

export interface TeacherDashboardAnnouncement {
  id: string;
  title: string;
  body: string;
  category: string | null;
  priority: 'normal' | 'important' | 'urgent' | string;
  published_at: string | null;
}

export interface TeacherDashboard {
  today: string;
  assignments: TeacherDashboardAssignment[];
  counts: {
    subjects: number;
    divisions: number;
    students: number;
    classes_today: number;
    classes_marked: number;
    short_students: number;
    shortages: number;
  };
  todays_classes: TeacherDashboardClass[];
  shortages: ShortageRow[];
  policy: AttendancePolicy;
  recent_updates: TeacherDashboardUpdate[];
  announcements: TeacherDashboardAnnouncement[];
}
