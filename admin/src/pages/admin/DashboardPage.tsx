import type { DashboardStats } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime, roleLabel, rupees } from '@educonnect/screens';
import {
  Avatar,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  IconTile,
  PageHeader,
  Skeleton,
  StatCard,
  StatGrid,
  type AccentTone,
  BarList,
  ColumnChart,
  CardLink,
  PanelEmpty,
  PanelList,
  PanelRow,
  DateTile,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  BellOff,
  CalendarClock,
  CalendarDays,
  ChartColumn,
  ChartPie,
  ClipboardCheck,
  ClipboardList,
  FileChartColumn,
  FileWarning,
  GraduationCap,
  History,
  IndianRupee,
  ListChecks,
  Megaphone,
  RefreshCw,
  School,
  Trophy,
  UserCheck,
  UserPlus,
  UserRound,
  UserRoundPen,
  Users,
  UsersRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { AttendanceTrend } from '../../components/AttendanceTrend';
import { PanelCard } from '../../components/Panel';
import { auditActionLabel, formatMoney, formatNumber, problemText } from '../../lib/admin';
import { useInstitutionScope } from '../../lib/institutionScope';
import {
  CHANNEL_LABEL,
  DELIVERY_STATUS_LABEL,
  DELIVERY_STATUS_TONE,
} from '../../lib/notifications';

const dashboardKey = ['admin', 'dashboard'] as const;
const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit' });

function greeting(hour: number) {
  if (hour < 12) return 'Good morning';
  return hour < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * Live institution statistics. The main figures come from GET /admin/dashboard; each
 * card below them asks its own endpoint, so one that fails does not hide the others.
 */
export function DashboardPage() {
  const { api, user } = useAuth();
  const stats = useQuery({
    queryKey: dashboardKey,
    queryFn: ({ signal }) => api.admin.dashboard(signal),
    refetchInterval: 120_000,
  });
  const firstName = user?.full_name.split(/\s+/)[0] ?? '';

  const header = (
    <>
      <Breadcrumbs items={[{ label: 'Dashboard' }]} />
      <PageHeader
        variant="hero"
        title="Dashboard"
        description={
          <>
            {greeting(new Date().getHours())}, {firstName}.{' '}
            {stats.data
              ? `Today is ${formatDate(stats.data.today)} · updated ${formatDateTime(stats.data.generated_at)}`
              : user?.institution?.name}
          </>
        }
        actions={
          <Button
            variant="secondary"
            loading={stats.isFetching && !stats.isPending}
            leadingIcon={<RefreshCw className="size-4" aria-hidden />}
            onClick={() => void stats.refetch()}
            disabled={stats.isPending}
          >
            Refresh
          </Button>
        }
      />
    </>
  );

  if (stats.isPending) {
    return (
      <>
        {header}
        <div
          role="status"
          aria-label="Loading dashboard"
          className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
        >
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-32 rounded-card" />
          ))}
          <Skeleton className="col-span-2 h-80 rounded-card" />
          <Skeleton className="col-span-2 h-80 rounded-card" />
        </div>
      </>
    );
  }

  if (stats.isError) {
    return (
      <>
        {header}
        <ErrorState
          title="The dashboard could not be loaded"
          message={problemText(stats.error)}
          onRetry={() => void stats.refetch()}
        />
      </>
    );
  }

  return (
    <>
      {header}
      <Dashboard d={stats.data} />
    </>
  );
}

const SHORTCUTS: { to: string; label: string; icon: LucideIcon; permission: string }[] = [
  { to: '/students', label: 'Students', icon: Users, permission: 'students.read' },
  {
    to: '/attendance',
    label: 'Take attendance',
    icon: ClipboardCheck,
    permission: 'attendance.mark',
  },
  { to: '/fees', label: 'Record a fee payment', icon: Wallet, permission: 'fees.manage' },
  {
    to: '/announcements/new',
    label: 'New announcement',
    icon: Megaphone,
    permission: 'announcements.manage',
  },
  { to: '/reports', label: 'Reports', icon: FileChartColumn, permission: 'reports.read' },
];

function Dashboard({ d }: { d: DashboardStats }) {
  const { api, user, can } = useAuth();
  const canFees = can('fees.manage');
  const canApprove = can('signups.approve');
  const canUsers = can('users.read');

  const signups = useQuery({
    queryKey: ['admin', 'signups', 'summary'],
    queryFn: ({ signal }) => api.signups.summary(signal),
    enabled: canApprove && !!user?.institution,
    retry: false,
  });
  // Counts of a whole list: one row is enough, the totals come with it.
  const fees = useQuery({
    queryKey: [...dashboardKey, 'fees'],
    queryFn: ({ signal }) => api.fees.studentFees.list({ page: 1, page_size: 1 }, signal),
    enabled: canFees,
  });
  const published = useQuery({
    queryKey: [...dashboardKey, 'published-exams'],
    queryFn: ({ signal }) =>
      api.exams.admin.list({ status: 'published', page: 1, page_size: 1 }, signal),
    enabled: can('exams.manage'),
  });

  const today = d.attendance_today;
  const waiting = signups.data ? signups.data.accounts + signups.data.links : null;
  const collected = fees.data?.summary.collected;
  const shortcuts = SHORTCUTS.filter((s) => can(s.permission as Parameters<typeof can>[0]));

  return (
    <div className="space-y-6 fresh:stagger">
      {shortcuts.length ? (
        <nav aria-label="Shortcuts">
          <ul className="flex flex-wrap gap-2">
            {shortcuts.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <Link
                  to={to}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink shadow-card transition-colors hover:border-accent-line hover:bg-accent-soft"
                >
                  <Icon className="size-4 text-accent-ink" aria-hidden />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      <section aria-labelledby="figures">
        <h2 id="figures" className="sr-only">
          Key figures
        </h2>
        <StatGrid>
          <StatCard
            label="Students"
            value={formatNumber(d.people.students)}
            hint={
              d.people.students_inactive ? `${d.people.students_inactive} not active` : 'All active'
            }
            icon={Users}
            tone="info"
            to="/students"
          />
          <StatCard
            label="Parents"
            value={formatNumber(d.people.parents)}
            hint={`${formatNumber(d.people.parents_with_login)} can sign in`}
            icon={UsersRound}
            tone="accent"
            to="/parents"
          />
          <StatCard
            label="Teachers"
            value={formatNumber(d.people.teachers)}
            hint={`Active, in ${d.people.departments} department${d.people.departments === 1 ? '' : 's'}`}
            icon={GraduationCap}
            tone="brand"
            to="/teachers"
          />
          {canApprove ? (
            <StatCard
              label="Pending approvals"
              value={waiting === null ? '–' : formatNumber(waiting)}
              hint={
                signups.data
                  ? `${signups.data.accounts} account${signups.data.accounts === 1 ? '' : 's'} · ${signups.data.links} parent link${signups.data.links === 1 ? '' : 's'}`
                  : signups.isError
                    ? 'Could not be loaded'
                    : undefined
              }
              icon={UserPlus}
              tone={waiting ? 'warning' : 'neutral'}
              to="/signups"
            />
          ) : null}
          <StatCard
            label="Today's attendance"
            value={today.percentage === null ? '–' : `${today.percentage}%`}
            hint={
              today.marked === 0
                ? `Not marked yet · ${today.sessions} session${today.sessions === 1 ? '' : 's'}`
                : `${today.present} present, ${today.absent} absent`
            }
            icon={UserCheck}
            to="/attendance/reports?tab=daily"
            tone={
              today.percentage === null
                ? 'neutral'
                : today.percentage < d.settings.attendance_threshold
                  ? 'warning'
                  : 'success'
            }
          />
          {canFees ? (
            <StatCard
              label="Fees collected"
              value={collected === undefined ? '–' : formatMoney(collected)}
              hint={fees.isError ? 'Could not be loaded' : 'Verified payments, all years'}
              icon={IndianRupee}
              tone="success"
              to="/fees/payments"
            />
          ) : null}
          <StatCard
            label="Outstanding fees"
            value={formatMoney(d.fees.pending_amount)}
            hint={`${formatNumber(d.fees.pending_count)} unpaid · ${formatNumber(d.fees.overdue_count)} overdue`}
            icon={Wallet}
            tone={d.fees.overdue_count > 0 ? 'danger' : 'accent'}
            to={canFees ? '/fees?status=pending' : undefined}
          />
          {can('exams.manage') ? (
            <StatCard
              label="Published results"
              value={published.data ? formatNumber(published.data.total) : '–'}
              hint={published.isError ? 'Could not be loaded' : 'Examinations with results out'}
              icon={Trophy}
              tone="brand"
              to="/exams?status=published"
            />
          ) : null}
        </StatGrid>
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Attendance, last two weeks"
            description="Share of marked students who were present, per day."
            icon={ChartColumn}
            actions={<CardLink to="/attendance/reports" label="Reports" about="on attendance" />}
          />
          <AttendanceTrend
            points={d.attendance_trend}
            threshold={d.settings.attendance_threshold}
            tall
          />
        </Card>
        <Attention d={d} />
      </div>

      <Charts />

      <div className="grid gap-6 xl:grid-cols-2">
        {canUsers ? <RecentRegistrations /> : null}
        {can('audit.read') ? <RecentActivity /> : null}
        {can('notifications.manage') ? <RecentMessages d={d} /> : null}
        <div className="flex min-w-0 flex-col gap-6">
          <UpcomingEvents />
          <Examinations d={d} />
          <FeeDeadlines d={d} />
        </div>
      </div>
    </div>
  );
}

/** Everything that may need a decision. A zero stays listed, so "nothing waiting" is visible. */
function Attention({ d }: { d: DashboardStats }) {
  const { api, can } = useAuth();
  const canStudents = can('students.manage');
  const classRequests = useQuery({
    queryKey: ['admin', 'class-requests', 'pending'],
    queryFn: ({ signal }) => api.classRequests.list('pending', signal),
    enabled: canStudents,
    retry: false,
  });
  const contacts = useQuery({
    queryKey: [...dashboardKey, 'contact-requests'],
    queryFn: ({ signal }) => api.contactRequests.list({ page: 1, page_size: 1 }, signal),
    enabled: canStudents,
    retry: false,
  });
  const low = d.low_attendance;

  const rows: {
    label: string;
    hint: string;
    count: number;
    icon: LucideIcon;
    tone: AccentTone;
    to: string;
  }[] = [
    {
      label: `Below ${d.settings.attendance_threshold}% attendance`,
      hint: `of ${formatNumber(low.students_with_attendance)} students this semester`,
      count: low.students,
      icon: UserRound,
      tone: 'warning',
      to: '/attendance/shortages',
    },
    ...(classRequests.data
      ? [
          {
            label: 'Class requests',
            hint: 'students waiting to join',
            count: classRequests.data.length,
            icon: School,
            tone: 'info' as const,
            to: '/class-requests',
          },
        ]
      : []),
    ...(contacts.data
      ? [
          {
            label: 'Change requests',
            hint: 'names, birth dates and emails',
            count: contacts.data.pending,
            icon: UserRoundPen,
            tone: 'info' as const,
            to: '/contact-requests',
          },
        ]
      : []),
    {
      label: 'Fee deadlines',
      hint: `unpaid, due in ${d.settings.fee_reminder_days} days or less`,
      count: d.fees.upcoming_count,
      icon: CalendarClock,
      tone: 'accent',
      to: '/fees?status=pending',
    },
    {
      label: 'Incomplete forms',
      hint: `${formatNumber(d.forms.overdue)} past the due date`,
      count: d.forms.incomplete,
      icon: FileWarning,
      tone: d.forms.overdue ? 'warning' : 'brand',
      to: '/forms',
    },
    {
      label: 'Failed notifications',
      hint: `${formatNumber(d.notifications.failed_attempts)} failed delivery attempts`,
      count: d.notifications.failed,
      icon: BellOff,
      tone: 'danger',
      to: '/notifications/log?status=failed',
    },
  ];

  return (
    <Card>
      <CardHeader
        title="Needs attention"
        description="Open a line to deal with it."
        icon={ListChecks}
        tone="accent"
      />
      <PanelList>
        {rows.map((row) => (
          <li key={row.label}>
            <Link
              to={row.to}
              className="flex items-center gap-3 px-5 py-2.5 transition-colors hover:bg-subtle/60"
            >
              <IconTile icon={row.icon} tone={row.count ? row.tone : 'neutral'} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-ink">{row.label}</span>
                <span className="block text-xs text-ink-muted">{row.hint}</span>
              </span>
              <span
                className={`text-lg font-semibold tabular-nums ${row.count ? 'text-ink' : 'text-ink-faint'}`}
              >
                {formatNumber(row.count)}
              </span>
            </Link>
          </li>
        ))}
      </PanelList>
    </Card>
  );
}

/** Fee collection and where students are, from the same endpoint as the Analytics page. */
function Charts() {
  const { api } = useAuth();
  const analytics = useQuery({
    queryKey: [...dashboardKey, 'analytics'],
    queryFn: ({ signal }) => api.admin.analytics.get({}, signal),
    staleTime: 5 * 60_000,
  });
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <PanelCard
        title="Fee collection"
        description={
          analytics.data
            ? `Cleared payments per month, ${formatDate(analytics.data.range.from)} to ${formatDate(analytics.data.range.to)}.`
            : 'Cleared payments per month.'
        }
        icon={IndianRupee}
        tone="success"
        link={{ to: '/analytics', label: 'Analytics' }}
        query={analytics}
        empty=""
      >
        {(a) => (
          <CardBody>
            <ColumnChart
              name="Fee collection by month"
              data={a.fees.by_month.map((m) => ({
                key: m.month,
                label: monthLabel.format(new Date(`${m.month}-01T00:00:00`)),
                value: m.amount,
                display: rupees(m.amount),
              }))}
              labelHeader="Month"
              valueHeader="Collected"
              empty={{
                title: 'No payments in this period',
                description: 'Payments recorded at the office appear here.',
              }}
            />
          </CardBody>
        )}
      </PanelCard>
      <PanelCard
        title="Where students are"
        description="Active students by course and semester."
        icon={ChartPie}
        link={{ to: '/reports/students?status=active', label: 'Student report' }}
        query={analytics}
        empty=""
      >
        {(a) => (
          <CardBody>
            <BarList
              name="Active students by course and semester"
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
          </CardBody>
        )}
      </PanelCard>
    </div>
  );
}

function RecentRegistrations() {
  const { api } = useAuth();
  const institution = useInstitutionScope() ?? undefined;
  const accounts = useQuery({
    queryKey: [...dashboardKey, 'registrations', institution],
    queryFn: ({ signal }) =>
      api.accounts.list({ page: 1, page_size: 5, institution_id: institution }, signal),
  });
  return (
    <PanelCard
      title="Recent registrations"
      description="The newest accounts of your college."
      icon={UserPlus}
      tone="accent"
      link={{ to: '/accounts', label: 'View all', about: 'accounts' }}
      query={accounts}
      isEmpty={(page) => page.items.length === 0}
      empty="No accounts yet."
    >
      {(page) => (
        <PanelList>
          {page.items.map((a) => (
            <PanelRow
              key={a.id}
              leading={<Avatar name={a.full_name} />}
              title={a.full_name}
              detail={`${roleLabel(a.role)} · ${formatDateTime(a.created_at)}`}
              trailing={
                a.approval_status === 'pending' ? (
                  <Badge tone="warning">Waiting</Badge>
                ) : a.status === 'active' ? (
                  <Badge tone="success">Active</Badge>
                ) : (
                  <Badge>{a.status.charAt(0).toUpperCase() + a.status.slice(1)}</Badge>
                )
              }
            />
          ))}
        </PanelList>
      )}
    </PanelCard>
  );
}

function RecentActivity() {
  const { api } = useAuth();
  const entries = useQuery({
    queryKey: [...dashboardKey, 'activity'],
    // More than are shown, because sign-ins are left out.
    queryFn: ({ signal }) => api.admin.auditLogs.list({ page: 1, page_size: 50 }, signal),
    select: (page) => page.items.filter((e) => !e.action.startsWith('auth.')).slice(0, 5),
  });
  return (
    <PanelCard
      title="Recent activity"
      description="Latest changes, without sign-ins."
      icon={History}
      link={{ to: '/audit', label: 'View all', about: 'activity in the audit log' }}
      query={entries}
      isEmpty={(items) => items.length === 0}
      empty="No recent changes."
    >
      {(items) => (
        <PanelList>
          {items.map((e) => (
            <PanelRow
              key={e.id}
              leading={<Avatar name={e.actor_name ?? 'System'} />}
              title={auditActionLabel(e.action)}
              detail={`${e.actor_name ?? 'System'} · ${formatDateTime(e.occurred_at)}`}
              trailing={
                e.outcome === 'success' ? null : (
                  <Badge tone="danger">{e.outcome === 'denied' ? 'Denied' : 'Failed'}</Badge>
                )
              }
            />
          ))}
        </PanelList>
      )}
    </PanelCard>
  );
}

function RecentMessages({ d }: { d: DashboardStats }) {
  const { api } = useAuth();
  const deliveries = useQuery({
    queryKey: [...dashboardKey, 'messages'],
    queryFn: ({ signal }) => api.notificationAdmin.deliveries({ page: 1, page_size: 5 }, signal),
  });
  return (
    <PanelCard
      title="Recent notifications"
      description={`${formatNumber(d.notifications.total)} in all · ${formatNumber(d.notifications.pending)} waiting to send`}
      icon={Bell}
      tone="info"
      link={{ to: '/notifications/log', label: 'View all', about: 'messages' }}
      query={deliveries}
      isEmpty={(page) => page.items.length === 0}
      empty="No messages yet."
    >
      {(page) => (
        <PanelList>
          {page.items.map((m) => (
            <PanelRow
              key={m.id}
              leading={<Avatar name={m.recipient_name ?? 'Unknown'} />}
              title={m.subject ?? m.trigger_label ?? 'Message'}
              to={`/notifications/log/${m.id}`}
              detail={`${m.recipient_name ?? 'Unknown'} · ${CHANNEL_LABEL[m.channel] ?? m.channel} · ${formatDateTime(m.created_at)}`}
              trailing={
                <Badge tone={DELIVERY_STATUS_TONE[m.status]}>
                  {DELIVERY_STATUS_LABEL[m.status]}
                </Badge>
              }
            />
          ))}
        </PanelList>
      )}
    </PanelCard>
  );
}

function UpcomingEvents() {
  const { api } = useAuth();
  const events = useQuery({
    queryKey: [...dashboardKey, 'events'],
    queryFn: ({ signal }) => api.announcements.events({}, signal),
  });
  return (
    <PanelCard
      title="Upcoming events"
      icon={CalendarDays}
      link={{ to: '/notices', label: 'View all', about: 'notices and events' }}
      query={events}
      isEmpty={(items) => items.length === 0}
      empty="No events are planned."
    >
      {(items) => (
        <PanelList>
          {items.slice(0, 4).map((e) => (
            <PanelRow
              key={e.id}
              leading={<DateTile value={e.event_starts_at} />}
              title={e.title}
              to={`/notices/${e.id}`}
              detail={[formatDateTime(e.event_starts_at), e.event_venue]
                .filter(Boolean)
                .join(' · ')}
            />
          ))}
        </PanelList>
      )}
    </PanelCard>
  );
}

function Examinations({ d }: { d: DashboardStats }) {
  const { upcoming, upcoming_count } = d.examinations;
  return (
    <Card>
      <CardHeader
        title="Upcoming examinations"
        description={`${upcoming_count} in the next ${d.settings.exam_lookahead_days} days`}
        icon={ClipboardList}
        actions={<CardLink to="/exams" label="View all" about="examinations" />}
      />
      {upcoming.length === 0 ? (
        <PanelEmpty>No examinations are scheduled.</PanelEmpty>
      ) : (
        <PanelList>
          {upcoming.map((exam) => (
            <PanelRow
              key={exam.id}
              leading={<DateTile value={exam.starts_on} />}
              title={exam.name}
              to={`/exams/${exam.id}`}
              detail={`${exam.exam_type_name} · ${exam.course_code} Sem ${exam.semester_number} · ${formatDate(exam.starts_on)}`}
              trailing={exam.status === 'draft' ? <Badge>Draft</Badge> : null}
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}

function FeeDeadlines({ d }: { d: DashboardStats }) {
  return (
    <Card>
      <CardHeader
        title="Upcoming fee dates"
        description={`Unpaid fees due in the next ${d.settings.fee_reminder_days} days`}
        icon={CalendarClock}
        tone="accent"
        actions={<CardLink to="/fees?status=pending" label="View all" about="pending fees" />}
      />
      {d.fees.upcoming.length === 0 ? (
        <PanelEmpty>No fees are due soon.</PanelEmpty>
      ) : (
        <PanelList>
          {d.fees.upcoming.map((fee) => (
            <PanelRow
              key={`${fee.fee_structure_id ?? 'individual'}-${fee.name}-${fee.due_date}`}
              leading={<DateTile value={fee.due_date} />}
              title={fee.name}
              detail={`Due ${formatDate(fee.due_date)} · ${fee.students} student${fee.students === 1 ? '' : 's'}`}
              trailing={
                <span className="font-semibold text-ink tabular-nums">
                  {formatMoney(fee.outstanding)}
                </span>
              }
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}
