import {
  ApiClientError,
  type ReportDefinition,
  type ReportFilterName,
  type ReportFilters,
  type ReportOptions,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate } from '@educonnect/screens';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmailText,
  SelectField,
  Table,
  TableSkeleton,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
  IconTile,
  type AccentTone,
  ErrorState,
  EmptyState,
  StatusPage,
  buttonStyles,
  cx,
} from '@educonnect/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  FileDown,
  FileSpreadsheet,
  Play,
  FileChartColumn,
  ChevronRight,
  type LucideIcon,
  GraduationCap,
  CalendarCheck,
  IndianRupee,
  Trophy,
  FileText,
  Send,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import { problemText } from '../../lib/admin';
import { saveFile } from '../../lib/attendance';

const PREVIEW_ROWS = 200;

const catalogueKey = ['reports', 'catalogue'] as const;
const optionsKey = ['reports', 'options'] as const;

function useCatalogue() {
  const { api } = useAuth();
  return useQuery({
    queryKey: catalogueKey,
    queryFn: ({ signal }) => api.admin.reports.catalogue(signal),
    staleTime: Infinity,
  });
}

/** Icon and colour of each group of reports; a group added later gets the plain one. */
const GROUP_LOOK: Record<string, { icon: LucideIcon; tone: AccentTone }> = {
  Students: { icon: GraduationCap, tone: 'info' },
  Attendance: { icon: CalendarCheck, tone: 'success' },
  Fees: { icon: IndianRupee, tone: 'accent' },
  Examinations: { icon: Trophy, tone: 'brand' },
  'Forms and documents': { icon: FileText, tone: 'warning' },
  Communication: { icon: Send, tone: 'info' },
};
const groupLook = (group: string) =>
  GROUP_LOOK[group] ?? { icon: FileChartColumn, tone: 'neutral' as const };

/** The fourteen reports, grouped. */
export function ReportsPage() {
  const catalogue = useCatalogue();
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Reports' }]}
        title="Reports"
        description="Every report is computed from the records when you run it, and downloads as CSV or PDF. Downloads are recorded in the audit log."
      />
      <QueryBlock query={catalogue} label="reports">
        {(reports) => {
          const groups = [...new Set(reports.map((r) => r.group))];
          if (!groups.length)
            return (
              <EmptyState
                icon={<FileChartColumn aria-hidden />}
                title="No reports for you"
                description="Your role has no reports to run."
              />
            );
          return (
            <div className="space-y-8">
              {groups.map((group) => (
                <section key={group} aria-labelledby={`group-${group}`}>
                  <h2 id={`group-${group}`} className="mb-3 text-xl font-semibold text-ink">
                    {group}
                  </h2>
                  <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {reports
                      .filter((r) => r.group === group)
                      .map((r) => (
                        <li key={r.key}>
                          <Link
                            to={`/reports/${r.key}`}
                            className="group flex h-full items-start gap-4 rounded-card border border-line bg-surface p-5 shadow-card transition-[box-shadow,border-color] hover:border-brand-300 hover:shadow-raised"
                          >
                            <IconTile {...groupLook(group)} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-base font-semibold text-ink group-hover:text-brand-700">
                                {r.title}
                              </span>
                              <span className="mt-1 block text-sm text-ink-muted">
                                {r.description}
                              </span>
                            </span>
                            <ChevronRight
                              className="mt-1 size-4 shrink-0 text-ink-faint group-hover:text-brand-700"
                              aria-hidden
                            />
                          </Link>
                        </li>
                      ))}
                  </ul>
                </section>
              ))}
            </div>
          );
        }}
      </QueryBlock>
    </>
  );
}

const LABELS: Record<ReportFilterName, string> = {
  from: 'From',
  to: 'To',
  academic_year_id: 'Academic year',
  semester_id: 'Semester',
  department_id: 'Department',
  course_id: 'Course',
  division_id: 'Division',
  subject_id: 'Subject',
  student_id: 'Student',
  notification_type: 'Notification type',
  delivery_status: 'Delivery status',
  channel: 'Channel',
  examination_id: 'Examination',
  form_id: 'Form',
  parent_id: 'Guardian',
  status: 'Status',
};

/** Reports whose date filters mean something more specific. */
const DATE_LABELS: Record<string, Partial<Record<'from' | 'to', string>>> = {
  'attendance-daily': { from: 'Day' },
  'attendance-monthly': { from: 'Month (any day in it)' },
  'fee-pending': { from: 'Due from', to: 'Due until' },
  'form-submissions': { from: 'Submitted from', to: 'Submitted until' },
  'academic-performance': { from: 'Examinations starting from', to: 'Starting until' },
};

const sentence = (value: string) =>
  (value.charAt(0).toUpperCase() + value.slice(1)).replaceAll('_', ' ');

/** One report: its own filters only, a preview and the downloads. */
export function ReportPage() {
  const { reportKey = '' } = useParams();
  const { api } = useAuth();
  const catalogue = useCatalogue();
  const options = useQuery({
    queryKey: optionsKey,
    queryFn: ({ signal }) => api.admin.reports.options(signal),
    staleTime: 5 * 60_000,
  });
  const definition = catalogue.data?.find((r) => r.key === reportKey);

  if (catalogue.isSuccess && !definition) {
    return (
      <StatusPage
        code="404"
        title="Report not found"
        description="There is no such report."
        action={
          <Link to="/reports" className={buttonStyles()}>
            Choose a report
          </Link>
        }
      />
    );
  }
  return (
    <QueryBlock
      query={catalogue}
      label="report"
      page={{ title: 'Report', crumbs: [{ label: 'Reports', to: '/reports' }] }}
    >
      {() =>
        definition ? (
          <QueryBlock
            query={options}
            label="filters"
            page={{ title: definition.title, crumbs: [{ label: 'Reports', to: '/reports' }] }}
          >
            {(opts) => <ReportView key={definition.key} definition={definition} options={opts} />}
          </QueryBlock>
        ) : null
      }
    </QueryBlock>
  );
}

function ReportView({
  definition,
  options,
}: {
  definition: ReportDefinition;
  options: ReportOptions;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const applied: ReportFilters = {};
  for (const name of definition.filters) {
    const value = params.get(name);
    if (value) applied[name] = value;
  }
  const [draft, setDraft] = useState<ReportFilters>(applied);
  const missing = definition.required.filter((name) => !applied[name]);
  const report = useQuery({
    queryKey: ['reports', definition.key, applied],
    queryFn: ({ signal }) => api.admin.reports.run(definition.key, applied, signal),
    enabled: missing.length === 0,
    retry: false,
  });
  const exportFile = useMutation({
    mutationFn: (format: 'csv' | 'pdf') =>
      api.admin.reports.download(definition.key, applied, format),
    onSuccess: ({ blob, fileName }, format) =>
      saveFile(blob, fileName ?? `${definition.key}.${format}`),
    onError: (e) => toast.error('The report could not be downloaded', problemText(e)),
  });

  const run = (e: FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(draft)) if (v) next.set(k, v);
    setParams(next);
  };
  const change = (name: ReportFilterName, value: string) => {
    setDraft((current) => {
      const next = { ...current, [name]: value || undefined };
      // A narrower choice that no longer fits the wider one is cleared.
      if (name === 'department_id') next.course_id = undefined;
      if (name === 'department_id' || name === 'course_id' || name === 'academic_year_id') {
        next.semester_id = undefined;
        next.division_id = undefined;
        next.subject_id = undefined;
      }
      if (name === 'semester_id') next.division_id = undefined;
      return next;
    });
  };
  const errors =
    report.error instanceof ApiClientError && report.error.details
      ? (report.error.details as Record<string, string[]>)
      : {};

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Reports', to: '/reports' }, { label: definition.title }]}
        title={definition.title}
        description={definition.description}
      />
      <Card className="mb-6">
        <CardBody>
          <form noValidate onSubmit={run} aria-label="Report filters">
            <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
              {definition.filters.map((name) => (
                <FilterField
                  key={name}
                  name={name}
                  definition={definition}
                  options={options}
                  draft={draft}
                  error={errors[name]}
                  onChange={(value) => change(name, value)}
                />
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button type="submit" leadingIcon={<Play className="size-4" aria-hidden />}>
                Run report
              </Button>
              {definition.required.length ? (
                <p className="text-xs text-ink-muted">
                  Required: {definition.required.map((n) => labelOf(definition, n)).join(', ')}.
                </p>
              ) : null}
            </div>
          </form>
        </CardBody>
      </Card>

      {missing.length ? (
        <Alert tone="info">
          Choose {missing.map((n) => labelOf(definition, n).toLowerCase()).join(' and ')}, then run
          the report.
        </Alert>
      ) : report.isPending ? (
        <Card>
          <TableSkeleton rows={6} columns={5} label="Running report" />
        </Card>
      ) : report.isError ? (
        <ErrorState
          title="The report could not be run"
          message={problemText(report.error)}
          onRetry={() => void report.refetch()}
        />
      ) : (
        <Card>
          <CardHeader
            icon={FileChartColumn}
            tone={groupLook(definition.group).tone}
            title={report.data.table.title}
            description={
              <span className="grid gap-0.5">
                {report.data.table.subtitle.map((line) => (
                  <span key={line}>{line}</span>
                ))}
                <span>Generated {formatDate(report.data.generated_on)}</span>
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
                  Download CSV
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={<FileDown className="size-4" aria-hidden />}
                  loading={exportFile.isPending && exportFile.variables === 'pdf'}
                  disabled={exportFile.isPending}
                  onClick={() => exportFile.mutate('pdf')}
                >
                  Download PDF
                </Button>
              </div>
            }
          />
          {report.data.table.rows.length === 0 ? (
            <CardBody>
              <p className="text-sm text-ink-muted">No records match these filters.</p>
            </CardBody>
          ) : (
            <>
              {report.data.table.rows.length > PREVIEW_ROWS ? (
                <p className="px-5 pb-2 text-xs text-ink-muted">
                  Showing the first {PREVIEW_ROWS} of {report.data.table.rows.length} rows. The
                  download has every row.
                </p>
              ) : null}
              <div className="relative overflow-x-auto [contain:inline-size]">
                <Table caption={report.data.table.title}>
                  <thead>
                    <tr>
                      {report.data.table.columns.map((c) => (
                        <Th key={c}>{c}</Th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.table.rows.slice(0, PREVIEW_ROWS).map((row, i) => (
                      // Rows have no id of their own; the order is fixed by the report.
                      <Tr key={i}>
                        {row.map((cell, j) => (
                          // Long text (subjects, reasons, addresses) wraps; dates and numbers do not.
                          <Td
                            key={j}
                            className={cx(
                              'tabular-nums',
                              String(cell ?? '').length > 24
                                ? '@min-[36rem]/table:min-w-40'
                                : 'whitespace-nowrap',
                            )}
                          >
                            <EmailText text={cell ?? ''} />
                          </Td>
                        ))}
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </>
          )}
        </Card>
      )}
    </>
  );
}

function labelOf(definition: ReportDefinition, name: ReportFilterName): string {
  if (name === 'from' || name === 'to') return DATE_LABELS[definition.key]?.[name] ?? LABELS[name];
  return LABELS[name];
}

function FilterField({
  name,
  definition,
  options,
  draft,
  error,
  onChange,
}: {
  name: ReportFilterName;
  definition: ReportDefinition;
  options: ReportOptions;
  draft: ReportFilters;
  error?: string[];
  onChange(value: string): void;
}) {
  const label = labelOf(definition, name);
  const value = draft[name] ?? '';
  const select = (choices: { value: string; label: string }[], any = 'Any') => (
    <SelectField
      label={label}
      value={value}
      error={error}
      onChange={(e) => onChange(e.target.value)}
      options={[
        { value: '', label: definition.required.includes(name) ? 'Choose…' : any },
        ...choices,
      ]}
    />
  );
  const course = options.courses.find((c) => c.id === draft.course_id);
  const semesters = options.semesters.filter(
    (s) =>
      (!draft.academic_year_id || s.academic_year_id === draft.academic_year_id) &&
      (!draft.course_id || s.course_id === draft.course_id) &&
      (!draft.department_id ||
        options.courses.some(
          (c) => c.id === s.course_id && c.department_id === draft.department_id,
        )),
  );
  const semesterIds = new Set(semesters.map((s) => s.id));

  switch (name) {
    case 'from':
    case 'to':
      return (
        <TextField
          label={label}
          type="date"
          value={value}
          error={error}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'academic_year_id':
      return select(options.academic_years.map((y) => ({ value: y.id, label: y.label })));
    case 'department_id':
      return select(options.departments.map((d) => ({ value: d.id, label: d.name })));
    case 'course_id':
      return select(
        options.courses
          .filter((c) => !draft.department_id || c.department_id === draft.department_id)
          .map((c) => ({ value: c.id, label: `${c.code} ${c.name}` })),
      );
    case 'semester_id':
      return select(
        semesters.map((s) => ({
          value: s.id,
          label: `${s.course_code} semester ${s.number} (${s.academic_year})`,
        })),
      );
    case 'division_id':
      return select(
        options.divisions
          .filter((d) =>
            draft.semester_id
              ? d.semester_id === draft.semester_id
              : semesterIds.has(d.semester_id),
          )
          .map((d) => {
            const s = options.semesters.find((x) => x.id === d.semester_id);
            return {
              value: d.id,
              label: s
                ? `${d.code} (${s.course_code} sem ${s.number}, ${s.academic_year})`
                : d.code,
            };
          }),
      );
    case 'subject_id':
      return select(
        options.subjects
          .filter((s) => !course || s.course_id === course.id)
          .map((s) => ({ value: s.id, label: `${s.code} ${s.name}` })),
      );
    case 'examination_id':
      return select(
        options.examinations
          .filter((e) => !draft.semester_id || e.semester_id === draft.semester_id)
          .map((e) => ({
            value: e.id,
            label: `${e.name}${e.starts_on ? ` (${formatDate(e.starts_on)})` : ''}${e.status === 'published' ? '' : ` · ${sentence(e.status).toLowerCase()}`}`,
          })),
      );
    case 'form_id':
      return select(options.forms.map((f) => ({ value: f.id, label: f.title })));
    case 'notification_type':
      return select(options.notification_types);
    case 'delivery_status':
      return select(options.delivery_statuses.map((s) => ({ value: s, label: sentence(s) })));
    case 'channel':
      return select([
        { value: 'email', label: 'Email' },
        { value: 'whatsapp', label: 'WhatsApp' },
        { value: 'push', label: 'Mobile push' },
      ]);
    case 'status':
      return select(definition.statuses.map((s) => ({ value: s, label: sentence(s) })));
    case 'student_id':
      return (
        <PersonPicker
          kind="student"
          label={label}
          value={value}
          error={error}
          onChange={onChange}
        />
      );
    case 'parent_id':
      return (
        <PersonPicker kind="parent" label={label} value={value} error={error} onChange={onChange} />
      );
  }
}

/** Search for one student or guardian by name, enrollment number or phone. */
function PersonPicker({
  kind,
  label,
  value,
  error,
  onChange,
}: {
  kind: 'student' | 'parent';
  label: string;
  value: string;
  error?: string[];
  onChange(value: string): void;
}) {
  const { api } = useAuth();
  const [search, setSearch] = useState('');
  const term = search.trim();
  const results = useQuery({
    queryKey: ['reports', 'people', kind, term],
    queryFn: async ({ signal }) => {
      if (kind === 'student') {
        const found = await api.students.list({ q: term, page_size: 20 }, signal);
        return found.items.map((s) => ({
          value: s.id,
          label: `${s.full_name} (${s.enrollment_no})`,
        }));
      }
      const found = await api.admin.parents.list({ q: term, page_size: 20 }, signal);
      return found.items.map((p) => ({ value: p.id, label: `${p.full_name} (${p.phone})` }));
    },
    enabled: term.length >= 2,
  });
  const choices = results.data ?? [];
  return (
    <div className="grid content-start gap-3 sm:col-span-2 sm:grid-cols-2">
      <TextField
        label={`Find ${kind === 'student' ? 'a student' : 'a guardian'}`}
        type="search"
        placeholder={kind === 'student' ? 'Name or enrollment no.' : 'Name or phone'}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <SelectField
        label={label}
        value={value}
        error={error}
        onChange={(e) => onChange(e.target.value)}
        options={[
          {
            value: '',
            label: term.length < 2 ? 'Search first' : choices.length ? 'Choose…' : 'No matches',
          },
          ...(value && !choices.some((c) => c.value === value)
            ? [{ value, label: 'Current choice' }]
            : []),
          ...choices,
        ]}
      />
    </div>
  );
}
