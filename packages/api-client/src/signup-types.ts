/** Self sign-up, parent link codes, the approval queues (ADR-055) and email
 * verification with the admin Accounts page (design v3). */
import type { CurrentUser, SignInApp } from './types';

export type SignupRole = 'student' | 'parent' | 'teacher';
export type GuardianRelationship =
  'father' | 'mother' | 'guardian' | 'grandparent' | 'sibling' | 'other';

export interface SignupCollege {
  id: string;
  name: string;
  departments: { id: string; name: string }[];
}

/** A child named on the parent's form: by admission number or by the child's 6-digit code. */
export interface SignupChild {
  admission_no?: string;
  code?: string;
  relationship: GuardianRelationship;
}

export interface SignupApplication {
  college_id: string;
  role: SignupRole;
  full_name: string;
  email: string;
  phone: string;
  password: string;
  /** Student (admission number) */
  enrollment_no?: string;
  date_of_birth?: string;
  /** Teacher */
  employee_no?: string;
  department_id?: string;
  designation?: string;
  qualification?: string;
  /** Parent */
  occupation?: string;
  preferred_language?: 'en' | 'mr' | 'hi';
  children?: SignupChild[];
  /** Where the person will use it: portal (students, parents), staff (teachers) or mobile. */
  app?: SignInApp;
}

/** After the form: the account exists and the person is signed in ("Account Created
 * Successfully!"). If the sign-in service refuses unverified emails (register A-176), no
 * session: the verification link was emailed instead. */
export type SignupCreated =
  | { message: string; user: CurrentUser; email_verification_required?: false }
  | { message: string; email: string; user?: undefined; email_verification_required: true };

/** Email verification as Supabase Auth reports it (Account Settings). */
export interface EmailStatus {
  email: string;
  verified: boolean;
  verified_at: string | null;
  pending_email: string | null;
}

export interface EmailLinkResult {
  status: 'verified' | 'waiting';
  message: string;
  email?: string;
  verified?: boolean;
  verified_at?: string | null;
  pending_email?: string | null;
}

export interface ResetPasswordResult {
  message: string;
}

/** "Parent / Guardian Access" (S-63..S-68): the code works until expires_at. */
export interface StudentLinkCode {
  /** null once expired (make a new one). */
  code: string | null;
  status: 'active' | 'expired';
  expires_at: string;
  updated_at: string;
  /** The college's validity, in hours. */
  valid_hours: number;
  /** New codes the student can still make in the current 24 hours. */
  generations_left: number;
  linked_guardians: number;
  max_guardians: number;
}

export type GuardianRemovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** A guardian linked to the signed-in student (S-70). */
export interface LinkedGuardian {
  parent_id: string;
  name: string;
  relationship: GuardianRelationship;
  is_primary: boolean;
  receives_notifications: boolean;
  linked_at: string;
  has_login: boolean;
  removal_request_id: string | null;
  removal_requested_at: string | null;
}

export interface GuardianRemovalRequest {
  id: string;
  parent_id: string;
  name: string;
  reason: string | null;
  status: GuardianRemovalStatus;
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
}

export interface MyGuardians {
  guardians: LinkedGuardian[];
  removal_requests: GuardianRemovalRequest[];
}

/** The office's queue of removal requests. */
export interface GuardianRemovalRow {
  id: string;
  status: GuardianRemovalStatus;
  reason: string | null;
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  decided_by_name: string | null;
  student_id: string;
  student_name: string;
  enrollment_no: string;
  parent_id: string;
  parent_name: string;
  relationship: GuardianRelationship | null;
  still_linked: boolean;
}

export type LinkRequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export interface MyLinkRequest {
  id: string;
  relationship: GuardianRelationship;
  status: LinkRequestStatus;
  created_at: string;
  reviewed_at: string | null;
  review_note: string | null;
  /** Only once the link is approved. */
  student_name: string | null;
  student_id: string | null;
}

export type SignupRequestStatus = 'pending' | 'approved' | 'rejected' | 'needs_info';

export interface SignupStudentMatch {
  id: string;
  full_name: string;
  enrollment_no: string;
  date_of_birth: string | null;
  date_of_birth_matches: boolean | null;
  /** The name on the form names the same person as the record. */
  name_matches: boolean;
  status: string;
  has_login: boolean;
  course_name: string;
}

export interface SignupParentMatch {
  id: string;
  full_name: string;
  email: string | null;
  phone: string;
  child_count: number;
}

export interface SignupRequest {
  id: string;
  role: 'STUDENT' | 'PARENT' | 'TEACHER';
  email: string;
  full_name: string;
  phone: string | null;
  details: {
    enrollment_no?: string;
    date_of_birth?: string;
    employee_no?: string;
    department_id?: string;
    designation?: string;
    qualification?: string;
    occupation?: string;
    preferred_language?: string;
  };
  status: SignupRequestStatus;
  /** Approved before design v3 because the details matched (no person decided). */
  auto_approved: boolean;
  email_verified: boolean;
  email_verified_at: string | null;
  created_at: string;
  reviewed_at: string | null;
  review_note: string | null;
  /** The applicant's answer after "Ask for more information". */
  applicant_reply?: string | null;
  replied_at?: string | null;
  reviewed_by_name: string | null;
  profile_id: string;
  student_id: string | null;
  parent_id: string | null;
  teacher_id: string | null;
  pending_links: number;
  student_matches?: SignupStudentMatch[];
  parent_matches?: SignupParentMatch[];
  department_name?: string | null;
  employee_no_taken?: boolean;
}

export interface SignupApproval {
  /** Student: an existing record, or none to create one with `course_id` and `enrollment_no`. */
  student_id?: string;
  course_id?: string;
  enrollment_no?: string;
  date_of_birth?: string;
  parent_id?: string;
  employee_no?: string;
  department_id?: string;
  designation?: string;
  qualification?: string;
}

export interface SignupSummary {
  accounts: number;
  accounts_ready: number;
  links: number;
}

export interface LinkRequest {
  id: string;
  relationship: GuardianRelationship;
  /** How the parent named the child: the child's own code, or only the admission number. */
  method: 'code' | 'admission_no';
  status: LinkRequestStatus;
  created_at: string;
  reviewed_at: string | null;
  review_note: string | null;
  reviewed_by_name: string | null;
  parent_profile_id: string;
  parent_name: string;
  parent_email: string;
  parent_phone: string | null;
  parent_account_status: string;
  parent_id: string | null;
  student_id: string;
  student_name: string;
  enrollment_no: string;
  course_name: string;
  guardian_count: number;
  max_guardians: number;
}

export interface SignupSettings {
  signup_enabled: boolean;
  /** Automatic email verification reminders (off until an admin turns them on). */
  verification_auto_reminders: boolean;
  verification_first_after_hours: number;
  verification_second_after_hours: number;
  verification_final_after_hours: number;
  /** No second reminder to the same person within this many hours. */
  verification_cooldown_hours: number;
  /** At most this many reminders per account. */
  verification_max_reminders: number;
  /** How long a student's parent link code works (1-168 hours). */
  link_code_hours: number;
}

export type IdentityStatus = 'verified' | 'pending' | 'rejected' | 'not_needed';
export type ApprovalStatus = SignupRequestStatus | 'not_needed';

/** One row of the admin Accounts page: four separate statuses. */
export interface AccountRow {
  id: string;
  full_name: string;
  role: 'STUDENT' | 'PARENT' | 'TEACHER' | 'COLLEGE_ADMIN';
  email: string;
  phone: string | null;
  status: 'invited' | 'active' | 'disabled' | 'pending' | 'rejected';
  institution_id: string | null;
  institution_name: string | null;
  email_verified: boolean;
  email_verified_at: string | null;
  pending_email: string | null;
  identity_status: IdentityStatus;
  approval_status: ApprovalStatus;
  created_at: string;
  last_login_at: string | null;
  student_id_no: string | null;
  employee_no: string | null;
  reminders_sent: number;
  last_reminder_at: string | null;
  /** The newest reminder was accepted by the email service (false = offer Retry). */
  last_reminder_ok: boolean | null;
}

// A type (not an interface) so it fits the client's query-string helper.
export type AccountFilters = {
  role?: 'student' | 'parent' | 'teacher';
  email?: 'verified' | 'unverified';
  approval?: SignupRequestStatus;
  status?: AccountRow['status'];
  q?: string;
  since?: string;
  until?: string;
  institution_id?: string;
  page?: number;
  page_size?: number;
};

export interface AccountCounts {
  total: number;
  verified: number;
  unverified: number;
  pending_approval: number;
  active: number;
}

export interface VerificationSummary extends AccountCounts {
  by_role: { student: AccountCounts; parent: AccountCounts; teacher: AccountCounts };
}

export interface ReminderEntry {
  id: string;
  user_id: string;
  email: string;
  reminder_type: 'manual' | 'auto_first' | 'auto_second' | 'auto_final';
  provider_accepted: boolean;
  delivery_status: 'unknown' | 'sent' | 'failed';
  failure_reason: string | null;
  sent_at: string;
  sent_by_name: string;
}

export interface ReminderHistory {
  user_id: string;
  email: string;
  email_verified: boolean;
  reminders: ReminderEntry[];
  reminder_count: number;
}

export interface ReminderResult extends Omit<ReminderEntry, 'user_id' | 'email' | 'sent_by_name'> {
  message: string;
}

/** A student chooses their class; an admin confirms (A-195). */
export interface ClassChoiceSemester {
  id: string;
  name: string;
  number: number;
  divisions: { id: string; name: string }[];
}

export interface MyClassRequest {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  semester: string;
  division: string;
  roll_no: number;
  created_at: string;
  review_note: string | null;
}

export interface MyClass {
  /** enrolled: in a class; requested: waiting for the college; verify_email: verify
   * first; choose: may ask for a class now. */
  state: 'enrolled' | 'requested' | 'verify_email' | 'choose';
  current_class: { semester: string; division: string; roll_no: number } | null;
  request: MyClassRequest | null;
  semesters: ClassChoiceSemester[];
}

export interface ClassChoice {
  semester_id: string;
  division_id: string;
  roll_no: number;
}

export interface ClassRequest {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  roll_no: number;
  created_at: string;
  reviewed_at: string | null;
  review_note: string | null;
  semester_id: string;
  division_id: string;
  semester: string;
  division: string;
  student_id: string;
  full_name: string;
  enrollment_no: string;
  course_id: string;
  course: string;
  reviewed_by_name: string | null;
}
