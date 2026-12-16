import {
  ApiClientError,
  type AnnouncementKind,
  type AnnouncementPriority,
  type AssignmentStatus,
  type DocumentStatus,
  type FormDisplayStatus,
  type FormStatus,
  STRINGS,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import type { Tone } from '@educonnect/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDateTime } from './format';

/** Labels and tones shared by the staff app and the portal (Phase 7). */
export const FORM_STATUS_LABEL: Record<FormStatus, string> = {
  draft: 'Draft',
  published: 'Open',
  closed: 'Closed',
  archived: 'Archived',
};
export const FORM_STATUS_TONE: Record<FormStatus, Tone> = {
  draft: 'neutral',
  published: 'success',
  closed: 'warning',
  archived: 'neutral',
};

export const ASSIGNMENT_STATUS_LABEL: Record<AssignmentStatus, string> = {
  pending: 'Not submitted',
  submitted: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Rejected',
  resubmission_requested: 'Returned for correction',
};
export const ASSIGNMENT_STATUS_TONE: Record<AssignmentStatus, Tone> = {
  pending: 'warning',
  submitted: 'info',
  approved: 'success',
  rejected: 'danger',
  resubmission_requested: 'warning',
};

/** The spec's status word and colour for a family's form (S-50, A-203). */
const FAMILY_FORM_TONE: Record<FormDisplayStatus, Tone> = {
  not_started: 'warning',
  draft: 'neutral',
  submitted: 'info',
  under_review: 'info',
  approved: 'success',
  rejected: 'danger',
  changes_requested: 'warning',
};
const FROM_STORED: Record<AssignmentStatus, FormDisplayStatus> = {
  pending: 'not_started',
  submitted: 'submitted',
  approved: 'approved',
  rejected: 'rejected',
  resubmission_requested: 'changes_requested',
};
export function familyFormStatus(item: {
  status: AssignmentStatus;
  display_status?: FormDisplayStatus;
}): { label: string; tone: Tone } {
  const word = item.display_status ?? FROM_STORED[item.status];
  return { label: STRINGS.forms.status[word], tone: FAMILY_FORM_TONE[word] };
}

export const DOCUMENT_STATUS_LABEL: Record<DocumentStatus, string> = {
  pending: 'Waiting for verification',
  verified: 'Verified',
  rejected: 'Rejected',
  superseded: 'Replaced',
};
export const DOCUMENT_STATUS_TONE: Record<DocumentStatus, Tone> = {
  pending: 'info',
  verified: 'success',
  rejected: 'danger',
  superseded: 'neutral',
};

export const KIND_LABEL: Record<AnnouncementKind, string> = {
  announcement: 'Announcement',
  notice: 'College notice',
  exam_schedule: 'Examination schedule',
  event: 'Event',
};

export const PRIORITY_TONE: Record<AnnouncementPriority, Tone> = {
  normal: 'neutral',
  important: 'warning',
  urgent: 'danger',
};

export const EVENT_LABEL: Record<string, string> = {
  submitted: 'Submitted',
  resubmitted: 'Sent again',
  approved: 'Approved',
  rejected: 'Rejected',
  resubmission_requested: 'Returned for correction',
  reopened: 'Reopened by the college',
  document_verified: 'Document verified',
  document_rejected: 'Document rejected',
};

/** 1536 -> "1.5 KB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** "12 Dec 2026, 10:00 – 13:00" style wording for an event's time. */
export function eventWhen(start: string | null, end: string | null): string {
  if (!start) return '';
  if (!end) return formatDateTime(start);
  const sameDay = new Date(start).toDateString() === new Date(end).toDateString();
  if (sameDay) {
    const time = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' });
    return `${formatDateTime(start)} – ${time.format(new Date(end))}`;
  }
  return `${formatDateTime(start)} – ${formatDateTime(end)}`;
}

export const noticeKeys = {
  feed: (query: object) => ['notices', 'feed', query] as const,
  detail: (id: string) => ['notices', 'detail', id] as const,
  events: (past: boolean, filters: object = {}) => ['notices', 'events', past, filters] as const,
};

/**
 * One notice for its reader. Opening it records the read on the server, so the
 * feed's unread count and the notification bell are refreshed afterwards.
 */
export function useNotice(id: string) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: noticeKeys.detail(id),
    queryFn: async ({ signal }) => {
      const notice = await api.announcements.read(id, signal);
      void queryClient.invalidateQueries({ queryKey: ['notices', 'feed'] });
      void queryClient.invalidateQueries({ queryKey: ['me', 'notifications'] });
      return notice;
    },
    retry: (count, error) =>
      !(error instanceof ApiClientError && [403, 404].includes(error.status)) && count < 2,
  });
}
