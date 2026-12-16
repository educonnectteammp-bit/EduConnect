import type { TargetType } from '@educonnect/api-client';

export {
  ASSIGNMENT_STATUS_LABEL,
  ASSIGNMENT_STATUS_TONE,
  DOCUMENT_STATUS_LABEL,
  DOCUMENT_STATUS_TONE,
  FORM_STATUS_LABEL,
  FORM_STATUS_TONE,
  KIND_LABEL,
  PRIORITY_TONE,
  fileSize,
} from '@educonnect/screens';

export const commsKeys = {
  forms: ['forms'] as const,
  formList: (query: object) => ['forms', 'list', query] as const,
  formOptions: ['forms', 'options'] as const,
  form: (id: string) => ['forms', 'detail', id] as const,
  formAssignments: (id: string, query: object) => ['forms', 'assignments', id, query] as const,
  assignment: (id: string) => ['forms', 'assignment', id] as const,
  announcements: ['announcements'] as const,
  announcementList: (query: object) => ['announcements', 'list', query] as const,
  announcementOptions: ['announcements', 'options'] as const,
  announcement: (id: string) => ['announcements', 'detail', id] as const,
  documents: ['documents'] as const,
  documentQueue: (query: object) => ['documents', 'queue', query] as const,
  studentDocuments: (id: string) => ['documents', 'student', id] as const,
  accessLog: (id: string) => ['documents', 'access', id] as const,
  reminderRuns: ['reminders', 'runs'] as const,
};

/** Accepted upload types (the server checks the content too). */
export const FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

/** A problem with a chosen file before it is sent, or null. */
export function fileProblem(file: File | null | undefined, maxMb: number): string | null {
  if (!file) return 'Choose a file to upload.';
  if (file.size === 0) return 'The file is empty.';
  if (file.size > maxMb * 1024 * 1024) return `The file is larger than ${maxMb} MB.`;
  if (file.type && !TYPES.includes(file.type)) return 'Upload a PDF, JPG or PNG file.';
  return null;
}

/**
 * ISO instant -> value for <input type="datetime-local"> in the browser's time zone.
 * The API reads a value without a zone in the college's zone (register §8).
 */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export const FORM_TYPE_LABEL: Record<string, string> = {
  document_upload: 'Document collection',
  information: 'Information',
  consent: 'Consent',
  survey: 'Survey',
};

export const FIELD_TYPE_LABEL: Record<string, string> = {
  text: 'Short text',
  textarea: 'Long text',
  number: 'Number',
  date: 'Date',
  select: 'Choice from a list',
  radio: 'One choice (round buttons)',
  checkbox: 'Tick box',
  email: 'Email address',
  phone: 'Phone number',
};

export const TARGET_TYPE_LABEL: Record<TargetType, string> = {
  institution: 'Whole college',
  department: 'Department',
  course: 'Course',
  semester: 'Semester',
  division: 'Division',
  student: 'One student',
};

export const AUDIENCE_LABEL: Record<string, string> = {
  students: 'Students',
  parents: 'Parents',
  teachers: 'Teachers',
};

export const TEMPLATE_LABEL: Record<string, string> = {
  form_assigned: 'New form notices',
  form_reminder: 'Reminders sent by staff',
  form_incomplete: 'Incomplete-form reminders',
  form_due: 'Due-date reminders',
  form_overdue: 'Overdue reminders',
  form_approved: 'Approval notices',
  form_rejected: 'Rejection notices',
  form_resubmission_requested: 'Correction requests',
  form_reopened: 'Reopened notices',
};

export const RUN_COUNT_LABEL: Record<string, string> = {
  announcements_published: 'Scheduled announcements published',
  announcement_notifications: 'Announcement messages',
  announcements_expired_unsent: 'Expired before publication (not sent)',
  students_added_to_forms: 'Students added to open forms',
  form_assigned: 'New form notices',
  form_incomplete: 'Incomplete-form reminders',
  form_due: 'Due-date reminders',
  form_overdue: 'Overdue reminders',
  event_reminders: 'Event reminders',
};

/**
 * After a mutation that returned the record itself: refresh lists and counts under
 * `root`, but not the record that was just stored (it is already current).
 */
export function invalidateOthers(
  queryClient: { invalidateQueries(filters: object): Promise<unknown> },
  root: readonly string[],
  id: string,
) {
  return queryClient.invalidateQueries({
    queryKey: root,
    predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey[2] !== id,
  });
}
