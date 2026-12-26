/** Types for the administration endpoints (/api/v1/admin/*). */
import type { Permission, Role } from './types';

export type AccountStatus = 'invited' | 'active' | 'disabled';
export type StudentStatus = 'active' | 'inactive' | 'suspended' | 'graduated' | 'dropped';
export type Relationship = 'father' | 'mother' | 'guardian' | 'grandparent' | 'sibling' | 'other';

/** Query for list endpoints: search, sort ("name" / "-name") and paging. */
export interface ListQuery {
  q?: string;
  sort?: string;
  page?: number;
  page_size?: number;
  [filter: string]: string | number | undefined;
}

// --------------------------------------------------------------- dashboard

export interface DashboardStats {
  generated_at: string;
  timezone: string;
  today: string;
  settings: {
    attendance_threshold: number;
    fee_reminder_days: number;
    exam_lookahead_days: number;
  };
  people: {
    students: number;
    students_inactive: number;
    teachers: number;
    parents: number;
    parents_with_login: number;
    departments: number;
  };
  attendance_today: {
    sessions: number;
    marked: number;
    present: number;
    absent: number;
    percentage: number | null;
  };
  low_attendance: { students: number; students_with_attendance: number };
  fees: {
    pending_count: number;
    pending_amount: number;
    overdue_count: number;
    upcoming_count: number;
    upcoming: {
      /** Null for a fee added for one student rather than from a structure. */
      fee_structure_id: string | null;
      name: string;
      due_date: string;
      students: number;
      outstanding: number;
    }[];
  };
  examinations: {
    upcoming_count: number;
    upcoming: {
      id: string;
      name: string;
      exam_type: string;
      exam_type_name: string;
      starts_on: string;
      ends_on: string | null;
      status: string;
      semester_number: number;
      course_code: string;
    }[];
  };
  forms: { incomplete: number; overdue: number };
  notifications: { total: number; failed: number; pending: number; failed_attempts: number };
  attendance_trend: { date: string; marked: number; present: number }[];
}

// ------------------------------------------------------------- institution

export interface SettingDefinition {
  key: string;
  kind: 'int' | 'bool' | 'choice';
  label: string;
  default: number | boolean | string;
  minimum: number | null;
  maximum: number | null;
  choices: string[];
  /** Plain-language label per choice value. */
  choice_labels?: Record<string, string>;
}

export type InstitutionSettings = Record<string, number | boolean | string>;

export interface InstitutionDetail {
  id: string;
  name: string;
  code: string;
  address: string | null;
  city: string | null;
  state: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  timezone: string;
  status: 'active' | 'inactive';
  student_count: number;
  teacher_count: number;
  /** Active and invited administrators. */
  admin_count?: number;
  settings: InstitutionSettings;
  settings_schema?: SettingDefinition[];
}

// ----------------------------------------- college administrators (super admin)

export interface CollegeAdministrator {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  designation: string | null;
  status: 'invited' | 'active' | 'disabled';
  disabled_reason: string | null;
  last_login_at: string | null;
  created_at: string;
  removed_at: string | null;
  institution_id: string;
  institution_name: string;
  institution_code: string;
  /** Student queries assigned to them that are not closed. */
  open_queries: number;
  /** Other active or invited administrators of the same college. */
  other_admins: number;
  /** Present after a save that emailed a link to choose a password. */
  invite_sent?: boolean;
}

export interface AdministratorInput {
  /** Only when adding. */
  institution_id?: string;
  full_name?: string;
  email?: string;
  phone?: string | null;
  designation?: string | null;
}

// --------------------------------------------------------------- academics

export type AcademicResource =
  'departments' | 'courses' | 'academic-years' | 'semesters' | 'divisions' | 'subjects';

/** Rows differ per resource; every row has an id and timestamps. */
export interface AcademicRecord {
  id: string;
  created_at: string;
  updated_at: string;
  [field: string]: string | number | boolean | null;
}

export interface AcademicOptions {
  departments: { id: string; name: string; code: string }[];
  courses: {
    id: string;
    name: string;
    code: string;
    duration_semesters: number;
    department_id: string;
  }[];
  academic_years: {
    id: string;
    label: string;
    is_current: boolean;
    starts_on: string;
    ends_on: string;
  }[];
  semesters: {
    id: string;
    number: number;
    name: string;
    is_current: boolean;
    course_id: string;
    academic_year_id: string;
    academic_year: string;
    course_code: string;
  }[];
  divisions: {
    id: string;
    name: string;
    code: string;
    semester_id: string;
    course_id: string;
    semester_number: number;
    academic_year: string;
  }[];
  subjects: {
    id: string;
    code: string;
    name: string;
    course_id: string;
    semester_number: number;
    subject_type: string;
  }[];
}

// ---------------------------------------------------------------- teachers

export interface TeacherSummary {
  id: string;
  employee_no: string;
  designation: string | null;
  qualification: string | null;
  joined_on: string | null;
  status: 'active' | 'inactive';
  department_id: string | null;
  department_name: string | null;
  profile_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  account_status: AccountStatus;
  last_login_at: string | null;
  created_at: string;
  assignment_count: number;
}

export interface Assignment {
  id: string;
  assignment_type: 'subject' | 'class_teacher';
  is_active: boolean;
  starts_on: string | null;
  ends_on: string | null;
  created_at: string;
  teacher_id: string;
  teacher_name: string;
  employee_no: string;
  division_id: string;
  division_name: string;
  division_code: string;
  semester_id: string;
  semester_number: number;
  course_name: string;
  academic_year: string;
  subject_id: string | null;
  subject_code: string | null;
  subject_name: string | null;
}

export interface TeacherDetail extends TeacherSummary {
  assignments: Assignment[];
  granted_permissions: Permission[];
  invite_sent?: boolean;
}

export interface TeacherInput {
  full_name?: string;
  email?: string;
  phone?: string | null;
  employee_no?: string;
  department_id?: string | null;
  designation?: string | null;
  qualification?: string | null;
  joined_on?: string | null;
}

export interface AssignmentInput {
  teacher_id: string;
  division_id: string;
  assignment_type: 'subject' | 'class_teacher';
  subject_id?: string | null;
  starts_on?: string | null;
}

// ---------------------------------------------------------------- students

export interface StudentInput {
  enrollment_no?: string;
  full_name?: string;
  course_id?: string;
  date_of_birth?: string | null;
  gender?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  admission_year?: number | string | null;
  admitted_on?: string | null;
  enrollment?: { semester_id: string; division_id: string; roll_no: number | string };
  create_login?: boolean;
  confirm_duplicate?: boolean;
}

export interface DuplicateMatch {
  id: string;
  enrollment_no?: string;
  full_name: string;
  date_of_birth?: string | null;
  status?: string;
  phone?: string;
  email?: string | null;
}

export interface StudentHistory {
  semesters: {
    enrollment_id: string;
    status: string;
    roll_no: number;
    enrolled_on: string;
    semester_id: string;
    semester_number: number;
    academic_year: string;
    division_name: string;
    division_code: string;
    sessions: number;
    attended: number;
    absent: number;
    approved_leave: number;
    attendance_percentage: number | null;
    is_short: boolean;
  }[];
  marks: {
    examination_id: string;
    examination_name: string;
    exam_type: string;
    exam_type_name: string;
    status: string;
    semester_id: string;
    subject_code: string;
    subject_name: string;
    max_marks: number;
    passing_marks: number;
    internal_marks: number | null;
    external_marks: number | null;
    internal_absent: boolean;
    external_absent: boolean;
    marks_obtained: number | null;
    is_absent: boolean;
    published_at: string | null;
  }[];
  fees: {
    id: string;
    name: string;
    category: string;
    amount_due: number;
    concession: number;
    waived_amount: number;
    late_fee_total: number;
    amount_paid: number;
    pending_clearance: number;
    /** Server-computed: assigned + late fee − adjustments − verified payments. */
    balance: number;
    due_date: string | null;
    status: 'unpaid' | 'partial' | 'paid' | 'waived';
    is_overdue: boolean | null;
    academic_year: string;
  }[];
  reports: {
    id: string;
    report_type: string;
    percentage: number | null;
    grade: string | null;
    result: string | null;
    attendance_percentage: number | null;
    published_at: string | null;
    generated_at: string;
    semester_number: number;
  }[];
  forms: {
    id: string;
    title: string;
    due_at: string | null;
    status: string;
    submitted_at: string | null;
  }[];
}

export interface GuardianLinkInput {
  parent_id?: string;
  relationship?: Relationship;
  is_primary?: boolean;
  receives_notifications?: boolean;
}

// ----------------------------------------------------------------- parents

export interface ParentSummary {
  id: string;
  full_name: string;
  email: string | null;
  phone: string;
  whatsapp_phone: string | null;
  occupation: string | null;
  preferred_language: 'en' | 'mr' | 'hi';
  created_at: string;
  profile_id: string | null;
  account_status: AccountStatus | null;
  last_login_at: string | null;
  child_count: number;
}

export interface ParentDetail extends ParentSummary {
  children: {
    id: string;
    full_name: string;
    enrollment_no: string;
    status: string;
    relationship: Relationship;
    is_primary: boolean;
    receives_notifications: boolean;
    course_name: string;
    division_name: string | null;
    semester_number: number | null;
  }[];
  invite_sent?: boolean;
}

export interface ParentInput {
  full_name?: string;
  phone?: string;
  email?: string | null;
  whatsapp_phone?: string | null;
  occupation?: string | null;
  preferred_language?: 'en' | 'mr' | 'hi';
  create_login?: boolean;
  confirm_duplicate?: boolean;
  link?: { student_id: string; relationship: Relationship; is_primary?: boolean };
}

// ------------------------------------------------------------------ import

export interface ImportIssue {
  row: number;
  column: string;
  message: string;
}

export interface ImportReport {
  file_name: string;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  missing_columns: string[];
  unknown_columns: string[];
  errors: ImportIssue[];
  warnings: { row: number; message: string; matches: DuplicateMatch[] }[];
  preview: {
    row: number;
    enrollment_no: string | null;
    full_name: string | null;
    course_code: string | null;
    division_code: string | null;
    roll_no: number | null;
    guardian_name: string | null;
    valid: boolean;
  }[];
  columns: { name: string; required: boolean; help: string }[];
}

export interface ImportResult {
  file_name: string;
  mode: 'all_or_nothing' | 'valid_only';
  total_rows: number;
  imported: number;
  skipped: number;
  enrolled: number;
  parents_created: number;
  guardians_linked: number;
  errors: ImportIssue[];
}

// ---------------------------------------------------------- roles & audit

export interface RolesMatrix {
  roles: { role: Role; label: string; permissions: Permission[]; grantable: Permission[] }[];
  permissions: { permission: Permission; description: string }[];
}

export interface PermissionGrants {
  profile_id: string;
  role: Role;
  granted: Permission[];
  grantable: Permission[];
}

export interface AuditEntry {
  id: string;
  occurred_at: string;
  action: string;
  outcome: 'success' | 'denied' | 'failure';
  entity_type: string | null;
  entity_id: string | null;
  actor_role: Role | null;
  ip_address: string | null;
  user_agent: string | null;
  metadata: Record<string, unknown>;
  request_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
}

export interface SearchHit {
  id: string;
  title: string;
  subtitle: string | null;
  status: string | null;
}

export interface SearchResults {
  students: SearchHit[];
  teachers: SearchHit[];
  parents: SearchHit[];
}

export interface InboxNotification {
  id: string;
  title: string;
  body: string;
  category: string;
  priority: 'normal' | 'important' | 'urgent';
  created_at: string;
  read_at: string | null;
  /** The student the message is about, if any. */
  student_id?: string | null;
  student_name?: string | null;
  /** Portal path to open, when the message points somewhere specific. */
  link?: string | null;
  /** The spec's inbox category (A-202). */
  inbox_category?: InboxCategory;
  /** Who sent it: a staff member, or the college for automatic messages. */
  sender?: string;
  automatic?: boolean;
  /** Files on the notice the message came from (open the link to see them). */
  attachment_count?: number;
  archived_at?: string | null;
}

export type InboxCategory =
  'general' | 'academic' | 'attendance' | 'fees' | 'exam' | 'events' | 'account' | 'important';

export interface GuardianLink {
  student_id: string;
  parent_id: string;
}
