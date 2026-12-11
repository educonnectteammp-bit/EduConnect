import type { ExaminationQuery } from '@educonnect/api-client';

export {
  EXAM_STATUS_LABEL,
  EXAM_STATUS_TONE,
  PART_LABEL,
  RESULT_LABEL,
  RESULT_TONE,
  SHEET_STATUS_LABEL,
  formatMarks,
  partText,
  timeRange,
} from '@educonnect/screens';

export const examKeys = {
  all: ['exams'] as const,
  list: (query: ExaminationQuery) => ['exams', 'list', query] as const,
  detail: (id: string) => ['exams', 'detail', id] as const,
  results: (id: string) => ['exams', 'results', id] as const,
  publications: (id: string) => ['exams', 'publications', id] as const,
  types: ['exams', 'types'] as const,
  schemes: ['exams', 'schemes'] as const,
  presets: ['exams', 'presets'] as const,
  sheets: (query: object) => ['exams', 'sheets', query] as const,
  sheet: (paperId: string, divisionId: string) => ['exams', 'sheet', paperId, divisionId] as const,
  history: (paperId: string, divisionId: string) =>
    ['exams', 'history', paperId, divisionId] as const,
  report: (kind: string, query: object) => ['exams', 'report', kind, query] as const,
};

export const EXAM_STATUS_FILTERS = [
  { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'published', label: 'Results published' },
  { value: 'cancelled', label: 'Cancelled' },
];
