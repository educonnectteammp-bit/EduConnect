import type { AcademicOptions, AcademicRecord, AcademicResource } from '@educonnect/api-client';
import { formatDate, titleCase } from '@educonnect/screens';

type Option = { value: string; label: string };
type Values = Record<string, string>;

export interface FieldConfig {
  name: string;
  label: string;
  kind: 'text' | 'code' | 'int' | 'decimal' | 'date' | 'bool' | 'choice' | 'ref';
  required?: boolean;
  /** false: set when the record is created, fixed afterwards. */
  editable?: boolean;
  hint?: string;
  placeholder?: string;
  choices?: Option[];
  /** Options for a "ref" field, from /admin/academics/options (may depend on other fields). */
  options?(options: AcademicOptions, values: Values): Option[];
  defaultValue?: string;
}

export interface ColumnConfig {
  key: string;
  label: string;
  /** API sort key, when the column can be sorted. */
  sort?: string;
  numeric?: boolean;
  render?(row: AcademicRecord): string;
}

export interface FilterConfig {
  name: string;
  label: string;
  options(options: AcademicOptions): Option[];
}

export interface ResourceConfig {
  resource: AcademicResource;
  title: string;
  singular: string;
  description: string;
  defaultSort: string;
  searchPlaceholder: string;
  fields: FieldConfig[];
  columns: ColumnConfig[];
  filters: FilterConfig[];
  /** Name used in confirmations and toasts. */
  recordName(row: AcademicRecord): string;
}

const choices = (values: string[]): Option[] =>
  values.map((value) => ({ value, label: titleCase(value) }));

const departmentOptions = (o: AcademicOptions) =>
  o.departments.map((d) => ({ value: d.id, label: `${d.name} (${d.code})` }));
const courseOptions = (o: AcademicOptions) =>
  o.courses.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }));
const yearOptions = (o: AcademicOptions) =>
  o.academic_years.map((y) => ({
    value: y.id,
    label: y.is_current ? `${y.label} (current)` : y.label,
  }));
const semesterOptions = (o: AcademicOptions) =>
  o.semesters.map((s) => ({
    value: s.id,
    label: `${s.course_code} · Semester ${s.number} · ${s.academic_year}`,
  }));

const text = (row: AcademicRecord, key: string) => {
  const value = row[key];
  return value === null || value === undefined || value === '' ? '–' : String(value);
};

export const ACADEMIC_RESOURCES: ResourceConfig[] = [
  {
    resource: 'departments',
    title: 'Departments',
    singular: 'department',
    description: 'Academic departments. Courses and teachers belong to a department.',
    defaultSort: 'name',
    searchPlaceholder: 'Name or code',
    fields: [
      {
        name: 'name',
        label: 'Name',
        kind: 'text',
        required: true,
        placeholder: 'Computer Engineering',
      },
      {
        name: 'code',
        label: 'Code',
        kind: 'code',
        required: true,
        placeholder: 'CO',
        hint: 'Letters, digits, - or _. Stored in capitals.',
      },
    ],
    columns: [
      { key: 'name', label: 'Name', sort: 'name' },
      { key: 'code', label: 'Code', sort: 'code' },
      { key: 'course_count', label: 'Courses', numeric: true },
      { key: 'teacher_count', label: 'Teachers', numeric: true },
    ],
    filters: [],
    recordName: (row) => String(row.name),
  },
  {
    resource: 'courses',
    title: 'Courses',
    singular: 'course',
    description: 'Programmes students are admitted to, such as a diploma in Computer Engineering.',
    defaultSort: 'name',
    searchPlaceholder: 'Name or code',
    fields: [
      {
        name: 'department_id',
        label: 'Department',
        kind: 'ref',
        required: true,
        options: departmentOptions,
      },
      { name: 'name', label: 'Name', kind: 'text', required: true },
      { name: 'code', label: 'Code', kind: 'code', required: true, placeholder: 'CO-DIP' },
      {
        name: 'level',
        label: 'Level',
        kind: 'choice',
        required: true,
        choices: choices(['certificate', 'diploma', 'undergraduate', 'postgraduate']),
        defaultValue: 'diploma',
      },
      {
        name: 'duration_semesters',
        label: 'Duration (semesters)',
        kind: 'int',
        required: true,
        editable: false,
        defaultValue: '6',
        hint: 'Fixed once the course is created.',
      },
    ],
    columns: [
      { key: 'name', label: 'Name', sort: 'name' },
      { key: 'code', label: 'Code', sort: 'code' },
      { key: 'department_name', label: 'Department', sort: 'department' },
      { key: 'level', label: 'Level', sort: 'level', render: (r) => titleCase(String(r.level)) },
      { key: 'duration_semesters', label: 'Semesters', numeric: true },
      { key: 'student_count', label: 'Students', numeric: true },
    ],
    filters: [{ name: 'department_id', label: 'Department', options: departmentOptions }],
    recordName: (row) => String(row.name),
  },
  {
    resource: 'academic-years',
    title: 'Academic years',
    singular: 'academic year',
    description: 'Exactly one academic year is current; making another current replaces it.',
    defaultSort: '-starts_on',
    searchPlaceholder: 'Label, e.g. 2026-27',
    fields: [
      {
        name: 'label',
        label: 'Label',
        kind: 'text',
        required: true,
        placeholder: '2026-27',
        hint: 'Use the form 2026-27.',
      },
      { name: 'starts_on', label: 'Starts on', kind: 'date', required: true },
      { name: 'ends_on', label: 'Ends on', kind: 'date', required: true },
      { name: 'is_current', label: 'Current academic year', kind: 'bool' },
    ],
    columns: [
      { key: 'label', label: 'Label', sort: 'label' },
      {
        key: 'starts_on',
        label: 'Starts',
        sort: 'starts_on',
        render: (r) => formatDate(String(r.starts_on)),
      },
      { key: 'ends_on', label: 'Ends', render: (r) => formatDate(String(r.ends_on)) },
      { key: 'is_current', label: 'Current', render: (r) => (r.is_current ? 'Current' : '–') },
      { key: 'semester_count', label: 'Semesters', numeric: true },
    ],
    filters: [],
    recordName: (row) => String(row.label),
  },
  {
    resource: 'semesters',
    title: 'Semesters',
    singular: 'semester',
    description: 'A semester of a course within an academic year. Divisions belong to a semester.',
    defaultSort: 'number',
    searchPlaceholder: 'Name or course',
    fields: [
      {
        name: 'academic_year_id',
        label: 'Academic year',
        kind: 'ref',
        required: true,
        editable: false,
        options: yearOptions,
      },
      {
        name: 'course_id',
        label: 'Course',
        kind: 'ref',
        required: true,
        editable: false,
        options: courseOptions,
      },
      {
        name: 'number',
        label: 'Semester number',
        kind: 'int',
        required: true,
        editable: false,
        hint: 'Between 1 and the course duration.',
      },
      { name: 'name', label: 'Name', kind: 'text', required: true, placeholder: 'Semester 3' },
      { name: 'starts_on', label: 'Starts on', kind: 'date' },
      { name: 'ends_on', label: 'Ends on', kind: 'date' },
      { name: 'is_current', label: 'Current semester', kind: 'bool' },
    ],
    columns: [
      { key: 'name', label: 'Name', sort: 'name' },
      { key: 'number', label: 'No.', sort: 'number', numeric: true },
      { key: 'course_name', label: 'Course', sort: 'course' },
      { key: 'academic_year', label: 'Year', sort: 'academic_year' },
      { key: 'is_current', label: 'Current', render: (r) => (r.is_current ? 'Current' : '–') },
      { key: 'division_count', label: 'Divisions', numeric: true },
    ],
    filters: [
      { name: 'academic_year_id', label: 'Academic year', options: yearOptions },
      { name: 'course_id', label: 'Course', options: courseOptions },
    ],
    recordName: (row) =>
      `${text(row, 'course_code')} ${text(row, 'name')} (${text(row, 'academic_year')})`,
  },
  {
    resource: 'divisions',
    title: 'Divisions',
    singular: 'division',
    description: 'Class sections of a semester. Students are enrolled in a division.',
    defaultSort: 'code',
    searchPlaceholder: 'Name, code or course',
    fields: [
      {
        name: 'semester_id',
        label: 'Semester',
        kind: 'ref',
        required: true,
        editable: false,
        options: semesterOptions,
      },
      { name: 'name', label: 'Name', kind: 'text', required: true, placeholder: 'A' },
      {
        name: 'code',
        label: 'Code',
        kind: 'code',
        required: true,
        placeholder: 'CO3-A',
        hint: 'Used in student imports (division_code).',
      },
      { name: 'capacity', label: 'Capacity', kind: 'int', hint: 'Optional.' },
    ],
    columns: [
      { key: 'code', label: 'Code', sort: 'code' },
      { key: 'name', label: 'Name', sort: 'name' },
      { key: 'course_name', label: 'Course', sort: 'course' },
      {
        key: 'semester_number',
        label: 'Semester',
        sort: 'semester',
        render: (r) => `${text(r, 'semester_number')} · ${text(r, 'academic_year')}`,
      },
      { key: 'class_teacher_name', label: 'Class teacher' },
      {
        key: 'student_count',
        label: 'Students',
        numeric: true,
        render: (r) =>
          r.capacity
            ? `${text(r, 'student_count')} / ${text(r, 'capacity')}`
            : text(r, 'student_count'),
      },
    ],
    filters: [
      { name: 'academic_year_id', label: 'Academic year', options: yearOptions },
      { name: 'course_id', label: 'Course', options: courseOptions },
      { name: 'semester_id', label: 'Semester', options: semesterOptions },
    ],
    recordName: (row) => String(row.code),
  },
  {
    resource: 'subjects',
    title: 'Subjects',
    singular: 'subject',
    description: 'Subjects taught in each semester of a course. Teachers are assigned to subjects.',
    defaultSort: 'code',
    searchPlaceholder: 'Code or name',
    fields: [
      {
        name: 'course_id',
        label: 'Course',
        kind: 'ref',
        required: true,
        editable: false,
        options: courseOptions,
      },
      {
        name: 'semester_number',
        label: 'Semester number',
        kind: 'int',
        required: true,
        editable: false,
      },
      { name: 'code', label: 'Code', kind: 'code', required: true, placeholder: '22317' },
      { name: 'name', label: 'Name', kind: 'text', required: true },
      {
        name: 'subject_type',
        label: 'Type',
        kind: 'choice',
        required: true,
        choices: choices(['theory', 'practical', 'tutorial', 'project']),
        defaultValue: 'theory',
      },
      { name: 'credits', label: 'Credits', kind: 'decimal', hint: 'Optional.' },
    ],
    columns: [
      { key: 'code', label: 'Code', sort: 'code' },
      { key: 'name', label: 'Name', sort: 'name' },
      { key: 'course_name', label: 'Course', sort: 'course' },
      { key: 'semester_number', label: 'Semester', sort: 'semester', numeric: true },
      { key: 'subject_type', label: 'Type', render: (r) => titleCase(String(r.subject_type)) },
      { key: 'teacher_count', label: 'Teachers', numeric: true },
    ],
    filters: [{ name: 'course_id', label: 'Course', options: courseOptions }],
    recordName: (row) => `${text(row, 'code')} ${text(row, 'name')}`,
  },
];

export function resourceConfig(resource: string | undefined): ResourceConfig | undefined {
  return ACADEMIC_RESOURCES.find((config) => config.resource === resource);
}

export function cellText(row: AcademicRecord, column: ColumnConfig): string {
  return column.render ? column.render(row) : text(row, column.key);
}

/** Form state (strings) for a new or an existing record. */
export function initialValues(config: ResourceConfig, row?: AcademicRecord): Values {
  const values: Values = {};
  for (const field of config.fields) {
    const current = row?.[field.name];
    if (field.kind === 'bool') values[field.name] = current ? 'true' : (field.defaultValue ?? '');
    else if (current === null || current === undefined)
      values[field.name] = row ? '' : (field.defaultValue ?? '');
    else values[field.name] = String(current);
  }
  return values;
}

/** Request body: typed values; on edit only the fields that may change. */
export function toBody(config: ResourceConfig, values: Values, editing: boolean) {
  const body: Record<string, unknown> = {};
  for (const field of config.fields) {
    if (editing && field.editable === false) continue;
    const raw = (values[field.name] ?? '').trim();
    if (field.kind === 'bool') body[field.name] = raw === 'true';
    else if (raw === '') body[field.name] = null;
    else if (field.kind === 'int')
      body[field.name] = Number.isInteger(Number(raw)) ? Number(raw) : raw;
    else body[field.name] = raw;
  }
  return body;
}
