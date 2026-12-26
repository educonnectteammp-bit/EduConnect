/**
 * The choices year → semester → division → subject on "Take attendance", made from the
 * server's list of the teacher's classes. The same rules as the website
 * (admin/src/lib/attendance.ts). Unit-tested.
 */
import type { AttendanceClassOption, AttendancePolicy } from '@educonnect/api-client';

export interface Choice {
  value: string;
  label: string;
}

export interface ClassSelection {
  year: string;
  semester: string;
  division: string;
  subject: string;
}

function unique<T>(items: T[], key: (item: T) => string, label: (item: T) => string): Choice[] {
  const seen = new Map<string, string>();
  for (const item of items) if (!seen.has(key(item))) seen.set(key(item), label(item));
  return [...seen].map(([value, text]) => ({ value, label: text }));
}

/** Each level only offers what the level above allows. */
export function classChoices(classes: AttendanceClassOption[], sel: ClassSelection) {
  const inYear = classes.filter((c) => c.academic_year_id === sel.year);
  const inSemester = inYear.filter((c) => c.semester_id === sel.semester);
  const inDivision = inSemester.filter((c) => c.division_id === sel.division);
  return {
    years: unique(
      classes,
      (c) => c.academic_year_id,
      (c) => `${c.academic_year}${c.is_current ? ' (current)' : ''}`,
    ),
    semesters: unique(
      inYear,
      (c) => c.semester_id,
      (c) => `${c.course_code} · Semester ${c.semester_number}`,
    ),
    divisions: unique(
      inSemester,
      (c) => c.division_id,
      (c) => `${c.division_name} (${c.division_code})`,
    ),
    subjects: unique(
      inDivision,
      (c) => c.subject_id,
      (c) => `${c.subject_code} · ${c.subject_name}`,
    ),
  };
}

/** Fills the first available value for any level that is empty or no longer valid. */
export function settleSelection(
  classes: AttendanceClassOption[],
  sel: ClassSelection,
): ClassSelection {
  const next = { ...sel };
  const pick = (choices: Choice[], value: string) =>
    choices.some((c) => c.value === value) ? value : (choices[0]?.value ?? '');
  const { years } = classChoices(classes, next);
  if (!years.some((y) => y.value === next.year)) {
    next.year = classes.find((c) => c.is_current)?.academic_year_id ?? years[0]?.value ?? '';
  }
  next.semester = pick(classChoices(classes, next).semesters, next.semester);
  next.division = pick(classChoices(classes, next).divisions, next.division);
  next.subject = pick(classChoices(classes, next).subjects, next.subject);
  return next;
}

/** A tap on the dashboard names only the division and subject: finds the levels above. */
export function selectionFor(
  classes: AttendanceClassOption[],
  division?: string,
  subject?: string,
): ClassSelection {
  const found = classes.find(
    (c) => c.division_id === division && (!subject || c.subject_id === subject),
  );
  return {
    year: found?.academic_year_id ?? '',
    semester: found?.semester_id ?? '',
    division: division ?? '',
    subject: subject ?? '',
  };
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
