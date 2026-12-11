import type { ReportFormat, ReportTable } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  SelectField,
  Table,
  TableSkeleton,
  Td,
  TextField,
  Th,
  Tr,
  cx,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { FileDown, FileSpreadsheet, Search } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import { problemText } from '../../lib/admin';
import {
  attendanceKeys,
  monthOf,
  saveFile,
  useAttendanceOptions,
  type Choice,
} from '../../lib/attendance';

const TABS = [
  { id: 'daily', label: 'Daily' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'subject', label: 'Subject-wise' },
  { id: 'student', label: 'Student history' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/**
 * Attendance reports computed live from the records, each exportable as CSV or
 * PDF. The server applies the college's attendance policy and the caller's scope.
 */
export function AttendanceReportsPage() {
  const [params, setParams] = useSearchParams();
  const tab: TabId = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'daily') as TabId;
  const options = useAttendanceOptions();

  function set(changes: Record<string, string>) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  }

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Attendance' }, { label: 'Reports' }]}
        title="Attendance reports"
        description="Daily, monthly, subject-wise and per-student attendance, calculated from the marked records."
      />
      <nav aria-label="Report type" className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <Link
            key={t.id}
            to={`?tab=${t.id}`}
            replace
            aria-current={tab === t.id ? 'page' : undefined}
            className={cx(
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium',
              tab === t.id
                ? 'border-brand-700 text-brand-800'
                : 'border-transparent text-ink-muted hover:text-ink',
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <QueryBlock query={options} label="your classes">
        {(o) => {
          const divisions: Choice[] = [];
          for (const c of o.classes) {
            if (!divisions.some((d) => d.value === c.division_id)) {
              divisions.push({
                value: c.division_id,
                label: `${c.division_code} · ${c.course_code} Sem ${c.semester_number} (${c.academic_year})`,
              });
            }
          }
          const subjectsOf = (division: string): Choice[] =>
            o.classes
              .filter((c) => c.division_id === division)
              .map((c) => ({
                value: c.subject_id,
                label: `${c.subject_code} · ${c.subject_name}`,
              }));
          const p = (name: string) => params.get(name) ?? '';
          if (tab === 'daily') {
            return (
              <DailyReport
                date={p('date') || o.today}
                division={p('division')}
                subject={p('subject')}
                divisions={divisions}
                subjects={subjectsOf(p('division'))}
                today={o.today}
                set={set}
              />
            );
          }
          if (tab === 'monthly') {
            return (
              <MonthlyReport
                month={p('month') || monthOf(o.today)}
                division={p('division') || divisions[0]?.value || ''}
                subject={p('subject')}
                divisions={divisions}
                subjects={subjectsOf(p('division') || divisions[0]?.value || '')}
                set={set}
              />
            );
          }
          if (tab === 'subject') {
            const division = p('division') || divisions[0]?.value || '';
            const subjects = subjectsOf(division);
            return (
              <SubjectReport
                division={division}
                subject={
                  subjects.some((s) => s.value === p('subject'))
                    ? p('subject')
                    : (subjects[0]?.value ?? '')
                }
                from={p('from')}
                to={p('to')}
                divisions={divisions}
                subjects={subjects}
                set={set}
              />
            );
          }
          return (
            <StudentReport
              student={p('student')}
              semester={p('semester')}
              from={p('from')}
              to={p('to')}
              set={set}
            />
          );
        }}
      </QueryBlock>
    </>
  );
}

type Setter = (changes: Record<string, string>) => void;

function Filters({ children }: { children: ReactNode }) {
  return (
    <Card className="mb-6">
      <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{children}</CardBody>
    </Card>
  );
}

function DailyReport(props: {
  date: string;
  division: string;
  subject: string;
  divisions: Choice[];
  subjects: Choice[];
  today: string;
  set: Setter;
}) {
  const { api } = useAuth();
  const query = {
    date: props.date,
    division_id: props.division || undefined,
    subject_id: props.subject || undefined,
  };
  const report = useQuery({
    queryKey: attendanceKeys.report('daily', query),
    queryFn: ({ signal }) => api.attendance.reports.daily(query, signal),
  });
  return (
    <>
      <Filters>
        <TextField
          label="Date"
          type="date"
          value={props.date}
          max={props.today}
          onChange={(e) => e.target.value && props.set({ date: e.target.value })}
        />
        <SelectField
          label="Division"
          placeholder="All my classes (summary)"
          options={props.divisions}
          value={props.division}
          onChange={(e) => props.set({ division: e.target.value, subject: '' })}
        />
        <SelectField
          label="Subject"
          placeholder="All subjects"
          options={props.subjects}
          value={props.subject}
          disabled={!props.division}
          onChange={(e) => props.set({ subject: e.target.value })}
        />
      </Filters>
      <ReportView
        report={report}
        kind="daily"
        query={query}
        empty="No lectures were recorded on this day."
      />
    </>
  );
}

function MonthlyReport(props: {
  month: string;
  division: string;
  subject: string;
  divisions: Choice[];
  subjects: Choice[];
  set: Setter;
}) {
  const { api } = useAuth();
  const query = {
    division_id: props.division,
    month: props.month,
    subject_id: props.subject || undefined,
  };
  const report = useQuery({
    queryKey: attendanceKeys.report('monthly', query),
    queryFn: ({ signal }) => api.attendance.reports.monthly(query, signal),
    enabled: Boolean(props.division && props.month),
  });
  return (
    <>
      <Filters>
        <TextField
          label="Month"
          type="month"
          value={props.month}
          onChange={(e) => e.target.value && props.set({ month: e.target.value })}
        />
        <SelectField
          label="Division"
          options={props.divisions}
          value={props.division}
          onChange={(e) => props.set({ division: e.target.value, subject: '' })}
        />
        <SelectField
          label="Subject"
          placeholder="All my subjects"
          options={props.subjects}
          value={props.subject}
          onChange={(e) => props.set({ subject: e.target.value })}
        />
      </Filters>
      <ReportView
        report={report}
        kind="monthly"
        query={query}
        empty="No students were enrolled in this division during the month."
      />
    </>
  );
}

function SubjectReport(props: {
  division: string;
  subject: string;
  from: string;
  to: string;
  divisions: Choice[];
  subjects: Choice[];
  set: Setter;
}) {
  const { api } = useAuth();
  const query = {
    division_id: props.division,
    subject_id: props.subject,
    from: props.from || undefined,
    to: props.to || undefined,
  };
  const report = useQuery({
    queryKey: attendanceKeys.report('subject', query),
    queryFn: ({ signal }) => api.attendance.reports.subject(query, signal),
    enabled: Boolean(props.division && props.subject),
  });
  return (
    <>
      <Filters>
        <SelectField
          label="Division"
          options={props.divisions}
          value={props.division}
          onChange={(e) => props.set({ division: e.target.value, subject: '' })}
        />
        <SelectField
          label="Subject"
          options={props.subjects}
          value={props.subject}
          onChange={(e) => props.set({ subject: e.target.value })}
        />
        <TextField
          label="From"
          type="date"
          value={props.from}
          onChange={(e) => props.set({ from: e.target.value })}
        />
        <TextField
          label="To"
          type="date"
          value={props.to}
          onChange={(e) => props.set({ to: e.target.value })}
        />
      </Filters>
      <ReportView
        report={report}
        kind="subject"
        query={query}
        empty="No students are enrolled in this division."
      />
    </>
  );
}

function StudentReport(props: {
  student: string;
  semester: string;
  from: string;
  to: string;
  set: Setter;
}) {
  const { api } = useAuth();
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const results = useQuery({
    queryKey: ['students', 'picker', search],
    queryFn: ({ signal }) => api.students.list({ q: search, page_size: 10 }, signal),
    enabled: search.length >= 2,
  });
  const query = {
    semester_id: props.semester || undefined,
    from: props.from || undefined,
    to: props.to || undefined,
  };
  const report = useQuery({
    queryKey: attendanceKeys.report(`student:${props.student}`, query),
    queryFn: ({ signal }) => api.attendance.reports.student(props.student, query, signal),
    enabled: Boolean(props.student),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    setSearch(draft.trim());
  }

  return (
    <>
      <Card className="mb-6">
        <CardBody className="grid gap-4">
          <form role="search" onSubmit={submit} className="flex flex-wrap items-end gap-2">
            <TextField
              label="Find a student"
              type="search"
              placeholder="Name or enrollment number"
              className="min-w-60 flex-1"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button
              type="submit"
              variant="secondary"
              leadingIcon={<Search className="size-4" aria-hidden />}
            >
              Search
            </Button>
          </form>
          {search.length >= 2 ? (
            results.isPending ? (
              <p className="text-sm text-ink-muted">Searching…</p>
            ) : results.isError ? (
              <Alert tone="danger">{problemText(results.error)}</Alert>
            ) : results.data.items.length === 0 ? (
              <p className="text-sm text-ink-muted">No students match “{search}”.</p>
            ) : (
              <ul className="flex flex-wrap gap-2" aria-label="Matching students">
                {results.data.items.map((s) => (
                  <li key={s.id}>
                    <Button
                      variant={s.id === props.student ? 'primary' : 'secondary'}
                      size="sm"
                      aria-pressed={s.id === props.student}
                      onClick={() => props.set({ student: s.id, semester: '' })}
                    >
                      {s.full_name} · {s.enrollment_no}
                    </Button>
                  </li>
                ))}
              </ul>
            )
          ) : null}
          {report.data ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <SelectField
                label="Semester"
                options={report.data.semesters.map((s) => ({
                  value: s.id,
                  label: `${s.course_code} Sem ${s.number} · ${s.division_code} (${s.academic_year})`,
                }))}
                value={report.data.semester_id ?? ''}
                onChange={(e) => props.set({ semester: e.target.value })}
              />
              <TextField
                label="From"
                type="date"
                value={props.from}
                onChange={(e) => props.set({ from: e.target.value })}
              />
              <TextField
                label="To"
                type="date"
                value={props.to}
                onChange={(e) => props.set({ to: e.target.value })}
              />
            </div>
          ) : null}
        </CardBody>
      </Card>
      {props.student ? (
        <ReportView
          report={report}
          kind={`students/${props.student}`}
          query={query}
          empty="No attendance has been recorded for this student in this semester."
        />
      ) : (
        <Card>
          <EmptyState
            title="Choose a student"
            description="Search by name or enrollment number to see their attendance history."
          />
        </Card>
      )}
    </>
  );
}

/** Renders a report's table and offers the same table as CSV or PDF. */
function ReportView({
  report,
  kind,
  query,
  empty,
}: {
  report: UseQueryResult<{ table: ReportTable }>;
  kind: string;
  query: Record<string, string | undefined>;
  empty: string;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const exportFile = useMutation({
    mutationFn: (format: ReportFormat) => api.attendance.reports.download(kind, query, format),
    onSuccess: ({ blob, fileName }, format) =>
      saveFile(blob, fileName ?? `attendance-report.${format}`),
    onError: (e) => toast.error('The report could not be exported', problemText(e)),
  });

  if (report.fetchStatus === 'idle' && report.isPending) return null;
  if (report.isPending) {
    return (
      <Card>
        <TableSkeleton rows={6} columns={5} label="Loading report" />
      </Card>
    );
  }
  if (report.isError) {
    return (
      <Alert tone="danger" title="The report could not be loaded">
        {problemText(report.error)}
      </Alert>
    );
  }
  const table = report.data.table;
  return (
    <Card>
      <CardHeader
        title={table.title}
        description={
          <span className="grid gap-0.5">
            {table.subtitle.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </span>
        }
        actions={
          <div className="flex gap-2">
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
        <EmptyState title={empty} />
      ) : (
        <div className={report.isFetching ? 'opacity-60' : undefined} aria-busy={report.isFetching}>
          <Table caption={table.title}>
            <thead>
              <tr>
                {table.columns.map((c, i) => (
                  <Th key={i} className={isNumericColumn(table, i) ? 'text-right' : undefined}>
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
                      className={cx(
                        isNumericColumn(table, i) && 'text-right tabular-nums',
                        cell === 'Short' && 'font-semibold text-danger',
                        cell === 'A' && 'font-semibold text-danger',
                      )}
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

function isNumericColumn(table: ReportTable, index: number): boolean {
  const values = table.rows.map((r) => r[index]).filter((v) => v !== '' && v !== null);
  return (
    values.length > 0 &&
    values.every((v) => typeof v === 'number' || /^-?\d+(\.\d+)?%?$|^\d+\/\d+$/.test(String(v)))
  );
}
