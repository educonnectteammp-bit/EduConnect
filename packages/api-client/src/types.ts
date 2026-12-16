/** Response envelope used by every EduConnect API endpoint (backend/utils/responses.py). */
export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
  request_id: string | null;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiFailure {
  success: false;
  error: ApiErrorBody;
  request_id: string | null;
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

/** GET /api/v1/health */
export interface HealthStatus {
  status: 'ok';
  service: string;
  version: string;
  environment: 'development' | 'production' | 'testing';
  api_version: string;
  time: string;
}

export type CheckState = 'ok' | 'not_configured' | 'unavailable' | 'error';

export interface DependencyCheck {
  status: CheckState;
  [detail: string]: unknown;
}

/** GET /api/v1/health/ready (200 when ready, 503 with the same report when not). */
export interface ReadinessReport {
  status: 'ready' | 'not_ready';
  checks: Record<string, DependencyCheck>;
}

// ------------------------------------------------------------------ identity

export type Role = 'SUPER_ADMIN' | 'COLLEGE_ADMIN' | 'TEACHER' | 'STUDENT' | 'PARENT';
export type SignInApp = 'staff' | 'portal' | 'mobile';

/** Permission names (backend/services/permissions.py). */
export type Permission =
  | 'institutions.read'
  | 'institutions.manage'
  | 'users.read'
  | 'users.manage'
  | 'users.manage_admins'
  | 'academics.read'
  | 'academics.manage'
  | 'students.read'
  | 'students.manage'
  | 'teachers.read'
  | 'teachers.manage'
  | 'parents.read'
  | 'parents.manage'
  | 'attendance.read'
  | 'attendance.mark'
  | 'attendance.correct'
  | 'marks.read'
  | 'marks.enter'
  | 'marks.publish'
  | 'exams.manage'
  | 'fees.read'
  | 'fees.manage'
  | 'fees.adjust'
  | 'forms.read'
  | 'forms.manage'
  | 'forms.submit'
  | 'announcements.read'
  | 'announcements.manage'
  | 'notifications.read'
  | 'notifications.manage'
  | 'feedback.create'
  | 'feedback.read'
  | 'feedback.respond'
  | 'audit.read'
  | 'reports.read'
  | 'signups.approve'
  | 'ai.manage';

export interface InstitutionRef {
  id: string;
  name: string;
  code: string;
}

/** GET /me and the `user` of a login response. */
export interface CurrentUser {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: Role;
  status: 'invited' | 'active' | 'disabled' | 'pending' | 'rejected';
  last_login_at: string | null;
  institution: InstitutionRef | null;
  teacher_id: string | null;
  student_id: string | null;
  parent_id: string | null;
  permissions: Permission[];
  session_id?: string;
  /** Email verification (Supabase Auth is the source of truth; design v3). */
  email_verified: boolean;
  email_verified_at: string | null;
  /** A new email address waiting for its confirmation link. */
  pending_email: string | null;
  /** Waiting for the college's approval: only profile, settings and link requests work. */
  limited: boolean;
  /** The latest self sign-up request, if the account was made that way. */
  signup: {
    status: 'pending' | 'approved' | 'rejected' | 'needs_info';
    /** The college's question or decision note. */
    note: string | null;
    created_at: string;
    /** Admission number the applicant gave, if any. */
    enrollment_no?: string | null;
    /** The applicant's answer to the college's question (Phase 2). */
    reply?: string | null;
    replied_at?: string | null;
    /** How to reach the college office (only what the college has filled in). */
    college_contact?: { phone?: string; email?: string; address?: string; website?: string };
  } | null;
}

export interface LoginResult {
  access_token: string;
  refresh_token: string;
  token_type: 'bearer';
  expires_in: number;
  expires_at: number;
  user: CurrentUser;
}

export interface SessionInfo {
  id: string;
  app: SignInApp;
  ip_address: string | null;
  user_agent: string | null;
  /** Plain words from the server (S-72): the phone's model or "Windows computer". */
  device_name?: string;
  device_type?: 'phone' | 'tablet' | 'computer' | 'unknown';
  /** "Chrome browser", "EduConnect app". */
  client?: string;
  created_at: string;
  last_seen_at: string;
  current: boolean;
}

// ---------------------------------------------------------------- directory

export interface Page<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}

export interface UserSummary {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: Role;
  status: 'invited' | 'active' | 'disabled';
  disabled_at: string | null;
  disabled_reason: string | null;
  last_login_at: string | null;
  created_at: string;
  institution_id: string | null;
  institution_name: string | null;
}

export interface Institution {
  id: string;
  name: string;
  code: string;
  city: string | null;
  state: string | null;
  timezone: string;
  status: 'active' | 'inactive';
}

export interface StudentSummary {
  id: string;
  enrollment_no: string;
  full_name: string;
  status: string;
  institution_id: string;
  course_id: string;
  course_name: string;
  roll_no: number | null;
  division_id: string | null;
  division_name: string | null;
  semester_number: number | null;
  email: string | null;
  has_portal_access: boolean;
}

export interface Enrollment {
  id: string;
  roll_no: number;
  status: string;
  enrolled_on: string;
  division_id: string;
  division_name: string;
  semester_number: number;
  semester_name: string;
  academic_year: string;
}

export interface Guardian {
  id: string;
  full_name: string;
  phone: string;
  email: string | null;
  relationship: string;
  is_primary: boolean;
  receives_notifications: boolean;
}

export interface StudentDetail {
  id: string;
  enrollment_no: string;
  full_name: string;
  date_of_birth: string | null;
  gender: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  status: string;
  admission_year: number | null;
  institution_id: string;
  course: InstitutionRef;
  has_portal_access: boolean;
  enrollments: Enrollment[];
  /** Absent for teachers (guardian contacts are not in their scope). */
  guardians?: Guardian[];
}

export interface RosterEntry {
  id: string;
  roll_no: number;
  full_name: string;
  enrollment_no: string;
  status: string;
}

export interface DivisionRoster {
  id: string;
  name: string;
  code: string;
  semester_number: number;
  course_name: string;
  academic_year: string;
  students: RosterEntry[];
}

export interface TeacherAssignment {
  id: string;
  assignment_type: 'subject' | 'class_teacher';
  division_id: string;
  division_name: string;
  semester_number: number;
  course_name: string;
  academic_year: string;
  subject_id: string | null;
  subject_code: string | null;
  subject_name: string | null;
  student_count: number;
}

export interface ChildSummary {
  id: string;
  full_name: string;
  enrollment_no: string;
  status: string;
  relationship: string;
  is_primary: boolean;
  course_name: string;
  division_name: string | null;
  semester_number: number | null;
  roll_no: number | null;
}
