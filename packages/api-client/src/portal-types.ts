/** Phase 9: parent and student portal home, queries and contact details. */

import type {
  AttendanceSummary,
  StudentAttendanceEntry,
  StudentAttendanceSemester,
} from './attendance-types';
import type { EventItem, FeedItem, PortalFormItem, StudentDocument } from './comms-types';
import type { PublishedResultBrief, UpcomingExamination } from './exam-types';
import type { FeeDisplayStatus, PortalFeeSummary, StudentFeeVisibility } from './fee-types';
import type { InboxNotification } from './admin-types';

export interface PortalStudent {
  id: string;
  full_name: string;
  enrollment_no: string;
  status: string;
  course_name: string;
  course_code: string;
  division_name: string | null;
  semester_number: number | null;
  roll_no: number | null;
  /** The parent's relationship to this student; null for a student's own record. */
  relationship: string | null;
  is_primary: boolean | null;
}

export interface DashboardAttendance {
  semester: StudentAttendanceSemester | null;
  threshold: number;
  overall: AttendanceSummary | null;
  subjects: {
    id: string;
    code: string;
    name: string;
    attended: number;
    counted: number;
    percentage: number | null;
    is_short: boolean;
  }[];
  short_subjects: { code: string; name: string; percentage: number | null }[];
  is_short: boolean;
  recent: StudentAttendanceEntry[];
  today: string;
  /** Day counts (A-198): a day counts once, however many lectures it had. */
  days?: { working: number; present: number; absent: number; leave: number };
}

export interface DashboardFeeItem {
  id: string;
  name: string;
  category: string;
  due_date: string | null;
  display_status: FeeDisplayStatus;
  /** Absent when the college shows students the status only. */
  balance?: number;
}

export type DashboardFees =
  | { visibility: 'hidden' }
  | {
      visibility: Exclude<StudentFeeVisibility, 'hidden'>;
      today: string;
      summary:
        | PortalFeeSummary
        | { overdue_count: number; next_due_date: string | null; all_paid: boolean };
      pending: DashboardFeeItem[];
      recent_payments: {
        id: string;
        fee_name: string;
        receipt_no: string;
        amount: number;
        paid_at: string;
        method: string;
        status: string;
      }[];
    };

export interface DashboardResults {
  latest: PublishedResultBrief | null;
  published_count: number;
  upcoming: Pick<
    UpcomingExamination,
    'id' | 'name' | 'exam_type_name' | 'starts_on' | 'ends_on' | 'papers'
  >[];
  progress: {
    average_percentage: number | null;
    passed_count: number;
    failed_count: number;
    trend: {
      examination_id: string;
      examination_name: string;
      percentage: number;
      result: string;
    }[];
  };
}

export interface DashboardDeadline {
  kind: 'fee' | 'form' | 'exam' | 'event';
  id: string;
  title: string;
  date: string;
  overdue: boolean;
}

export interface DashboardStudent {
  profile: PortalStudent;
  attendance: DashboardAttendance;
  fees: DashboardFees;
  results: DashboardResults;
  forms: {
    summary: { to_do: number; overdue: number; waiting_review: number; approved: number };
    pending: PortalFormItem[];
  };
  documents: {
    total: number;
    pending: number;
    verified: number;
    rejected: number;
    recent: StudentDocument[];
  };
  deadlines: DashboardDeadline[];
}

export interface PortalDashboard {
  viewer: { role: 'PARENT' | 'STUDENT'; full_name: string };
  students: PortalStudent[];
  selected_student_id: string | null;
  announcements: { items: FeedItem[]; unread: number };
  events: EventItem[];
  notifications: { items: InboxNotification[]; unread: number };
  student: DashboardStudent | null;
}

// ------------------------------------------------------------------ contact details

export interface ContactRequest {
  id: string;
  field: 'email';
  new_value: string;
  note: string | null;
  status: 'pending';
  created_at: string;
}

export interface ContactDecision {
  id: string;
  field: 'email';
  new_value: string;
  status: 'approved' | 'rejected';
  decision_note: string | null;
  decided_at: string;
}

export interface ParentDetails {
  id: string;
  full_name: string;
  email: string | null;
  phone: string;
  whatsapp_phone: string | null;
  preferred_language: string | null;
}

export interface StudentDetails {
  id: string;
  full_name: string;
  enrollment_no: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  date_of_birth: string | null;
  gender: string | null;
  admission_year: number | null;
  status: string;
  course_name: string;
  course_code: string;
  division_name: string | null;
  semester_number: number | null;
  roll_no: number | null;
  academic_year: string | null;
}

export type CorrectionField = 'full_name' | 'date_of_birth' | 'email';

/** A student's request to the office to correct their details (S-56, A-204). */
export interface CorrectionRequest {
  id: string;
  field: CorrectionField;
  field_label: string;
  old_value: string | null;
  new_value: string;
  note: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
}

export type PortalProfile = (
  | { kind: 'parent'; details: ParentDetails; editable: ('phone' | 'whatsapp_phone')[] }
  | {
      kind: 'student';
      details: StudentDetails;
      editable: ('phone' | 'address')[];
      correctable?: { value: CorrectionField; label: string }[];
      corrections?: CorrectionRequest[];
    }
) & {
  email_request: ContactRequest | null;
  last_decision: ContactDecision | null;
  /** Set after an update that changed the WhatsApp number. */
  whatsapp_needs_consent?: boolean;
};

export interface ProfileUpdate {
  phone?: string;
  whatsapp_phone?: string | null;
  address?: string | null;
}

export interface ContactChangeRow {
  id: string;
  field: 'email' | CorrectionField;
  field_label?: string;
  /** Who asked: a guardian (email) or a student (name, date of birth, email). */
  requester_kind?: 'parent' | 'student';
  student_id?: string | null;
  student_name?: string | null;
  enrollment_no?: string | null;
  old_value: string | null;
  new_value: string;
  note: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  decided_by_name: string | null;
  parent_id: string | null;
  parent_name: string | null;
  phone: string | null;
  children: string | null;
}

// ------------------------------------------------------------------ queries

export type QueryCategory =
  | 'academic'
  | 'attendance'
  | 'fee'
  | 'exam'
  | 'admission'
  | 'documents'
  | 'technical'
  | 'general'
  | 'complaint'
  | 'suggestion';
export type QueryStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type QueryPriority = 'low' | 'normal' | 'high';

export interface PortalQuery {
  id: string;
  category: QueryCategory;
  category_label: string;
  subject: string;
  message: string;
  priority: QueryPriority;
  status: QueryStatus;
  response: string | null;
  responded_at: string | null;
  responded_by_name: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  submitted_by_name: string;
  submitted_by_role: string;
  student_id: string | null;
  student_name: string | null;
  enrollment_no: string | null;
  relationship: string | null;
  /** The spec's word for the status: Submitted, In progress, Answered, Closed (A-204). */
  status_label?: string;
  /** Every reply and status change in order (Phase 10). Only on a single query. */
  history?: QueryEvent[];
  /** Files the sender added (Phase 8). Only on a single query. */
  attachments?: QueryAttachment[];
  can_follow_up?: boolean;
  can_attach?: boolean;
}

export interface QueryAttachment {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export type QueryEventKind =
  | 'submitted'
  | 'reply'
  | 'follow_up'
  | 'note'
  | 'assigned'
  | 'unassigned'
  | 'status'
  | 'closed'
  | 'reopened';

/** One entry of a query's history. Families never receive notes or assignments. */
export interface QueryEvent {
  id: string;
  kind: QueryEventKind;
  body: string | null;
  from_status: QueryStatus | null;
  to_status: QueryStatus | null;
  created_at: string;
  actor_name: string | null;
  /** Staff only. */
  actor_role?: string | null;
  assigned_to?: string | null;
  assigned_to_name?: string | null;
}

export interface PortalQueries {
  queries: PortalQuery[];
  categories: { value: QueryCategory; label: string }[];
}

export interface QueryInput {
  category: QueryCategory;
  subject: string;
  message: string;
  student_id?: string | null;
}

export interface StaffQuery extends PortalQuery {
  submitted_by: string;
  assigned_to: string | null;
  assigned_to_name: string | null;
  assigned_at: string | null;
}

export interface StaffQueryDetail extends StaffQuery {
  can_assign: boolean;
  can_respond: boolean;
  /** Office only: the student's guardians to call back. */
  guardians?: { full_name: string; relationship: string; phone: string; email: string | null }[];
}

export interface StaffQueryOptions {
  /** Active teachers and administrators of the college who can answer a query. */
  assignees: {
    profile_id: string;
    full_name: string;
    role: 'TEACHER' | 'COLLEGE_ADMIN';
    employee_no: string | null;
  }[];
  categories: { value: QueryCategory; label: string }[];
  statuses: QueryStatus[];
  priorities: QueryPriority[];
}

export interface StaffQueryQuery {
  status?: QueryStatus | 'active';
  category?: QueryCategory;
  assigned?: 'me' | 'unassigned' | 'assigned';
  q?: string;
  page?: number;
  page_size?: number;
}
