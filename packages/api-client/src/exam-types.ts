/**
 * Examinations and results (Phase 6). These mirror the JSON from /admin/exams/*,
 * /exams/* and /results/*. Totals, percentages, grades and pass/fail are computed by
 * the server; the client never calculates a result. Marks are numbers with up to two
 * decimals.
 */

export type ExamStatus = 'draft' | 'scheduled' | 'published' | 'cancelled';
export type SheetStatus = 'draft' | 'submitted';
export type SheetMode = 'entry' | 'correction' | 'post_publication' | 'read';
export type MarkPart = 'internal' | 'external';
export type ExamResult = 'pass' | 'fail';

export interface ExaminationType {
  id: string;
  code: string;
  name: string;
  description: string | null;
  has_internal: boolean;
  has_external: boolean;
  internal_max_marks: number | null;
  internal_passing_marks: number | null;
  external_max_marks: number | null;
  external_passing_marks: number | null;
  counts_in_progress: boolean;
  is_active: boolean;
  sort_order: number;
  examination_count: number;
}

export interface ExaminationTypeInput {
  code?: string;
  name?: string;
  description?: string | null;
  has_internal?: boolean;
  has_external?: boolean;
  internal_max_marks?: string | null;
  internal_passing_marks?: string | null;
  external_max_marks?: string | null;
  external_passing_marks?: string | null;
  counts_in_progress?: boolean;
  is_active?: boolean;
  sort_order?: number;
}

export interface GradingBand {
  label: string;
  min_percentage: number;
  grade_point: number | null;
  is_pass: boolean;
}

export interface GradingBandInput {
  label: string;
  min_percentage: string | number;
  grade_point?: string | number | null;
  is_pass: boolean;
}

export interface GradingScheme {
  id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  bands: GradingBand[];
  examination_count: number;
  /** Used by a published examination: the bands can no longer change. */
  locked: boolean;
}

export interface GradingSchemeInput {
  name?: string;
  description?: string | null;
  is_default?: boolean;
  bands?: GradingBandInput[];
}

export interface GradingPreset {
  key: string;
  name: string;
  description: string;
  bands: GradingBand[];
}

export interface Examination {
  id: string;
  name: string;
  description: string | null;
  status: ExamStatus;
  semester_id: string;
  semester_number: number;
  semester_name: string;
  course_id: string;
  course_code: string;
  course_name: string;
  academic_year_id: string;
  academic_year: string;
  examination_type_id: string;
  exam_type: string;
  exam_type_name: string;
  grading_scheme_id: string;
  grading_scheme_name: string;
  starts_on: string | null;
  ends_on: string | null;
  result_published_at: string | null;
  result_version: number;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
  paper_count: number;
}

export interface PaperParts {
  max_marks: number;
  passing_marks: number;
  internal_max_marks: number | null;
  internal_passing_marks: number | null;
  external_max_marks: number | null;
  external_passing_marks: number | null;
}

export interface SheetProgress {
  examination_subject_id: string;
  division_id: string;
  division_code: string;
  division_name: string;
  students: number;
  entered: number;
  status: SheetStatus;
  submitted_at: string | null;
  submitted_by_name: string | null;
  reopen_count: number | null;
  reopen_reason: string | null;
  teachers: string | null;
}

export interface ExamPaper extends PaperParts {
  id: string;
  examination_id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  subject_type: string;
  exam_date: string | null;
  start_time: string | null;
  end_time: string | null;
  venue: string | null;
  sheets?: SheetProgress[];
}

export interface ExamPaperInput {
  subject_id?: string;
  exam_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  venue?: string | null;
  passing_marks?: string | null;
  internal_max_marks?: string | null;
  internal_passing_marks?: string | null;
  external_max_marks?: string | null;
  external_passing_marks?: string | null;
}

export interface ExamReadiness {
  ready: boolean;
  issues: string[];
  sheets: number;
  submitted: number;
}

export interface PublicationSummary {
  id: string;
  version: number;
  action: 'published' | 'revised';
  reason: string | null;
  student_count: number;
  passed_count: number;
  failed_count: number;
  affected_count?: number;
  notification_count: number;
  published_at: string;
  published_by_name: string | null;
}

export interface PublicationDetail extends PublicationSummary {
  grading_bands: GradingBand[];
  affected: { student_id: string; full_name: string; enrollment_no: string }[];
}

export interface ExaminationDetail extends Examination {
  papers: ExamPaper[];
  bands: GradingBand[];
  readiness: ExamReadiness;
  publications: PublicationSummary[];
  /** Set by add-all. */
  added?: number;
  /** Set by publish. */
  publication?: PublicationResult;
}

export interface ExaminationInput {
  semester_id?: string;
  name?: string;
  examination_type_id?: string;
  grading_scheme_id?: string | null;
  starts_on?: string | null;
  ends_on?: string | null;
  description?: string | null;
}

export type ExaminationQuery = {
  status?: ExamStatus | '';
  semester_id?: string;
  course_id?: string;
  academic_year_id?: string;
  examination_type_id?: string;
  q?: string;
  page?: number;
  page_size?: number;
};

export interface PublicationResult {
  id: string;
  version: number;
  action: 'published' | 'revised';
  affected: number;
  notifications: number;
  students: number;
  passed: number;
  failed: number;
}

/** One subject of a computed or published result. */
export interface SubjectResult extends PaperParts {
  examination_subject_id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  internal_marks: number | null;
  external_marks: number | null;
  internal_absent: boolean;
  external_absent: boolean;
  total: number;
  percentage: number;
  grade: string | null;
  absent: boolean;
  passed: boolean;
  failed_parts: MarkPart[];
}

export interface ResultSummary {
  subjects: SubjectResult[];
  total_obtained: number;
  total_max: number;
  percentage: number;
  grade: string | null;
  grade_point: number | null;
  result: ExamResult;
  subjects_passed: number;
  subjects_failed: number;
}

export interface StudentResultRow extends ResultSummary {
  student_id: string;
  full_name: string;
  enrollment_no: string;
  roll_no: number;
  division_id: string;
  division_code: string;
  complete: boolean;
}

export interface ResultPreview {
  exam: Examination;
  papers: ExamPaper[];
  bands: GradingBand[];
  readiness: ExamReadiness;
  statistics: {
    students: number;
    passed: number;
    failed: number;
    pass_percentage: number | null;
    by_grade: Record<string, number>;
  };
  students: StudentResultRow[];
}

// ------------------------------------------------------------------ mark sheets

export interface MarkSheetSummary {
  examination_id: string;
  examination_name: string;
  examination_status: ExamStatus;
  exam_type_name: string;
  course_code: string;
  semester_number: number;
  examination_subject_id: string;
  subject_code: string;
  subject_name: string;
  exam_date: string | null;
  division_id: string;
  division_code: string;
  division_name: string;
  status: SheetStatus;
  submitted_at: string | null;
  reopen_count: number | null;
  reopen_reason: string | null;
  students: number;
  entered: number;
}

export interface MarkRow {
  student_id: string;
  full_name: string;
  enrollment_no: string;
  roll_no: number;
  mark_id: string | null;
  internal_marks: number | null;
  external_marks: number | null;
  internal_absent: boolean | null;
  external_absent: boolean | null;
  remarks: string | null;
  change_count: number | null;
  updated_at: string | null;
  total: number | null;
  complete: boolean;
  passed: boolean | null;
  grade: string | null;
}

export interface SubjectStatistics {
  students: number;
  appeared: number;
  absent: number;
  incomplete: number;
  passed: number;
  failed: number;
  pass_percentage: number | null;
  highest: number | null;
  lowest: number | null;
  average: number | null;
}

export interface MarkSheet {
  exam: Pick<
    Examination,
    | 'id'
    | 'name'
    | 'status'
    | 'exam_type'
    | 'exam_type_name'
    | 'course_code'
    | 'semester_number'
    | 'academic_year'
    | 'result_published_at'
    | 'result_version'
    | 'grading_scheme_name'
  >;
  paper: ExamPaper;
  division: { id: string; code: string; name: string };
  sheet: {
    id?: string;
    status: SheetStatus;
    submitted_at?: string | null;
    submitted_by_name?: string | null;
    reopened_at?: string | null;
    reopened_by_name?: string | null;
    reopen_reason?: string | null;
    reopen_count: number;
  };
  mode: SheetMode;
  read_only_reason: string | null;
  reason_required: boolean;
  can_submit: boolean;
  can_reopen: boolean;
  complete: boolean;
  students: MarkRow[];
  summary: SubjectStatistics;
  /** Set by save. */
  saved?: number;
  revision?: PublicationResult | null;
}

export interface MarkEntryInput {
  student_id: string;
  internal_marks?: string | number | null;
  external_marks?: string | number | null;
  internal_absent?: boolean;
  external_absent?: boolean;
  remarks?: string | null;
}

export interface MarkChange {
  id: string;
  student_id: string;
  full_name: string;
  enrollment_no: string;
  stage: 'entry' | 'correction' | 'post_publication';
  old_internal_marks: number | null;
  new_internal_marks: number | null;
  old_external_marks: number | null;
  new_external_marks: number | null;
  old_internal_absent: boolean | null;
  new_internal_absent: boolean;
  old_external_absent: boolean | null;
  new_external_absent: boolean;
  old_remarks: string | null;
  new_remarks: string | null;
  reason: string | null;
  changed_at: string;
  changed_by_name: string | null;
}

// ------------------------------------------------------------------ reports

export interface ExamReportTable {
  title: string;
  subtitle: string[];
  columns: string[];
  rows: (string | number | null)[][];
}

export interface ExamReportOptions {
  /** Paper x division pairs the caller may open a subject-wise report for. */
  papers: {
    examination_id: string;
    examination_name: string;
    status: ExamStatus;
    course_code: string;
    semester_number: number;
    examination_subject_id: string;
    subject_code: string;
    subject_name: string;
    division_id: string;
    division_code: string;
  }[];
  /** Examinations with a result sheet the caller may open, and for which divisions. */
  examinations: {
    examination_id: string;
    examination_name: string;
    status: ExamStatus;
    course_code: string;
    semester_number: number;
    divisions: { id: string; code: string }[];
  }[];
  /** True for administrators: a result sheet may cover every division. */
  all_divisions: boolean;
}

export interface SubjectExamReport {
  exam: Pick<Examination, 'id' | 'name' | 'status' | 'course_code' | 'semester_number'>;
  paper: ExamPaper;
  statistics: SubjectStatistics;
  students: (SubjectResult & {
    student_id: string;
    full_name: string;
    enrollment_no: string;
    roll_no: number;
    division_code: string;
    complete: boolean;
  })[];
  table: ExamReportTable;
}

export interface ResultSheetReport {
  exam: Pick<Examination, 'id' | 'name' | 'status' | 'course_code' | 'semester_number'>;
  papers: ExamPaper[];
  students: StudentResultRow[];
  table: ExamReportTable;
}

// ------------------------------------------------------------------ families

export interface PublishedResultBrief {
  examination_id: string;
  examination_name: string;
  exam_type_name: string;
  semester_number: number;
  academic_year: string;
  starts_on: string | null;
  ends_on: string | null;
  percentage: number;
  grade: string | null;
  result: ExamResult;
  total_obtained: number;
  total_max: number;
  published_at: string;
  result_published_at: string;
  version: number;
  revised: boolean;
  subjects_failed: number | null;
}

export interface UpcomingPaper {
  subject_code: string;
  subject_name: string;
  exam_date: string | null;
  start_time: string | null;
  end_time: string | null;
  venue: string | null;
  max_marks: number;
  internal_max_marks: number | null;
  external_max_marks: number | null;
}

export interface UpcomingExamination {
  id: string;
  name: string;
  exam_type_name: string;
  starts_on: string | null;
  ends_on: string | null;
  description: string | null;
  semester_number: number;
  papers: UpcomingPaper[];
}

export interface ResultStudent {
  id: string;
  full_name: string;
  enrollment_no: string;
  course_code: string;
}

export interface PortalResultChild {
  student_id: string;
  full_name: string;
  enrollment_no: string;
  published_count: number;
  upcoming_count: number;
  latest: PublishedResultBrief | null;
}

export interface PortalResultsView {
  student: ResultStudent;
  results: PublishedResultBrief[];
  upcoming: UpcomingExamination[];
}

export interface PortalExamResult extends PublishedResultBrief {
  student: ResultStudent;
  detail: ResultSummary & {
    examination: {
      name: string;
      exam_type: string;
      exam_type_name: string;
      course_code: string;
      semester_number: number;
      academic_year: string;
      starts_on: string | null;
      ends_on: string | null;
      grading_scheme_name: string;
    };
    division_code: string;
    roll_no: number;
  };
  /** The college allows printing published results (A-200). */
  printable?: boolean;
}

export interface ProgressPoint {
  examination_id: string;
  examination_name: string;
  total: number;
  max_marks: number;
  percentage: number;
  passed: boolean;
  grade: string | null;
}

export interface ProgressView {
  student: ResultStudent;
  examinations: PublishedResultBrief[];
  subjects: { subject_code: string; subject_name: string; points: ProgressPoint[] }[];
  average_percentage: number | null;
  passed_count: number;
  failed_count: number;
}
