import type { AttendanceClassOption } from '@educonnect/api-client';
import { describe, expect, it } from 'vitest';
import { classChoices, selectionFor, settleSelection } from './classes';

const option = (o: Partial<AttendanceClassOption>): AttendanceClassOption => ({
  academic_year_id: 'y2',
  academic_year: '2026-27',
  is_current: true,
  semester_id: 's3',
  semester_number: 3,
  course_code: 'BCA',
  course_name: 'Computer Applications',
  division_id: 'a',
  division_name: 'A',
  division_code: 'A-BCA3',
  subject_id: 'dsu',
  subject_code: 'DSU',
  subject_name: 'Data Structures',
  is_class_teacher: false,
  ...o,
});

const classes = [
  option({ academic_year_id: 'y1', academic_year: '2025-26', is_current: false }),
  option({}),
  option({ subject_id: 'dbm', subject_code: 'DBM', subject_name: 'Databases' }),
  option({ division_id: 'b', division_name: 'B', division_code: 'B-BCA3' }),
];
const empty = { year: '', semester: '', division: '', subject: '' };

describe('choosing a class for attendance', () => {
  it('starts in the current year with the first class', () => {
    expect(settleSelection(classes, empty)).toEqual({
      year: 'y2',
      semester: 's3',
      division: 'a',
      subject: 'dsu',
    });
  });

  it('opens the class tapped on the dashboard', () => {
    const chosen = settleSelection(classes, selectionFor(classes, 'b', 'dsu'));
    expect(chosen.division).toBe('b');
    expect(chosen.subject).toBe('dsu');
  });

  it('drops a subject the new division does not have', () => {
    const chosen = settleSelection(classes, {
      year: 'y2',
      semester: 's3',
      division: 'b',
      subject: 'dbm',
    });
    expect(chosen.subject).toBe('dsu');
  });

  it('offers only what the level above allows', () => {
    const choices = classChoices(classes, settleSelection(classes, empty));
    expect(choices.years.map((y) => y.label)).toEqual(['2025-26', '2026-27 (current)']);
    expect(choices.subjects.map((s) => s.value)).toEqual(['dsu', 'dbm']);
  });

  it('chooses nothing without classes', () => {
    expect(settleSelection([], empty)).toEqual(empty);
  });
});
