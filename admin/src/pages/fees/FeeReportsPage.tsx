import type {
  CollectionsReport,
  DefaultersReport,
  FeeReportKind,
  FeeReportTable,
  OutstandingReport,
  StructuresReport,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate } from '@educonnect/screens';
import {
  Alert,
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
  TextField,
  Th,
  Tr,
  cx,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { CircleAlert, Clock, FileDown, FileSpreadsheet, UsersRound, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AdminHeader } from '../../components/ListParts';
import { problemText } from '../../lib/admin';
import { saveFile } from '../../lib/attendance';
import { METHOD_LABEL, PAYMENT_METHODS, STATUS_FILTERS, feeKeys, rupees } from '../../lib/fees';
import { useAcademicOptions } from '../../lib/useAcademicOptions';

const TABS = [
  { id: 'outstanding', label: 'Outstanding' },
  { id: 'defaulters', label: 'Defaulters' },
  { id: 'collections', label: 'Collections' },
  { id: 'structures', label: 'By fee structure' },
] as const satisfies readonly { id: FeeReportKind; label: string }[];

type Query = Record<string, string | undefined>;
type AnyReport = OutstandingReport | DefaultersReport | CollectionsReport | StructuresReport;

/** Fee reports computed live from the records; each one exports as CSV or PDF. */
export function FeeReportsPage() {
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab: FeeReportKind = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'outstanding';
  const options = useAcademicOptions();
  const p = (name: string) => params.get(name) ?? '';
  const set = (name: string, value: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  const years = (options.data?.academic_years ?? []).map((y) => ({ value: y.id, label: y.label }));
  const courses = (options.data?.courses ?? []).map((c) => ({ value: c.id, label: c.code }));

  const query: Query =
    tab === 'outstanding'
      ? {
          status: p('status') || 'pending',
          academic_year_id: p('academic_year_id') || undefined,
          course_id: p('course_id') || undefined,
        }
      : tab === 'defaulters'
        ? {
            min_days: p('min_days') || undefined,
            academic_year_id: p('academic_year_id') || undefined,
            course_id: p('course_id') || undefined,
          }
        : tab === 'collections'
          ? {
              from: p('from') || undefined,
              to: p('to') || undefined,
              method: p('method') || undefined,
            }
          : { academic_year_id: p('academic_year_id') || undefined };

  const report = useQuery({
    queryKey: feeKeys.report(tab, query),
    queryFn: ({ signal }): Promise<AnyReport> => {
      if (tab === 'outstanding') return api.fees.reports.outstanding(query, signal);
      if (tab === 'defaulters') return api.fees.reports.defaulters(query, signal);
      if (tab === 'collections') return api.fees.reports.collections(query, signal);
      return api.fees.reports.structures(query, signal);
    },
  });

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Fees', to: '/fees' }, { label: 'Reports' }]}
        title="Fee reports"
        description="Outstanding fees, the defaulter list, collections and each fee structure's position, calculated from the records."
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
      <Card className="mb-6">
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {tab === 'outstanding' ? (
            <SelectField
              label="Status"
              options={STATUS_FILTERS.filter((s) => !['paid', 'waived'].includes(s.value))}
              value={p('status') || 'pending'}
              onChange={(e) => set('status', e.target.value)}
            />
          ) : null}
          {tab === 'defaulters' ? (
            <TextField
              label="Overdue by at least (days)"
              type="number"
              min={1}
              placeholder="1"
              value={p('min_days')}
              onChange={(e) => set('min_days', e.target.value)}
            />
          ) : null}
          {tab === 'collections' ? (
            <>
              <TextField
                label="From"
                type="date"
                value={p('from')}
                onChange={(e) => set('from', e.target.value)}
              />
              <TextField
                label="To"
                type="date"
                value={p('to')}
                onChange={(e) => set('to', e.target.value)}
              />
              <SelectField
                label="Method"
                placeholder="Any method"
                options={PAYMENT_METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))}
                value={p('method')}
                onChange={(e) => set('method', e.target.value)}
              />
            </>
          ) : (
            <SelectField
              label="Academic year"
              placeholder="All years"
              options={years}
              value={p('academic_year_id')}
              onChange={(e) => set('academic_year_id', e.target.value)}
            />
          )}
          {tab === 'outstanding' || tab === 'defaulters' ? (
            <SelectField
              label="Course"
              placeholder="All courses"
              options={courses}
              value={p('course_id')}
              onChange={(e) => set('course_id', e.target.value)}
            />
          ) : null}
        </CardBody>
      </Card>
      {report.data && report.data.kind === tab ? <ReportTotals report={report.data} /> : null}
      <ReportView report={report} kind={tab} query={query} />
    </>
  );
}

function ReportTotals({ report: r }: { report: AnyReport }) {
  if (r.kind === 'outstanding') {
    return (
      <Totals>
        <StatCard label="Fees" value={r.totals.count} icon={UsersRound} />
        <StatCard
          label="Outstanding"
          value={rupees(r.totals.outstanding)}
          icon={Clock}
          tone="warning"
        />
        <StatCard
          label="Of which overdue"
          value={rupees(r.totals.overdue)}
          icon={CircleAlert}
          tone={r.totals.overdue ? 'danger' : 'neutral'}
        />
      </Totals>
    );
  }
  if (r.kind === 'defaulters') {
    return (
      <Totals>
        <StatCard
          label="Students with overdue fees"
          value={r.totals.students}
          icon={UsersRound}
          tone={r.totals.students ? 'danger' : 'neutral'}
        />
        <StatCard
          label="Overdue amount"
          value={rupees(r.totals.overdue)}
          icon={CircleAlert}
          tone={r.totals.overdue ? 'danger' : 'neutral'}
        />
      </Totals>
    );
  }
  if (r.kind === 'collections') {
    return (
      <Totals>
        <StatCard
          label="Received"
          value={rupees(r.totals.collected)}
          hint={`${formatDate(r.from)} to ${formatDate(r.to)}`}
          icon={Wallet}
          tone="success"
        />
        <StatCard
          label="Awaiting clearance"
          value={rupees(r.totals.pending_clearance)}
          hint="Not counted as received"
          icon={Clock}
        />
        <StatCard
          label="Payments"
          value={r.totals.count}
          hint={r.by_method.map((m) => `${m.label} ${rupees(m.amount)}`).join(' · ') || 'None'}
          icon={FileSpreadsheet}
        />
      </Totals>
    );
  }
  return null;
}

function Totals({ children }: { children: ReactNode }) {
  return <div className="mb-6 grid gap-4 sm:grid-cols-3">{children}</div>;
}

function ReportView({
  report,
  kind,
  query,
}: {
  report: UseQueryResult<{ table: FeeReportTable }>;
  kind: FeeReportKind;
  query: Query;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const exportFile = useMutation({
    mutationFn: (format: 'csv' | 'pdf') => api.fees.reports.download(kind, query, format),
    onSuccess: ({ blob, fileName }, format) => saveFile(blob, fileName ?? `fee-${kind}.${format}`),
    onError: (e) => toast.error('The report could not be exported', problemText(e)),
  });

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
        <EmptyState
          title={
            kind === 'defaulters'
              ? 'No student has an overdue fee'
              : 'Nothing to report for these filters'
          }
        />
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

function isNumeric(table: FeeReportTable, index: number): boolean {
  const values = table.rows.map((r) => r[index]).filter((v) => v !== '' && v !== null);
  return (
    values.length > 0 &&
    values.every((v) => typeof v === 'number' || /^-?[\d,]+(\.\d+)?$/.test(String(v)))
  );
}
