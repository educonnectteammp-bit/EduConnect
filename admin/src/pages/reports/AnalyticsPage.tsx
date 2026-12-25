import type { Analytics, AnalyticsFilters } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, rupees } from '@educonnect/screens';
import {
  Card,
  CardBody,
  CardHeader,
  SelectField,
  StatCard,
  StatGrid,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  type AccentTone,
  BarList,
  ColumnChart,
  type Datum,
  CardLink,
  FilterBar,
} from '@educonnect/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  CalendarCheck,
  GraduationCap,
  IndianRupee,
  Send,
  TriangleAlert,
  Wallet,
  Building2,
  CreditCard,
  FileText,
  Trophy,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { SplitBars } from '../../components/Charts';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import { CHANNEL_LABEL } from '../../lib/notifications';

const FILTERS = ['from', 'to', 'academic_year_id', 'department_id', 'course_id'] as const;

const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit' });
const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });

function localDate(value: string) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

const percent = (value: number | null | undefined) =>
  value === null || value === undefined ? 'No data' : `${Math.round(value * 10) / 10}%`;

function ChartCard({
  icon,
  tone,
  title,
  description,
  report,
  children,
}: {
  icon: LucideIcon;
  tone?: AccentTone;
  title: string;
  description?: string;
  /** The report with the rows behind this chart. */
  report?: { to: string; label: string };
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0">
      <CardHeader
        icon={icon}
        tone={tone}
        title={title}
        description={description}
        actions={
          report ? <CardLink to={report.to} label={report.label} about={title} /> : undefined
        }
      />
      <CardBody>{children}</CardBody>
    </Card>
  );
}

/** Charts computed from the records each time the page is opened (ADR-044). */
export function AnalyticsPage() {
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters: AnalyticsFilters = {};
  for (const name of FILTERS) {
    const value = params.get(name);
    if (value) filters[name] = value;
  }
  const options = useQuery({
    queryKey: ['reports', 'options'],
    queryFn: ({ signal }) => api.admin.reports.options(signal),
    staleTime: 5 * 60_000,
  });
  const analytics = useQuery({
    queryKey: ['analytics', filters],
    queryFn: ({ signal }) => api.admin.analytics.get(filters, signal),
    placeholderData: keepPreviousData,
  });
  const set = (name: (typeof FILTERS)[number], value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    if (name === 'department_id') next.delete('course_id');
    setParams(next, { replace: true });
  };
  const courses = (options.data?.courses ?? []).filter(
    (c) => !filters.department_id || c.department_id === filters.department_id,
  );
  // Links to the reports carry the same academic filters.
  const scope = new URLSearchParams(
    Object.entries(filters).filter(([k]) => k !== 'from' && k !== 'to'),
  );
  const link = (key: string, extra: Record<string, string> = {}) => {
    const q = new URLSearchParams(scope);
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    const text = q.toString();
    return `/reports/${key}${text ? `?${text}` : ''}`;
  };

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Analytics' }]}
        title="Analytics"
        description="Figures computed from the college's records when you open this page. Each chart links to the report with the rows behind it."
      />
      <Card className="mb-6">
        <FilterBar className="grid border-b-0 sm:grid-cols-3 xl:grid-cols-5">
          <TextField
            label="From"
            type="date"
            value={params.get('from') ?? analytics.data?.range.from ?? ''}
            onChange={(e) => set('from', e.target.value)}
          />
          <TextField
            label="To"
            type="date"
            value={params.get('to') ?? analytics.data?.range.to ?? ''}
            onChange={(e) => set('to', e.target.value)}
          />
          <SelectField
            label="Academic year"
            value={filters.academic_year_id ?? ''}
            onChange={(e) => set('academic_year_id', e.target.value)}
            options={[
              { value: '', label: 'All years' },
              ...(options.data?.academic_years ?? []).map((y) => ({ value: y.id, label: y.label })),
            ]}
          />
          <SelectField
            label="Department"
            className="max-sm:col-span-full max-sm:row-start-3"
            value={filters.department_id ?? ''}
            onChange={(e) => set('department_id', e.target.value)}
            options={[
              { value: '', label: 'All departments' },
              ...(options.data?.departments ?? []).map((d) => ({ value: d.id, label: d.name })),
            ]}
          />
          <SelectField
            label="Course"
            value={filters.course_id ?? ''}
            onChange={(e) => set('course_id', e.target.value)}
            options={[
              { value: '', label: 'All courses' },
              ...courses.map((c) => ({ value: c.id, label: `${c.code} ${c.name}` })),
            ]}
          />
        </FilterBar>
      </Card>
      <QueryBlock query={analytics} label="analytics">
        {(a) => <Body a={a} link={link} />}
      </QueryBlock>
    </>
  );
}

function Body({
  a,
  link,
}: {
  a: Analytics;
  link: (key: string, extra?: Record<string, string>) => string;
}) {
  const range = `${formatDate(a.range.from)} to ${formatDate(a.range.to)}`;
  const attempted = a.notifications.totals.sent + a.notifications.totals.failed;

  const trend: Datum[] = a.attendance.trend.map((w) => ({
    key: w.week,
    label: dayLabel.format(localDate(w.week)),
    value: w.percentage,
    display: percent(w.percentage),
    detail: `Week of ${formatDate(w.week)} · ${w.marked} attendance marks`,
  }));
  const months: Datum[] = a.fees.by_month.map((m) => ({
    key: m.month,
    label: monthLabel.format(localDate(`${m.month}-01`)),
    value: m.amount,
    display: rupees(m.amount),
  }));

  return (
    <div className="space-y-6 fresh:stagger">
      <StatGrid columns={3}>
        <StatCard
          label="Active students"
          value={a.enrollment.active}
          hint={`${a.enrollment.total} on record`}
          icon={GraduationCap}
          tone="info"
        />
        <StatCard
          label="Attendance"
          value={percent(a.attendance.overall)}
          hint={`${range} · minimum ${a.attendance.threshold}%`}
          icon={CalendarCheck}
          tone="brand"
        />
        <StatCard
          label="Students short of attendance"
          value={a.shortages.students}
          hint={`${a.shortages.overall} short overall, the rest in a subject`}
          icon={TriangleAlert}
          tone={a.shortages.students ? 'warning' : 'neutral'}
          to={link('attendance-shortage')}
        />
        <StatCard
          label="Fees collected"
          value={rupees(a.fees.collected)}
          hint={range}
          icon={IndianRupee}
          tone="success"
        />
        <StatCard
          label="Outstanding fees"
          value={rupees(a.fees.outstanding)}
          hint={`${rupees(a.fees.overdue)} overdue · ${a.fees.defaulters} students`}
          icon={Wallet}
          tone={a.fees.overdue ? 'danger' : 'accent'}
          to={link('fee-pending')}
        />
        <StatCard
          label="Messages sent"
          value={percent(a.notifications.success_rate)}
          hint={`${a.notifications.totals.sent} of ${attempted} messages`}
          icon={Send}
          tone={a.notifications.totals.failed ? 'warning' : 'info'}
          to={link('notification-delivery')}
        />
      </StatGrid>

      <div className="grid gap-6 xl:grid-cols-2">
        <ChartCard
          icon={CalendarCheck}
          tone="success"
          title="Attendance by week"
          description={`Share of attendance marks counted as present, ${range}. Leave policy: ${a.attendance.leave_policy}.`}
          report={{ to: link('attendance-shortage'), label: 'Shortage report' }}
        >
          <ColumnChart
            name="Attendance by week"
            data={trend}
            max={100}
            reference={{
              value: a.attendance.threshold,
              label: `${a.attendance.threshold}% minimum attendance`,
            }}
            labelHeader="Week starting"
            valueHeader="Attendance"
            empty={{
              title: 'No attendance in this period',
              description: 'The chart fills in as teachers mark attendance.',
            }}
          />
        </ChartCard>
        <ChartCard
          icon={TriangleAlert}
          tone="warning"
          title="Students short of attendance, by subject"
          description="Students below the minimum in each subject, as of today."
          report={{ to: link('attendance-shortage'), label: 'Shortage report' }}
        >
          <BarList
            name="Students short of attendance by subject"
            data={a.shortages.by_subject.map((s) => ({
              key: s.code,
              label: `${s.code} ${s.name}`,
              value: s.students,
              display: String(s.students),
            }))}
            labelHeader="Subject"
            valueHeader="Students"
            empty={{
              title: 'Nobody is short in a subject',
              description: 'Every student meets the minimum in every subject.',
            }}
          />
        </ChartCard>

        <ChartCard
          icon={Building2}
          tone="brand"
          title="Enrollment by department"
          description="Active students."
          report={{ to: link('students', { status: 'active' }), label: 'Student report' }}
        >
          <BarList
            name="Enrollment by department"
            data={a.enrollment.by_department.map((d) => ({
              key: d.id,
              label: d.name,
              value: d.students,
              display: String(d.students),
            }))}
            labelHeader="Department"
            valueHeader="Students"
            empty={{ title: 'No students yet', description: 'Add or import students first.' }}
          />
        </ChartCard>
        <ChartCard
          icon={GraduationCap}
          tone="info"
          title="Enrollment by course and semester"
          description="Active students in their current semester."
          report={{ to: link('students', { status: 'active' }), label: 'Student report' }}
        >
          <BarList
            name="Enrollment by course and semester"
            data={a.enrollment.by_semester.map((s) => ({
              key: `${s.course_code}-${s.semester}`,
              label: `${s.course_code} semester ${s.semester}`,
              value: s.students,
              display: String(s.students),
            }))}
            labelHeader="Course and semester"
            valueHeader="Students"
            empty={{
              title: 'No enrollments yet',
              description: 'Students appear here once enrolled in a division.',
            }}
          />
        </ChartCard>

        <ChartCard
          icon={IndianRupee}
          tone="success"
          title="Fee collection by month"
          description={`Cleared payments, ${range}.`}
          report={{
            to: link('fee-collection', { from: a.range.from, to: a.range.to }),
            label: 'Collection report',
          }}
        >
          <ColumnChart
            name="Fee collection by month"
            data={months}
            labelHeader="Month"
            valueHeader="Collected"
            empty={{
              title: 'No payments in this period',
              description: 'Payments recorded at the office or online appear here.',
            }}
          />
        </ChartCard>
        <ChartCard
          icon={Wallet}
          tone="accent"
          title="Outstanding fees by department"
          description="Balance still to pay on assigned fees, as of today."
          report={{ to: link('fee-pending'), label: 'Pending fee report' }}
        >
          <BarList
            name="Outstanding fees by department"
            data={a.departments
              .filter((d) => d.outstanding > 0)
              .map((d) => ({
                key: d.id,
                label: d.name,
                value: d.outstanding,
                display: rupees(d.outstanding),
                detail: `${rupees(d.collected)} collected in the period`,
              }))}
            labelHeader="Department"
            valueHeader="Outstanding"
            empty={{
              title: 'Nothing outstanding',
              description: 'Every assigned fee is paid.',
            }}
          />
        </ChartCard>

        <ChartCard
          icon={Trophy}
          tone="brand"
          title="Examination results"
          description={`Pass rate of each examination whose results were published, ${range}.`}
          report={{ to: link('academic-performance'), label: 'Performance report' }}
        >
          <BarList
            name="Pass rate by examination"
            max={100}
            data={a.examinations.examinations.map((e) => ({
              key: e.id,
              label: `${e.name} (${e.course_code} semester ${e.semester_number})`,
              value: e.pass_rate,
              display: percent(e.pass_rate),
              detail: `${e.passed} passed, ${e.failed} failed · average ${percent(e.average_percentage)}`,
            }))}
            labelHeader="Examination"
            valueHeader="Pass rate"
            empty={{
              title: 'No results published in this period',
              description: 'Published examination results appear here.',
            }}
          />
        </ChartCard>
        <ChartCard
          icon={FileText}
          tone="warning"
          title="Incomplete forms"
          description={`${a.forms.incomplete} of ${a.forms.assigned} assigned forms not yet submitted or approved · ${a.forms.overdue} overdue.`}
          report={{ to: link('form-submissions'), label: 'Form report' }}
        >
          <BarList
            name="Incomplete forms"
            data={a.forms.forms
              .filter((f) => f.incomplete > 0)
              .map((f) => ({
                key: f.id,
                label: f.title,
                value: f.incomplete,
                display: `${f.incomplete} of ${f.assigned}`,
                detail: `${f.overdue} overdue${f.due_at ? ` · due ${formatDate(f.due_at)}` : ''}`,
              }))}
            labelHeader="Form"
            valueHeader="Incomplete"
            empty={{
              title: 'No incomplete forms',
              description: 'Every published form has been submitted.',
            }}
          />
        </ChartCard>

        <ChartCard
          icon={Send}
          tone="info"
          title="Message delivery"
          description={`Every message created ${range}. Sent means accepted by the provider.`}
          report={{
            to: link('notification-delivery', { from: a.range.from, to: a.range.to }),
            label: 'Delivery report',
          }}
        >
          <SplitBars
            name="Delivery by channel"
            rows={a.notifications.by_channel.map((c) => ({
              key: c.channel,
              label: CHANNEL_LABEL[c.channel] ?? c.channel,
              parts: [
                { key: 'sent', label: 'Sent', value: c.sent },
                { key: 'failed', label: 'Failed', value: c.failed },
                { key: 'pending', label: 'Waiting', value: c.pending },
                { key: 'skipped', label: 'Skipped', value: c.skipped },
              ],
            }))}
          />
        </ChartCard>
        <ChartCard
          icon={CreditCard}
          tone="accent"
          title="Fee collection by method"
          description={`Cleared payments, ${range}.`}
        >
          <BarList
            name="Fee collection by method"
            data={a.fees.by_method.map((m) => ({
              key: m.method,
              label: m.label,
              value: m.amount,
              display: rupees(m.amount),
            }))}
            labelHeader="Method"
            valueHeader="Collected"
            empty={{ title: 'No payments in this period', description: 'Nothing collected yet.' }}
          />
        </ChartCard>
      </div>

      <Card>
        <CardHeader
          icon={Building2}
          title="Department-wise statistics"
          description={`Attendance, collection and pass rate: ${range}. Students, shortages and outstanding fees: as of today.`}
        />
        <Table caption="Department-wise statistics">
          <thead>
            <tr>
              <Th>Department</Th>
              <Th className="text-right">Active students</Th>
              <Th className="text-right">Attendance</Th>
              <Th className="text-right">Short of attendance</Th>
              <Th className="text-right">Collected</Th>
              <Th className="text-right">Outstanding</Th>
              <Th className="text-right">Pass rate</Th>
            </tr>
          </thead>
          <tbody>
            {a.departments.map((d) => (
              <Tr key={d.id}>
                <Td className="font-medium text-ink">{d.name}</Td>
                <Td className="text-right tabular-nums">{d.students}</Td>
                <Td className="text-right tabular-nums">{percent(d.attendance_percentage)}</Td>
                <Td className="text-right tabular-nums">{d.short_students}</Td>
                <Td className="text-right tabular-nums">{rupees(d.collected)}</Td>
                <Td className="text-right tabular-nums">{rupees(d.outstanding)}</Td>
                <Td className="text-right tabular-nums">{percent(d.pass_rate)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
