import type { ExamResult, ExamStatus, MarkPart, SheetStatus } from '@educonnect/api-client';
import type { Tone } from '@educonnect/ui';

/** Shared labels for examinations and results (staff app and portal). */
export const EXAM_STATUS_LABEL: Record<ExamStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  published: 'Results published',
  cancelled: 'Cancelled',
};

export const EXAM_STATUS_TONE: Record<ExamStatus, Tone> = {
  draft: 'neutral',
  scheduled: 'info',
  published: 'success',
  cancelled: 'danger',
};

export const SHEET_STATUS_LABEL: Record<SheetStatus, string> = {
  draft: 'Not submitted',
  submitted: 'Submitted',
};

export const RESULT_LABEL: Record<ExamResult, string> = { pass: 'Pass', fail: 'Fail' };
export const RESULT_TONE: Record<ExamResult, Tone> = { pass: 'success', fail: 'danger' };
export const PART_LABEL: Record<MarkPart, string> = { internal: 'Internal', external: 'External' };

/** 20 -> "20", 7.5 -> "7.5"; empty for null. */
export function formatMarks(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : String(Number(number.toFixed(2)));
}

/** "30 (pass 12)" for a part, or "–" when the paper has no such part. */
export function partText(max: number | null, passing: number | null): string {
  return max === null ? '–' : `${formatMarks(max)} (pass ${formatMarks(passing)})`;
}

/** "10:00–13:00", or "" without a time. */
export function timeRange(start: string | null, end: string | null): string {
  const cut = (t: string) => t.slice(0, 5);
  if (start && end) return `${cut(start)}–${cut(end)}`;
  return start ? cut(start) : '';
}
