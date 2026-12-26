/**
 * The words, colours and icons of the website for what the server sends
 * (packages/screens: fees, exams, commsLabels, messageKind). Every amount and status comes
 * from the server; these only name them.
 */
import {
  STRINGS,
  type AnnouncementKind,
  type FeeCategory,
  type FeeDisplayStatus,
  type FeePayment,
  type FormDisplayStatus,
  type InboxCategory,
  type InboxNotification,
  type PaymentMethod,
  type PortalFormItem,
  type PortalPaymentStatus,
} from '@educonnect/api-client';
import type { IconName } from '@/components/iconFiles';
import type { Tone } from '@/components/ui';
import { formatDateTime } from './format';

// ------------------------------------------------------------------ fees

export const CATEGORY_LABEL: Record<FeeCategory, string> = {
  tuition: 'Tuition',
  exam: 'Examination',
  laboratory: 'Laboratory',
  development: 'Development',
  library: 'Library',
  hostel: 'Hostel',
  transport: 'Transport',
  other: 'Other',
};

export const FEE_STATUS: Record<FeeDisplayStatus, { label: string; tone: Tone }> = {
  unpaid: { label: 'Unpaid', tone: 'warning' },
  partial: { label: 'Partially paid', tone: 'info' },
  paid: { label: 'Paid', tone: 'success' },
  waived: { label: 'Waived', tone: 'neutral' },
  overdue: { label: 'Overdue', tone: 'danger' },
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  netbanking: 'Bank transfer',
  cheque: 'Cheque',
  dd: 'Demand draft',
  other: 'Other',
};

export const ADJUSTMENT_LABEL: Record<string, string> = {
  late_fee: 'Late fee',
  waiver: 'Waiver',
  scholarship: 'Scholarship',
};

const PAYMENT_TONE: Record<PortalPaymentStatus, Tone> = {
  paid: 'success',
  pending: 'warning',
  failed: 'danger',
  refunded: 'neutral',
};

export function paymentState(p: FeePayment): { label: string; tone: Tone } {
  if (p.payment_status) {
    return {
      label: STRINGS.fees.paymentStatus[p.payment_status],
      tone: PAYMENT_TONE[p.payment_status],
    };
  }
  if (p.status === 'reversed') return { label: 'Reversed', tone: 'neutral' };
  if (p.verification_status === 'bounced') return { label: 'Bounced', tone: 'danger' };
  if (p.verification_status === 'pending_clearance')
    return { label: 'Awaiting clearance', tone: 'warning' };
  return { label: 'Received', tone: 'success' };
}

// ------------------------------------------------------------------ examinations

export const RESULT = {
  pass: { label: 'Pass', tone: 'success' },
  fail: { label: 'Fail', tone: 'danger' },
} as const;

/** 20 -> "20", 7.5 -> "7.5"; empty for null. */
export function formatMarks(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : String(Number(number.toFixed(2)));
}

/** "10:00–13:00", or "" without a time. */
export function timeRange(start: string | null, end: string | null): string {
  const cut = (t: string) => t.slice(0, 5);
  if (start && end) return `${cut(start)}–${cut(end)}`;
  return start ? cut(start) : '';
}

// ------------------------------------------------------------------ messages and notices

/** "Urgent" and "Important" are said; a normal priority is not. */
export function priorityBadge(priority: string | null | undefined): {
  label: string;
  tone: Tone;
} | null {
  if (priority === 'urgent') return { label: 'Urgent', tone: 'danger' };
  if (priority === 'important') return { label: 'Important', tone: 'warning' };
  return null;
}

export const KIND_LABEL: Record<AnnouncementKind, string> = {
  announcement: 'Announcement',
  notice: 'College notice',
  exam_schedule: 'Examination schedule',
  event: 'Event',
};

export const KIND_LOOK: Record<AnnouncementKind, { icon: IconName; tone: Tone }> = {
  announcement: { icon: 'megaphone', tone: 'accent' },
  notice: { icon: 'newspaper', tone: 'info' },
  exam_schedule: { icon: 'calendar-clock', tone: 'success' },
  event: { icon: 'calendar-days', tone: 'brand' },
};

const INBOX_ICON: Record<InboxCategory, IconName> = {
  general: 'message-square',
  academic: 'clipboard-list',
  attendance: 'calendar-check',
  fees: 'wallet',
  exam: 'award',
  events: 'calendar-days',
  account: 'user-round',
  important: 'megaphone',
};

/** Older servers send only the stored category (A-202). */
const CATEGORY: Record<string, { label: string; icon: IconName }> = {
  attendance: { label: 'Attendance', icon: 'calendar-check' },
  fee: { label: 'Fees', icon: 'wallet' },
  exam: { label: 'Results', icon: 'award' },
  form: { label: 'Forms', icon: 'clipboard-list' },
  announcement: { label: 'Announcements', icon: 'megaphone' },
  account: { label: 'Account', icon: 'bell-ring' },
};

/** The icon and category name shown with a message. */
export function messageKind(n: InboxNotification): { label: string; icon: IconName } {
  if (n.inbox_category) {
    return {
      label: STRINGS.inbox.categories[n.inbox_category],
      icon: INBOX_ICON[n.inbox_category],
    };
  }
  return CATEGORY[n.category] ?? { label: 'Messages', icon: 'message-square' };
}

/** "12 Dec 2026, 10:00 am – 1:00 pm": the date is said once for a one-day event. */
export function eventWhen(start: string | null, end: string | null): string {
  if (!start) return '';
  if (!end) return formatDateTime(start);
  if (new Date(start).toDateString() === new Date(end).toDateString()) {
    const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });
    return `${formatDateTime(start)} – ${time.format(new Date(end))}`;
  }
  return `${formatDateTime(start)} – ${formatDateTime(end)}`;
}

/** 1536 -> "1.5 KB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ------------------------------------------------------------------ forms

/** The spec's status word and colour for a family's form (S-50, A-203). */
const FORM_TONE: Record<FormDisplayStatus, Tone> = {
  not_started: 'warning',
  draft: 'neutral',
  submitted: 'info',
  under_review: 'info',
  approved: 'success',
  rejected: 'danger',
  changes_requested: 'warning',
};

export function familyFormStatus(f: PortalFormItem): { label: string; tone: Tone } {
  const word: FormDisplayStatus =
    f.display_status ??
    (f.status === 'pending'
      ? 'not_started'
      : f.status === 'resubmission_requested'
        ? 'changes_requested'
        : f.status);
  return { label: STRINGS.forms.status[word], tone: FORM_TONE[word] };
}

// ------------------------------------------------------------------ people

/** Divisions are named within their semester ("A", "B"): show them as "Division A". */
export function divisionLabel(name: string): string {
  return /^div/i.test(name) ? name : `Division ${name}`;
}
