import type { ExamReportOptions, ExamReportTable } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  SelectField,
  StatCard,
  Table,
  TableSkeleton,
  Td,
  Th,
  Tr,
  useToast,
  StatGrid,
  ErrorState,
} from '@educonnect/ui';
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  CircleCheck,
  CircleX,
  FileDown,
  FileSpreadsheet,
  UsersRound,
  ChartColumn,
  FileChartColumn,
} from 'lucide-react';
import { useSearchParams } from 'react-router';
import { AdminHeader, QueryBlock, LinkTabs } from '../../components/ListParts';
import { problemText } from '../../lib/admin';
import { saveFile } from '../../lib/attendance';
import { EXAM_STATUS_LABEL, examKeys, formatMarks } from '../../lib/exams';

const TABS = [
  { id: 'subject', label: 'Subject-wise' },
  { id: 'result-sheet', label: 'Result sheet' },
] as const;
type Kind = (typeof TABS)[number]['id'];
type Query = Record<string, string | undefined>;

/**
 * Subject-wise reports and result sheets, computed live with the grading rules of
 * each examination. Before publication they are marked provisional. The options
 * come from the API, so a teacher only ever sees their own subjects and class.
 */
export function ExamReportsPage() {
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab: Kind = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'subject';
  const options = useQuery({
    queryKey: examKeys.report('options', {}),
    queryFn: ({ signal }) => api.exams.reports.options(signal),
  });
  const p = (name: string) => params.get(name) ?? '';
  const set = (values: Record<string, string>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [name, value] of Object.entries(values)) {
          if (value) next.set(name, value);
          else next.delete(name);
        }
        return next;
      },
      { replace: true },
    );

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Examinations' }, { label: 'Reports' }]}
        title="Examination reports"
        description="Subject-wise marks with pass figures, and the result sheet of a class. Results not yet published are shown as provisional."
      />
      <LinkTabs label="Report type" tabs={TABS} current={tab} />
      <QueryBlock query={options} label="report options">
        {(o) =>
          tab === 'subject' ? (
            <SubjectTab options={o} p={p} set={set} />
          ) : (
            <ResultSheetTab options={o} p={p} set={set} />
          )
        }
      </QueryBlock>
    </>
  );
}

interface TabProps {
  options: ExamReportOptions;
  p(name: string): string;
  set(values: Record<string, string>): void;
}

function examLabel(e: {
  examination_name: string;
  course_code: string;
  semester_number: number;
  status: keyof typeof EXAM_STATUS_LABEL;
}) {
  return `${e.examination_name} · ${e.course_code} Sem ${e.semester_number} (${EXAM_STATUS_LABEL[e.status]})`;
}

function unique<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function SubjectTab({ options, p, set }: TabProps) {
  const { api } = useAuth();
  const exams = unique(options.papers, (x) => x.examination_id);
  const examId = p('examination_id');
  const papers = options.papers.filter((x) => x.examination_id === examId);
  const subjects = unique(papers, (x) => x.examination_subject_id);
  const paperId = p('examination_subject_id');
  const divisions = papers.filter((x) => x.examination_subject_id === paperId);
  const divisionId = p('division_id');
  // A teacher must name a division they are allowed; an administrator may see them all.
  const ready =
    paperId !== '' &&
    divisions.length > 0 &&
    (divisionId === ''
      ? options.all_divisions
      : divisions.some((d) => d.division_id === divisionId));
  const query: Query = {
    examination_subject_id: paperId,
    division_id: divisionId || undefined,
  };
  const report = useQuery({
    queryKey: examKeys.report('subject', query),
    queryFn: ({ signal }) =>
      api.exams.reports.subject(
        { examination_subject_id: paperId, division_id: divisionId || undefined },
        signal,
      ),
    enabled: ready,
  });

  if (options.papers.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<FileChartColumn className="size-5" aria-hidden />}
          title="No examination papers to report on"
          description="Reports appear once an examination you teach in is scheduled."
        />
      </Card>
    );
  }
  const s = report.data?.statistics;
  return (
    <>
      <Card className="mb-6">
        <CardBody className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <SelectField
            label="Examination"
            placeholder="Choose an examination"
            options={exams.map((e) => ({ value: e.examination_id, label: examLabel(e) }))}
            value={examId}
            onChange={(e) =>
              set({ examination_id: e.target.value, examination_subject_id: '', division_id: '' })
            }
          />
          <SelectField
            label="Subject"
            placeholder={examId ? 'Choose a subject' : 'Choose an examination first'}
            disabled={!examId}
            options={subjects.map((x) => ({
              value: x.examination_subject_id,
              label: `${x.subject_code} · ${x.subject_name}`,
            }))}
            value={paperId}
            onChange={(e) => set({ examination_subject_id: e.target.value, division_id: '' })}
          />
          <SelectField
            label="Division"
            placeholder={options.all_divisions ? 'All divisions' : 'Choose a division'}
            disabled={!paperId}
            options={divisions.map((d) => ({ value: d.division_id, label: d.division_code }))}
            value={divisionId}
            onChange={(e) => set({ division_id: e.target.value })}
          />
        </CardBody>
      </Card>
      {!ready ? (
        <Card>
          <EmptyState
            icon={<FileChartColumn className="size-5" aria-hidden />}
            title="Choose a paper"
            description="Pick the examination, subject and division to see the marks."
          />
        </Card>
      ) : (
        <>
          {s ? (
            <StatGrid columns={4} className="mb-6">
              <StatCard
                label="Appeared"
                value={s.appeared}
                hint={`of ${s.students} students · ${s.absent} absent`}
                icon={UsersRound}
                tone="brand"
              />
              <StatCard
                label="Passed"
                value={s.passed}
                hint={s.pass_percentage === null ? '' : `${formatMarks(s.pass_percentage)}%`}
                icon={CircleCheck}
                tone="success"
              />
              <StatCard
                label="Failed"
                value={s.failed}
                hint={s.incomplete ? `${s.incomplete} not entered yet` : undefined}
                icon={CircleX}
                tone={s.failed ? 'danger' : 'neutral'}
              />
              <StatCard
                label="Average"
                icon={ChartColumn}
                tone="accent"
                value={s.average === null ? '–' : formatMarks(s.average)}
                hint={
                  s.highest === null
                    ? undefined
                    : `Highest ${formatMarks(s.highest)} · lowest ${formatMarks(s.lowest ?? 0)}`
                }
              />
            </StatGrid>
          ) : null}
          <ReportTableCard report={report} kind="subject" query={query} />
        </>
      )}
    </>
  );
}

function ResultSheetTab({ options, p, set }: TabProps) {
  const { api } = useAuth();
  const examId = p('examination_id');
  const exam = options.examinations.find((e) => e.examination_id === examId);
  const divisionId = p('division_id');
  const ready =
    exam !== undefined &&
    (divisionId === '' ? options.all_divisions : exam.divisions.some((d) => d.id === divisionId));
  const query: Query = { examination_id: examId, division_id: divisionId || undefined };
  const report = useQuery({
    queryKey: examKeys.report('result-sheet', query),
    queryFn: ({ signal }) =>
      api.exams.reports.resultSheet(
        { examination_id: examId, division_id: divisionId || undefined },
        signal,
      ),
    enabled: ready,
  });

  if (options.examinations.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<FileChartColumn className="size-5" aria-hidden />}
          title="No result sheets for you"
          description="A result sheet covers a whole class. It is available to administrators and to the class teacher."
        />
      </Card>
    );
  }
  return (
    <>
      <Card className="mb-6">
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Examination"
            placeholder="Choose an examination"
            options={options.examinations.map((e) => ({
              value: e.examination_id,
              label: examLabel(e),
            }))}
            value={examId}
            onChange={(e) => set({ examination_id: e.target.value, division_id: '' })}
          />
          <SelectField
            label="Division"
            placeholder={options.all_divisions ? 'All divisions' : 'Choose your class'}
            disabled={!exam}
            options={(exam?.divisions ?? []).map((d) => ({ value: d.id, label: d.code }))}
            value={divisionId}
            onChange={(e) => set({ division_id: e.target.value })}
          />
        </CardBody>
      </Card>
      {!ready ? (
        <Card>
          <EmptyState
            icon={<FileChartColumn className="size-5" aria-hidden />}
            title="Choose an examination"
            description={
              options.all_divisions
                ? 'Pick an examination; leave the division empty for the whole semester.'
                : 'Pick an examination and your class.'
            }
          />
        </Card>
      ) : (
        <ReportTableCard report={report} kind="result-sheet" query={query} />
      )}
    </>
  );
}

function ReportTableCard({
  report,
  kind,
  query,
}: {
  report: UseQueryResult<{ table: ExamReportTable }>;
  kind: Kind;
  query: Query;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const exportFile = useMutation({
    mutationFn: (format: 'csv' | 'pdf') => api.exams.reports.download(kind, query, format),
    onSuccess: ({ blob, fileName }, format) => saveFile(blob, fileName ?? `exam-${kind}.${format}`),
    onError: (e) => toast.error('The report could not be exported', problemText(e)),
  });

  if (report.isPending) {
    return (
      <Card>
        <TableSkeleton rows={6} columns={6} label="Loading report" />
      </Card>
    );
  }
  if (report.isError) {
    return (
      <ErrorState
        title="The report could not be loaded"
        message={problemText(report.error)}
        onRetry={() => void report.refetch()}
      />
    );
  }
  const table = report.data.table;
  return (
    <Card>
      <CardHeader
        icon={FileChartColumn}
        title={table.title}
        description={
          <span className="grid gap-0.5">
            {table.subtitle.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<FileSpreadsheet className="size-4" aria-hidden />}
              loading={exportFile.isPending && exportFile.variables === 'csv'}
              disabled={exportFile.isPending}
              onClick={() => exportFile.mutate('csv')}
            >
              Export CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<FileDown className="size-4" aria-hidden />}
              loading={exportFile.isPending && exportFile.variables === 'pdf'}
              disabled={exportFile.isPending}
              onClick={() => exportFile.mutate('pdf')}
            >
              Export PDF
            </Button>
          </div>
        }
      />
      {table.rows.length === 0 ? (
        <EmptyState title="No students in this selection" />
      ) : (
        <div className={report.isFetching ? 'opacity-60' : undefined} aria-busy={report.isFetching}>
          <Table caption={table.title}>
            <thead>
              <tr>
                {table.columns.map((c, i) => (
                  <Th key={i} className={isNumeric(table, i) ? 'text-right' : undefined}>
                    {c}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, r) => (
                <Tr key={r}>
                  {row.map((cell, i) => (
                    <Td
                      key={i}
                      className={isNumeric(table, i) ? 'text-right tabular-nums' : undefined}
                    >
                      {cell === null || cell === '' ? '–' : cell}
                    </Td>
                  ))}
                </Tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Card>
  );
}

function isNumeric(table: ExamReportTable, index: number): boolean {
  const values = table.rows
    .map((r) => r[index])
    .filter((v) => v !== '' && v !== null && v !== 'AB' && v !== '-');
  return (
    values.length > 0 &&
    values.every((v) => typeof v === 'number' || /^-?[\d,]+(\.\d+)?%?$/.test(String(v)))
  );
}
