import type {
  AttendanceClassOption,
  AttendancePolicy,
  AttendanceStatus,
  AttendanceSummary,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import type { Tone } from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';

export const ATTENDANCE_STATUSES: AttendanceStatus[] = ['present', 'absent', 'approved_leave'];

export const STATUS_LABEL: Record<AttendanceStatus, string> = {
  present: 'Present',
  absent: 'Absent',
  approved_leave: 'Approved leave',
};

export const STATUS_SHORT: Record<AttendanceStatus, string> = {
  present: 'P',
  absent: 'A',
  approved_leave: 'L',
};

export const STATUS_TONE: Record<AttendanceStatus, Tone> = {
  present: 'success',
  absent: 'danger',
  approved_leave: 'info',
};

export const attendanceKeys = {
  all: ['attendance'] as const,
  options: ['attendance', 'options'] as const,
  sheet: (q: object) => ['attendance', 'sheet', q] as const,
  sessions: (q: object) => ['attendance', 'sessions', q] as const,
  session: (id: string) => ['attendance', 'session', id] as const,
  report: (kind: string, q: object) => ['attendance', 'report', kind, q] as const,
  shortages: (q: object) => ['attendance', 'shortages', q] as const,
  teacherDashboard: ['teacher', 'dashboard'] as const,
};

/** Classes the signed-in user may take attendance for (server-scoped). */
export function useAttendanceOptions(enabled = true) {
  const { api } = useAuth();
  return useQuery({
    queryKey: attendanceKeys.options,
    queryFn: ({ signal }) => api.attendance.options(signal),
    enabled,
  });
}

export function formatPercent(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : `${value.toFixed(2)}%`;
}

/** "18 of 24 lectures (75.00%)" – every figure comes from the server. */
export function summaryText(s: Pick<AttendanceSummary, 'attended' | 'counted' | 'percentage'>) {
  if (s.counted === 0) return 'No lectures counted yet';
  return `${s.attended} of ${s.counted} lectures (${formatPercent(s.percentage)})`;
}

export function percentTone(
  summary: Pick<AttendanceSummary, 'percentage' | 'is_short'>,
  threshold: number,
): Tone {
  if (summary.percentage === null) return 'neutral';
  if (summary.is_short) return 'danger';
  return summary.percentage < threshold ? 'warning' : 'success';
}

const LEAVE_TEXT: Record<AttendancePolicy['leave_policy'], string> = {
  exclude: 'approved leave is left out of the total',
  present: 'approved leave counts as attended',
  absent: 'approved leave counts as absent',
};

/** The college's attendance rule in one plain sentence. */
export function policySentence(policy: AttendancePolicy): string {
  return (
    `Minimum ${policy.threshold}% · ${LEAVE_TEXT[policy.leave_policy]} · cancelled lectures ` +
    `are not counted · shortages are flagged after ${policy.min_sessions} lectures.`
  );
}

export interface Choice {
  value: string;
  label: string;
}

function unique<T>(items: T[], key: (item: T) => string, label: (item: T) => string): Choice[] {
  const seen = new Map<string, string>();
  for (const item of items) if (!seen.has(key(item))) seen.set(key(item), label(item));
  return [...seen].map(([value, l]) => ({ value, label: l }));
}

export interface ClassSelection {
  year: string;
  semester: string;
  division: string;
  subject: string;
}

/**
 * The cascading choices (year → semester → division → subject) built from the
 * flattened option list. Each level only offers what the level above allows.
 */
export function classChoices(classes: AttendanceClassOption[], sel: ClassSelection) {
  const years = unique(
    classes,
    (c) => c.academic_year_id,
    (c) => `${c.academic_year}${c.is_current ? ' (current)' : ''}`,
  );
  const inYear = classes.filter((c) => c.academic_year_id === sel.year);
  const semesters = unique(
    inYear,
    (c) => c.semester_id,
    (c) => `${c.course_code} · Semester ${c.semester_number}`,
  );
  const inSemester = inYear.filter((c) => c.semester_id === sel.semester);
  const divisions = unique(
    inSemester,
    (c) => c.division_id,
    (c) => `${c.division_name} (${c.division_code})`,
  );
  const inDivision = inSemester.filter((c) => c.division_id === sel.division);
  const subjects = unique(
    inDivision,
    (c) => c.subject_id,
    (c) => `${c.subject_code} · ${c.subject_name}`,
  );
  const current = inDivision.find((c) => c.subject_id === sel.subject) ?? null;
  return { years, semesters, divisions, subjects, current };
}

/** Fill the first available value for any level that is empty or no longer valid. */
export function settleSelection(
  classes: AttendanceClassOption[],
  sel: ClassSelection,
): ClassSelection {
  const next = { ...sel };
  const pick = (choices: Choice[], value: string) =>
    choices.some((c) => c.value === value) ? value : (choices[0]?.value ?? '');
  let c = classChoices(classes, next);
  const currentYear = classes.find((x) => x.is_current)?.academic_year_id;
  next.year = c.years.some((y) => y.value === next.year)
    ? next.year
    : (currentYear ?? c.years[0]?.value ?? '');
  c = classChoices(classes, next);
  next.semester = pick(c.semesters, next.semester);
  c = classChoices(classes, next);
  next.division = pick(c.divisions, next.division);
  c = classChoices(classes, next);
  next.subject = pick(c.subjects, next.subject);
  return next;
}

/** Save a downloaded file (CSV / PDF) through a temporary link. */
export function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Today's month as YYYY-MM from an ISO date. */
export function monthOf(isoDate: string): string {
  return isoDate.slice(0, 7);
}
