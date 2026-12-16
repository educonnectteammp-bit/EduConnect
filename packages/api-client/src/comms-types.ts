/**
 * Forms, documents, announcements and events (Phase 7). Shapes mirror
 * backend/services/form_service.py, form_portal_service.py, document_service.py
 * and announcement_service.py. Timestamps are ISO strings in UTC.
 */

import type { Role } from './types';

// ------------------------------------------------------------------ audience

export type TargetType =
  'institution' | 'department' | 'course' | 'semester' | 'division' | 'student';

export interface TargetInput {
  target_type: TargetType;
  target_id?: string | null;
}

export interface Target {
  target_type: TargetType;
  target_id: string | null;
  label: string;
  /** Announcements only: who in the group reads it. */
  audiences?: string[];
}

export interface TargetOptions {
  target_types: TargetType[];
  departments: { id: string; name: string; code: string }[];
  courses: { id: string; name: string; code: string; department_id: string }[];
  semesters: {
    id: string;
    number: number;
    name: string;
    is_current: boolean;
    course_id: string;
    course_code: string;
    academic_year: string;
  }[];
  divisions: {
    id: string;
    code: string;
    name: string;
    semester_number: number;
    course_code: string;
    is_current?: boolean;
  }[];
  /** Teachers: students of their divisions. Administrators search students instead. */
  students: { id: string; full_name: string; enrollment_no: string; division_code: string }[];
}

// ------------------------------------------------------------------ forms

export type FormStatus = 'draft' | 'published' | 'closed' | 'archived';
export type FormType = 'document_upload' | 'information' | 'consent' | 'survey';
export type FieldType =
  'text' | 'textarea' | 'number' | 'date' | 'select' | 'radio' | 'checkbox' | 'email' | 'phone';
/** The spec's status words for families (S-50, A-203). */
export type FormDisplayStatus =
  | 'not_started'
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'changes_requested';
export type AssignmentStatus =
  'pending' | 'submitted' | 'approved' | 'rejected' | 'resubmission_requested';

export interface FormField {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  help?: string;
  options?: string[];
  max_length?: number;
  min?: number;
  max?: number;
}

/** A question as the editor sends it: the key is derived from the label when blank. */
export type FormFieldInput = Omit<FormField, 'key'> & { key?: string };

export interface RequiredDocument {
  key: string;
  label: string;
  required: boolean;
  help?: string;
}

export type RequiredDocumentInput = Omit<RequiredDocument, 'key'> & { key?: string };

export interface FormSummary {
  id: string;
  title: string;
  description: string | null;
  form_type: FormType;
  opens_at: string | null;
  due_at: string | null;
  status: FormStatus;
  allow_resubmission: boolean;
  published_at: string | null;
  closed_at: string | null;
  archived_at: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_by_role: Role | null;
  created_at: string;
  updated_at: string;
  can_manage: boolean;
  is_open: boolean;
  is_overdue: boolean;
  /** Present only for forms the caller manages. */
  assigned?: number;
  to_review?: number;
  incomplete?: number;
  approved?: number;
}

export interface FormCounts {
  total: number;
  pending: number;
  submitted: number;
  approved: number;
  rejected: number;
  resubmission_requested: number;
  late: number;
}

export interface FormDetail extends Omit<
  FormSummary,
  'assigned' | 'to_review' | 'incomplete' | 'approved'
> {
  fields: FormField[];
  required_documents: RequiredDocument[];
  targets: Target[];
  counts: FormCounts;
  can_reopen_students: boolean;
  definition_locked: boolean;
  notifications?: { template_code: string; count: number; last_at: string }[];
  /** Returned by publish. */
  published?: SyncResult;
}

export interface FormInput {
  title?: string;
  description?: string | null;
  form_type?: FormType;
  fields?: FormFieldInput[];
  required_documents?: RequiredDocumentInput[];
  opens_at?: string | null;
  due_at?: string | null;
  allow_resubmission?: boolean;
  targets?: TargetInput[];
}

export interface FormOptions extends TargetOptions {
  field_types: FieldType[];
  form_types: FormType[];
}

export interface FormAssignmentRow {
  id: string;
  status: AssignmentStatus;
  is_late: boolean;
  submission_count: number;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  reopened_until: string | null;
  assigned_at: string;
  student_id: string;
  student_name: string;
  enrollment_no: string;
  division_code: string | null;
  roll_no: number | null;
  submitted_by_name: string | null;
  submitted_by_role: Role | null;
  reviewed_by_name: string | null;
  document_count: number;
}

export interface FormAssignmentQuery {
  status?: AssignmentStatus | 'incomplete' | '';
  late?: 'true' | 'false' | '';
  division_id?: string;
  q?: string;
  page?: number;
  page_size?: number;
}

export type DocumentStatus = 'pending' | 'verified' | 'rejected' | 'superseded';

export interface SubmissionVersion {
  id: string;
  version: number;
  response: Record<string, string | number | boolean>;
  submitted_at: string;
  is_late: boolean;
  status: 'submitted' | 'approved' | 'rejected' | 'resubmission_requested' | 'superseded';
  submitted_by_role: Role | null;
  submitted_by_name: string | null;
  reviewed_at: string | null;
  review_remarks: string | null;
  reviewed_by_name: string | null;
}

export interface SubmissionDocument {
  id: string;
  document_key: string | null;
  title: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  version: number;
  verification_status: DocumentStatus;
  verification_remarks: string | null;
  verified_at: string | null;
  verified_by_name: string | null;
  created_at: string;
  uploaded_by_name: string | null;
  uploaded_by_role: Role | null;
  submission_id: string | null;
}

export interface SubmissionEvent {
  action: string;
  remarks: string | null;
  created_at: string;
  actor_role: Role | null;
  actor_name: string | null;
  submission_id: string | null;
}

export interface SubmissionHistory {
  versions: SubmissionVersion[];
  documents: SubmissionDocument[];
  events: SubmissionEvent[];
}

export interface FormAssignmentDetail extends SubmissionHistory {
  id: string;
  form_id: string;
  student_id: string;
  status: AssignmentStatus;
  is_late: boolean;
  submission_count: number;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  reopened_until: string | null;
  reopen_reason: string | null;
  reopened_at: string | null;
  assigned_at: string;
  student: {
    id: string;
    full_name: string;
    enrollment_no: string;
    division_code: string | null;
    roll_no: number | null;
  };
  form: FormDetail;
  can_review: boolean;
  can_reopen: boolean;
}

export interface ReviewInput {
  decision: 'approve' | 'reject';
  remarks?: string;
  allow_resubmission?: boolean;
  documents?: { id: string; status: 'verified' | 'rejected'; remarks?: string }[];
}

// ------------------------------------------------------------------ portal forms

export interface PortalFormItem {
  id: string;
  form_id: string;
  student_id: string;
  student_name: string;
  title: string;
  form_type: FormType;
  opens_at: string | null;
  due_at: string | null;
  form_status: FormStatus;
  status: AssignmentStatus;
  display_status?: FormDisplayStatus;
  draft_saved_at?: string | null;
  is_late: boolean;
  submission_count: number;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  reopened_until: string | null;
  can_submit: boolean;
  would_be_late: boolean;
  closed_reason: string | null;
  is_overdue: boolean;
}

export interface PortalFormsOverview {
  students: { id: string; full_name: string }[];
  summary: { to_do: number; overdue: number; waiting_review: number; approved: number };
  forms: PortalFormItem[];
}

export interface PortalFormDetail extends PortalFormItem, SubmissionHistory {
  description: string | null;
  fields: FormField[];
  required_documents: RequiredDocument[];
  allow_resubmission: boolean;
  response: Record<string, string | number | boolean>;
  /** Answers saved without submitting (S-49); files are sent only on submit. */
  draft?: Record<string, string | number | boolean> | null;
  upload_max_mb: number;
  accepted_types: string[];
}

export interface SubmitResult {
  id: string;
  submission_id: string;
  version: number;
  is_late: boolean;
  status: 'submitted';
  uploaded: string[];
}

// ------------------------------------------------------------------ documents

export type DocumentCategory =
  | 'form_upload'
  | 'identity'
  | 'certificate'
  | 'marksheet'
  | 'photo'
  | 'academic'
  | 'examination'
  | 'administrative'
  | 'circular'
  | 'study_material'
  | 'other';

export interface StudentDocument {
  id: string;
  student_id: string;
  assignment_id: string | null;
  submission_id: string | null;
  document_key: string | null;
  category: DocumentCategory;
  category_label: string;
  title: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  version: number;
  verification_status: DocumentStatus;
  verification_remarks: string | null;
  verified_at: string | null;
  verified_by_name: string | null;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  uploaded_by_role: Role | null;
  created_at: string;
  student_name: string;
  enrollment_no: string;
  form_title: string | null;
  can_delete?: boolean;
}

export interface StudentDocuments {
  documents: StudentDocument[];
  categories: { value: DocumentCategory; label: string }[];
  upload_max_mb: number;
  can_verify: boolean;
}

export interface DocumentAccessEntry {
  action: 'download' | 'upload' | 'delete';
  outcome: 'allowed' | 'denied';
  created_at: string;
  actor_role: Role | null;
  actor_name: string | null;
  ip_address: string | null;
}

// ------------------------------------------------------------------ announcements

export type AnnouncementKind = 'announcement' | 'notice' | 'exam_schedule' | 'event';
export type AnnouncementStatus = 'draft' | 'scheduled' | 'published' | 'archived';
export type AnnouncementDisplayStatus = AnnouncementStatus | 'expired';
export type AnnouncementPriority = 'normal' | 'important' | 'urgent';
export type NotifyAudience = 'students' | 'parents' | 'teachers';

export interface AnnouncementSummary {
  id: string;
  title: string;
  excerpt: string;
  kind: AnnouncementKind;
  category: string | null;
  priority: AnnouncementPriority;
  status: AnnouncementStatus;
  display_status: AnnouncementDisplayStatus;
  publish_at: string | null;
  published_at: string | null;
  expires_at: string | null;
  event_starts_at: string | null;
  event_ends_at: string | null;
  event_venue: string | null;
  event_organizer?: string | null;
  event_registration?: string | null;
  examination_id: string | null;
  examination_name: string | null;
  created_by: string | null;
  created_by_name: string | null;
  archived_at: string | null;
  edited_at: string | null;
  edit_count: number;
  notification_count: number;
  created_at: string;
  reads: number;
}

export interface Attachment {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export interface ExamTimetable {
  id: string;
  name: string;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  semester_name: string;
  course_code: string;
  papers: {
    subject_code: string;
    subject_name: string;
    exam_date: string | null;
    start_time: string | null;
    end_time: string | null;
    venue: string | null;
    max_marks: number | string | null;
  }[];
}

export interface Readership {
  notified: number;
  with_account: number;
  without_account: number;
  students: number;
  guardians: number;
  staff: number;
  reads: number;
  reads_notified: number;
  recent_readers: { full_name: string; role: Role; read_at: string }[];
}

export interface AnnouncementDetail extends Omit<AnnouncementSummary, 'excerpt' | 'reads'> {
  body: string;
  created_by_role: Role | null;
  published_by_name: string | null;
  updated_at: string;
  targets: Target[];
  audiences: NotifyAudience[];
  attachments: Attachment[];
  timetable: ExamTimetable | null;
  readership: Readership;
  /** Returned by publish. */
  notifications_sent?: number;
}

export interface AnnouncementInput {
  title?: string;
  body?: string;
  kind?: AnnouncementKind;
  priority?: AnnouncementPriority;
  category?: string | null;
  expires_at?: string | null;
  event_starts_at?: string | null;
  event_ends_at?: string | null;
  event_venue?: string | null;
  event_organizer?: string | null;
  event_registration?: string | null;
  examination_id?: string | null;
  targets?: TargetInput[];
  audiences?: NotifyAudience[];
}

export interface AnnouncementOptions extends TargetOptions {
  kinds: { value: AnnouncementKind; label: string }[];
  audiences: NotifyAudience[];
  priorities: AnnouncementPriority[];
  categories: string[];
  examinations: {
    id: string;
    name: string;
    status: string;
    starts_on: string | null;
    ends_on: string | null;
    semester_id: string;
    course_code: string;
    semester_number: number;
  }[];
}

export interface FeedItem {
  id: string;
  title: string;
  excerpt: string;
  kind: AnnouncementKind;
  kind_label: string;
  category: string | null;
  priority: AnnouncementPriority;
  published_at: string;
  expires_at: string | null;
  event_starts_at: string | null;
  event_ends_at: string | null;
  event_venue: string | null;
  event_organizer?: string | null;
  event_registration?: string | null;
  edited_at: string | null;
  examination_name: string | null;
  created_by_name: string | null;
  is_read: boolean;
  attachment_count: number;
}

export interface FeedPage {
  items: FeedItem[];
  page: number;
  page_size: number;
  total: number;
  unread: number;
}

export interface NoticeDetail {
  id: string;
  title: string;
  body: string;
  kind: AnnouncementKind;
  kind_label: string;
  category: string | null;
  priority: AnnouncementPriority;
  published_at: string;
  expires_at: string | null;
  event_starts_at: string | null;
  event_ends_at: string | null;
  event_venue: string | null;
  event_organizer?: string | null;
  event_registration?: string | null;
  examination_id: string | null;
  examination_name: string | null;
  created_by_name: string | null;
  published_by_name: string | null;
  edited_at: string | null;
  attachments: Attachment[];
  timetable: ExamTimetable | null;
  can_manage: boolean;
}

export interface EventItem {
  id: string;
  title: string;
  priority: AnnouncementPriority;
  event_starts_at: string;
  event_ends_at: string | null;
  event_venue: string | null;
  published_at: string;
  is_read: boolean;
  category?: string | null;
  /** Spec S-44 (A-202). */
  event_organizer?: string | null;
  event_registration?: string | null;
  summary?: string;
  attachment_count?: number;
}

// ------------------------------------------------------------------ reminder job

export type ReminderCounts = Record<string, number>;

export interface ReminderRun {
  id: string;
  trigger_kind: 'scheduled' | 'manual';
  counts: ReminderCounts | null;
  started_at: string;
  finished_at: string | null;
  triggered_by_name: string | null;
}

/** Students newly assigned, assignments removed (retargeted drafts) and messages queued. */
export interface SyncResult {
  assigned: number;
  unassigned: number;
  notifications: number;
}
