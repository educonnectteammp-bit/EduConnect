import type {
  DashboardDeadline,
  DashboardFees,
  DashboardStudent,
  PortalDashboard,
  PortalStudent,
} from '@educonnect/api-client';
import { ApiClientError, STRINGS, dayPart } from '@educonnect/api-client';
import { useAuth, useServiceChecks } from '@educonnect/api-client/react';
import {
  FEE_STATUS_LABEL,
  FEE_STATUS_TONE,
  divisionLabel,
  ChooseClassCard,
  errorMessage,
  formatDate,
  formatDateTime,
  PendingHome,
  rupees,
  titleCase,
  WelcomeBanner,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Skeleton,
  Spinner,
  cx,
} from '@educonnect/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Award,
  BellRing,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  FileText,
  FolderOpen,
  Inbox,
  MessageSquare,
  Megaphone,
  UserRound,
  Wallet,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AttendanceBadge, AttendanceMeter } from '../components/AttendanceMeter';
import { attendanceTone, dashboardKey } from '../lib/portal';
import { StudentSwitcher } from '../components/StudentSwitcher';
import { api } from '../lib/api';

function SectionLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
    >
      {children}
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  );
}

function Panel({
  icon: Icon,
  title,
  action,
  children,
  className,
}: {
  icon: typeof Wallet;
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cx('flex flex-col', className)}>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Icon className="size-4 text-brand-700" aria-hidden />
            {title}
          </span>
        }
        actions={action}
      />
      <CardBody className="flex-1">{children}</CardBody>
    </Card>
  );
}

function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className={cx('mt-0.5 text-lg font-semibold text-ink tabular-nums', tone)}>{value}</dd>
    </div>
  );
}

function placement(s: PortalStudent) {
  return s.division_name
    ? `${divisionLabel(s.division_name)} · Semester ${s.semester_number} · Roll ${s.roll_no}`
    : 'Not enrolled this semester';
}

// ------------------------------------------------------------------ profile and alerts

function ProfileCard({ student, own }: { student: PortalStudent; own: boolean }) {
  return (
    <Card>
      <CardBody className="flex flex-wrap items-center gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700">
          <UserRound className="size-6" aria-hidden />
        </span>
        <div className="min-w-[12rem] flex-1">
          <h2 className="text-lg font-semibold text-ink">{student.full_name}</h2>
          <p className="text-sm text-ink-muted">
            {student.course_name} · Enrollment no. {student.enrollment_no}
          </p>
          <p className="text-sm text-ink-muted">{placement(student)}</p>
          {student.relationship ? (
            <p className="mt-1 text-xs text-ink-faint">
              You are linked as {titleCase(student.relationship).toLowerCase()}
            </p>
          ) : null}
        </div>
        <Link
          to={`/students/${student.id}`}
          aria-label={`${own ? 'View my record' : 'View record'}: ${student.full_name}`}
          className="inline-flex h-10 items-center gap-1 rounded-control border border-line px-3 text-sm font-medium text-ink hover:bg-subtle"
        >
          {own ? 'My full record' : 'Full record'}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      </CardBody>
    </Card>
  );
}

function Warnings({ data, base }: { data: DashboardStudent; base: string }) {
  const items: { tone: 'danger' | 'warning'; title: string; text: string; to: string }[] = [];
  const a = data.attendance;
  if (a.is_short) {
    const subjects = a.short_subjects.map((s) => s.code).join(', ');
    items.push({
      tone: 'danger',
      title: 'Attendance shortage',
      text:
        (a.overall?.is_short
          ? `Overall attendance is ${a.overall.percentage}%, below the required ${a.threshold}%.`
          : `Attendance is below ${a.threshold}% in some subjects.`) +
        (subjects ? ` Subjects: ${subjects}.` : ''),
      to: `/attendance/${base}`,
    });
  }
  const fees = data.fees;
  if (fees.visibility !== 'hidden' && fees.summary.overdue_count > 0) {
    items.push({
      tone: 'danger',
      title: 'Fees overdue',
      text: `${fees.summary.overdue_count} fee${fees.summary.overdue_count === 1 ? ' is' : 's are'} past the due date.`,
      to: `/fees/${base}`,
    });
  }
  if (data.forms.summary.overdue > 0) {
    items.push({
      tone: 'warning',
      title: 'Forms overdue',
      text: `${data.forms.summary.overdue} form${data.forms.summary.overdue === 1 ? ' is' : 's are'} past the closing date and not submitted.`,
      to: '/forms',
    });
  }
  if (items.length === 0) return null;
  return (
    <section className="space-y-3" aria-label="Needs attention">
      {items.map((i) => (
        <Alert
          key={i.title}
          tone={i.tone}
          title={i.title}
          action={
            <Link to={i.to} className="text-sm font-medium whitespace-nowrap underline">
              View details
            </Link>
          }
        >
          {i.text}
        </Alert>
      ))}
    </section>
  );
}

// ------------------------------------------------------------------ panels

function AttendancePanel({ data, studentId }: { data: DashboardStudent; studentId: string }) {
  const a = data.attendance;
  const overall = a.overall;
  const lowest = [...a.subjects]
    .filter((s) => s.percentage !== null)
    .sort((x, y) => (x.percentage ?? 0) - (y.percentage ?? 0))
    .slice(0, 4);
  return (
    <Panel
      icon={CalendarCheck}
      title="Attendance"
      action={<SectionLink to={`/attendance/${studentId}`}>Details</SectionLink>}
    >
      {!a.semester ? (
        <p className="text-sm text-ink-muted">No enrollment for this semester yet.</p>
      ) : !overall || overall.counted === 0 ? (
        <p className="text-sm text-ink-muted">
          No lectures have been marked yet this semester. Attendance appears here as teachers mark
          it.
        </p>
      ) : (
        <>
          <div className="flex items-end justify-between gap-3">
            <p className="text-3xl font-semibold text-ink tabular-nums">
              {overall.percentage ?? '–'}%
            </p>
            <AttendanceBadge
              percentage={overall.percentage}
              threshold={a.threshold}
              short={overall.is_short}
            />
          </div>
          <p className="mb-2 text-xs text-ink-muted">
            {overall.attended} of {overall.counted} lectures · required {a.threshold}%
          </p>
          {a.days && a.days.working ? (
            <p className="mb-2 text-sm text-ink">
              {STRINGS.home.attendanceDays(a.days.working, a.days.present, a.days.absent)}
              {a.days.leave ? ` · ${STRINGS.home.leaveDays(a.days.leave)}` : ''}
            </p>
          ) : null}
          <AttendanceMeter
            percentage={overall.percentage}
            threshold={a.threshold}
            short={overall.is_short}
            label="Overall attendance"
          />
          {lowest.length ? (
            <>
              <h3 className="mt-5 mb-2 text-xs font-medium text-ink-muted">Subject-wise</h3>
              <ul className="space-y-2.5">
                {lowest.map((s) => (
                  <li key={s.id}>
                    <div className="mb-1 flex justify-between gap-2 text-sm">
                      <span className="truncate text-ink">
                        {s.code} <span className="text-ink-muted">· {s.name}</span>
                      </span>
                      <span
                        className={cx(
                          'font-medium tabular-nums',
                          attendanceTone(s.percentage, a.threshold, s.is_short) === 'danger'
                            ? 'text-danger'
                            : 'text-ink',
                        )}
                      >
                        {s.percentage}%
                      </span>
                    </div>
                    <AttendanceMeter
                      size="sm"
                      percentage={s.percentage}
                      threshold={a.threshold}
                      short={s.is_short}
                      label={`${s.name} attendance`}
                    />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
    </Panel>
  );
}

function FeesPanel({ fees, studentId }: { fees: DashboardFees; studentId: string }) {
  if (fees.visibility === 'hidden') {
    return (
      <Panel icon={Wallet} title="Fees">
        <p className="text-sm text-ink-muted">
          Your college shares fee details with parents. Ask the college office for your fee
          position.
        </p>
      </Panel>
    );
  }
  const summary = fees.summary;
  return (
    <Panel
      icon={Wallet}
      title="Fees"
      action={<SectionLink to={`/fees/${studentId}`}>Fees and receipts</SectionLink>}
    >
      <dl className="grid grid-cols-2 gap-4">
        {'balance' in summary ? (
          <Stat
            label="Still to pay"
            value={rupees(summary.balance)}
            tone={summary.balance > 0 ? undefined : 'text-success'}
          />
        ) : (
          <Stat
            label="Position"
            value={summary.all_paid ? 'All paid' : 'Amount due'}
            tone={summary.all_paid ? 'text-success' : undefined}
          />
        )}
        <Stat
          label="Next due date"
          value={summary.next_due_date ? formatDate(summary.next_due_date) : 'None'}
        />
      </dl>
      {fees.pending.length ? (
        <ul className="mt-4 divide-y divide-line">
          {fees.pending.slice(0, 4).map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block truncate text-ink">{f.name}</span>
                <span className="text-xs text-ink-muted">Due {formatDate(f.due_date)}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {f.balance !== undefined ? (
                  <span className="tabular-nums">{rupees(f.balance)}</span>
                ) : null}
                <Badge tone={FEE_STATUS_TONE[f.display_status]}>
                  {FEE_STATUS_LABEL[f.display_status]}
                </Badge>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-success">Nothing is due. All fees are settled.</p>
      )}
      {fees.recent_payments.length ? (
        <p className="mt-3 text-xs text-ink-muted">
          Last payment {rupees(fees.recent_payments[0]!.amount)} on{' '}
          {formatDate(fees.recent_payments[0]!.paid_at)} · receipt{' '}
          {fees.recent_payments[0]!.receipt_no}
        </p>
      ) : null}
    </Panel>
  );
}

function ResultsPanel({ data, studentId }: { data: DashboardStudent; studentId: string }) {
  const r = data.results;
  const trend = r.progress.trend.slice(-6);
  return (
    <Panel
      icon={Award}
      title="Results and progress"
      action={<SectionLink to={`/results/${studentId}`}>All results</SectionLink>}
    >
      {r.latest ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-ink-muted">Latest published result</p>
            <Link
              to={`/results/${studentId}/${r.latest.examination_id}`}
              className="font-medium text-ink hover:underline"
            >
              {r.latest.examination_name}
            </Link>
            <p className="text-sm text-ink-muted">
              {r.latest.total_obtained} / {r.latest.total_max} · {r.latest.percentage}%
              {r.latest.grade ? ` · ${r.latest.grade}` : ''}
            </p>
          </div>
          <Badge tone={r.latest.result === 'pass' ? 'success' : 'danger'} dot>
            {r.latest.result === 'pass' ? 'Passed' : 'Not passed'}
          </Badge>
        </div>
      ) : (
        <p className="text-sm text-ink-muted">
          No results published yet. Marks appear here only after the college publishes them.
        </p>
      )}
      {trend.length > 1 ? (
        <figure className="mt-5">
          <figcaption className="mb-2 text-xs text-ink-muted">
            Progress across examinations
            {r.progress.average_percentage !== null
              ? ` · average ${r.progress.average_percentage}%`
              : ''}
          </figcaption>
          <ol className="flex h-24 items-end gap-2" aria-label="Percentage by examination">
            {trend.map((t) => (
              <li key={t.examination_id} className="flex h-full flex-1 flex-col justify-end">
                <span className="mb-1 text-center text-[11px] text-ink-muted tabular-nums">
                  {t.percentage}%
                </span>
                <span
                  className={cx(
                    'block rounded-t',
                    t.result === 'pass' ? 'bg-brand-500' : 'bg-danger',
                  )}
                  style={{ height: `${Math.max(4, t.percentage)}%` }}
                  title={`${t.examination_name}: ${t.percentage}%`}
                />
                <span className="sr-only">
                  {t.examination_name}: {t.percentage}%,{' '}
                  {t.result === 'pass' ? 'passed' : 'not passed'}
                </span>
              </li>
            ))}
          </ol>
        </figure>
      ) : null}
      {r.upcoming.length ? (
        <div className="mt-4 rounded-control bg-subtle px-3 py-2 text-sm">
          <p className="font-medium text-ink">Coming up: {r.upcoming[0]!.name}</p>
          <p className="text-ink-muted">
            {r.upcoming[0]!.starts_on
              ? `From ${formatDate(r.upcoming[0]!.starts_on)}`
              : 'Dates to be announced'}{' '}
            · {r.upcoming[0]!.papers.length} paper{r.upcoming[0]!.papers.length === 1 ? '' : 's'}
          </p>
        </div>
      ) : null}
    </Panel>
  );
}

function FormsPanel({ data }: { data: DashboardStudent }) {
  const f = data.forms;
  const d = data.documents;
  return (
    <Panel
      icon={ClipboardList}
      title="Forms and documents"
      action={<SectionLink to="/forms">Forms</SectionLink>}
    >
      <dl className="grid grid-cols-3 gap-3">
        <Stat
          label="To do"
          value={f.summary.to_do}
          tone={f.summary.to_do ? 'text-warning' : undefined}
        />
        <Stat
          label="Overdue"
          value={f.summary.overdue}
          tone={f.summary.overdue ? 'text-danger' : undefined}
        />
        <Stat label="In review" value={f.summary.waiting_review} />
      </dl>
      {f.pending.length ? (
        <ul className="mt-4 divide-y divide-line">
          {f.pending.map((item) => (
            <li key={item.id} className="py-2">
              <Link
                to={`/forms/${item.id}`}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-ink">{item.title}</span>
                  <span className="text-xs text-ink-muted">
                    {item.due_at ? `Closes ${formatDateTime(item.due_at)}` : 'No closing date'}
                  </span>
                </span>
                <Badge
                  tone={
                    item.is_overdue
                      ? 'danger'
                      : item.status === 'resubmission_requested'
                        ? 'warning'
                        : 'info'
                  }
                >
                  {item.is_overdue
                    ? 'Overdue'
                    : item.status === 'resubmission_requested'
                      ? 'Correction needed'
                      : 'To fill in'}
                </Badge>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-ink-muted">No forms are waiting to be filled in.</p>
      )}
      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3 text-sm">
        <span className="flex items-center gap-2 text-ink-muted">
          <FolderOpen className="size-4" aria-hidden />
          {d.total} document{d.total === 1 ? '' : 's'} on record
          {d.pending ? <Badge tone="warning">{d.pending} awaiting check</Badge> : null}
          {d.rejected ? <Badge tone="danger">{d.rejected} rejected</Badge> : null}
        </span>
        <SectionLink to="/documents">Documents</SectionLink>
      </div>
    </Panel>
  );
}

const DEADLINE_ICON: Record<DashboardDeadline['kind'], typeof Wallet> = {
  fee: Wallet,
  form: FileText,
  exam: Award,
  event: CalendarClock,
};

function deadlineLink(d: DashboardDeadline, studentId: string) {
  if (d.kind === 'fee') return `/fees/${studentId}`;
  if (d.kind === 'form') return `/forms/${d.id}`;
  if (d.kind === 'exam') return `/results/${studentId}`;
  return `/notices/${d.id}`;
}

function DeadlinesPanel({ data, studentId }: { data: DashboardStudent; studentId: string }) {
  return (
    <Panel icon={CalendarClock} title="Upcoming deadlines">
      {data.deadlines.length === 0 ? (
        <p className="text-sm text-ink-muted">Nothing due in the next 30 days.</p>
      ) : (
        <ul className="divide-y divide-line">
          {data.deadlines.slice(0, 6).map((d) => {
            const Icon = DEADLINE_ICON[d.kind];
            return (
              <li key={`${d.kind}-${d.id}`}>
                <Link
                  to={deadlineLink(d, studentId)}
                  className="flex items-center gap-3 py-2 text-sm"
                >
                  <span className="flex w-12 shrink-0 flex-col items-center rounded-control bg-subtle py-1 text-center leading-tight">
                    <span className="text-[11px] text-ink-muted uppercase">
                      {new Date(`${d.date}T00:00:00`).toLocaleString('en-IN', { month: 'short' })}
                    </span>
                    <span className="font-semibold text-ink">{Number(d.date.slice(8, 10))}</span>
                  </span>
                  <Icon className="size-4 shrink-0 text-ink-muted" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-ink">{d.title}</span>
                  {d.overdue ? <Badge tone="danger">Overdue</Badge> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function NoticesPanel({ dashboard }: { dashboard: PortalDashboard }) {
  const items = dashboard.announcements.items;
  return (
    <Panel
      icon={Megaphone}
      title="College announcements"
      action={<SectionLink to="/notices">All notices</SectionLink>}
    >
      {items.length === 0 ? (
        <p className="text-sm text-ink-muted">No announcements yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((n) => (
            <li key={n.id} className="py-2">
              <Link to={`/notices/${n.id}`} className="block text-sm">
                <span className="flex items-center gap-2">
                  {!n.is_read ? (
                    <span
                      className="size-2 shrink-0 rounded-full bg-brand-600"
                      aria-label="Unread"
                    />
                  ) : null}
                  <span className={cx('truncate', n.is_read ? 'text-ink' : 'font-medium text-ink')}>
                    {n.title}
                  </span>
                  {n.priority === 'urgent' ? <Badge tone="danger">Urgent</Badge> : null}
                  {n.priority === 'important' ? <Badge tone="warning">Important</Badge> : null}
                </span>
                <span className="text-xs text-ink-muted">
                  {n.kind_label} · {formatDate(n.published_at)}
                  {n.event_starts_at ? ` · ${formatDateTime(n.event_starts_at)}` : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function InboxPanel({ dashboard }: { dashboard: PortalDashboard }) {
  const { items, unread } = dashboard.notifications;
  return (
    <Panel
      icon={BellRing}
      title={
        unread ? `${STRINGS.home.recentMessages} (${unread} unread)` : STRINGS.home.recentMessages
      }
      action={<SectionLink to="/inbox">Inbox</SectionLink>}
    >
      {items.length === 0 ? (
        <p className="text-sm text-ink-muted">
          Messages from the college about attendance, fees, results and forms appear here.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((n) => (
            <li key={n.id} className="py-2 text-sm">
              <span className="flex items-center gap-2">
                {!n.read_at ? (
                  <span className="size-2 shrink-0 rounded-full bg-brand-600" aria-label="Unread" />
                ) : null}
                <span className={cx('truncate', n.read_at ? 'text-ink' : 'font-medium text-ink')}>
                  {n.title}
                </span>
              </span>
              <span className="text-xs text-ink-muted">
                {formatDateTime(n.created_at)}
                {n.student_name ? ` · ${n.student_name}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function EventsPanel({ dashboard }: { dashboard: PortalDashboard }) {
  const items = dashboard.events.slice(0, 4);
  return (
    <Panel
      icon={CalendarDays}
      title={STRINGS.home.events}
      action={<SectionLink to="/events">{STRINGS.home.allEvents}</SectionLink>}
    >
      {items.length === 0 ? (
        <p className="text-sm text-ink-muted">{STRINGS.home.noEvents}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((e) => (
            <li key={e.id} className="py-2">
              <Link to={`/events/${e.id}`} className="block text-sm">
                <span className="block truncate font-medium text-ink">{e.title}</span>
                <span className="text-xs text-ink-muted">
                  {formatDateTime(e.event_starts_at)}
                  {e.event_venue ? ` · ${e.event_venue}` : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Shortcuts to the pages used most (S-22). Fees only when the college shows them. */
function QuickActions({ data, studentId }: { data: DashboardStudent; studentId: string }) {
  const actions = [
    { to: `/attendance/${studentId}`, label: STRINGS.actions.attendance, icon: CalendarCheck },
    { to: `/results/${studentId}`, label: STRINGS.actions.results, icon: Award },
    ...(data.fees.visibility === 'hidden'
      ? []
      : [{ to: `/fees/${studentId}`, label: STRINGS.actions.fees, icon: Wallet }]),
    { to: '/forms', label: STRINGS.actions.forms, icon: ClipboardList },
    { to: '/queries/new', label: STRINGS.actions.askOffice, icon: MessageSquare },
    { to: '/inbox', label: STRINGS.actions.inbox, icon: Inbox },
  ];
  return (
    <nav aria-label={STRINGS.home.quickActions}>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {actions.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link
              to={to}
              className="flex h-full items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm font-medium text-ink hover:border-brand-300 hover:bg-subtle focus-visible:outline-2 focus-visible:outline-brand-600"
            >
              <Icon className="size-4 shrink-0 text-brand-700" aria-hidden />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ------------------------------------------------------------------ page

function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading your dashboard">
      <Skeleton className="h-24 w-full" />
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    </div>
  );
}

function Dashboard() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const requested = params.get('student');
  const dashboard = useQuery({
    queryKey: dashboardKey(requested),
    queryFn: ({ signal }) => api.portal.dashboard(requested, signal),
    // Keep the current child on screen while the next one loads.
    placeholderData: keepPreviousData,
  });

  if (dashboard.isPending) return <DashboardSkeleton />;
  if (dashboard.isError) {
    if (requested && dashboard.error instanceof ApiClientError && dashboard.error.status === 404) {
      // A student id that is not the user's own or linked child (A-41).
      return (
        <Alert
          tone="warning"
          title="This student is not linked to your account"
          action={
            <Button variant="secondary" size="sm" onClick={() => setParams({}, { replace: true })}>
              Show my dashboard
            </Button>
          }
        >
          The link may be old, or meant for another account.
        </Alert>
      );
    }
    return (
      <Alert
        tone="danger"
        title="We couldn't load your dashboard"
        action={
          <Button variant="secondary" size="sm" onClick={() => void dashboard.refetch()}>
            Try again
          </Button>
        }
      >
        {errorMessage(dashboard.error)}
      </Alert>
    );
  }
  const d = dashboard.data;
  const own = user?.role === 'STUDENT';
  if (d.students.length === 0 || !d.student || !d.selected_student_id) {
    return (
      <>
        <Card className="mb-6">
          <EmptyState
            icon={<UserRound className="size-5" aria-hidden />}
            title={
              own
                ? 'Your account is not linked to a student record yet'
                : 'No students linked to your account'
            }
            description="The college office links accounts to student records. Contact them if this is wrong."
          />
        </Card>
        <div className="grid gap-4 md:grid-cols-2">
          <NoticesPanel dashboard={d} />
          <EventsPanel dashboard={d} />
          <InboxPanel dashboard={d} />
        </div>
      </>
    );
  }
  const sid = d.selected_student_id;
  return (
    <>
      <StudentSwitcher
        students={d.students}
        selected={sid}
        onSelect={(id) => setParams({ student: id }, { replace: true })}
      />
      <div className="space-y-4">
        <ProfileCard student={d.student.profile} own={own} />
        <QuickActions data={d.student} studentId={sid} />
        <Warnings data={d.student} base={sid} />
        <div className="grid gap-4 md:grid-cols-2">
          <AttendancePanel data={d.student} studentId={sid} />
          <FeesPanel fees={d.student.fees} studentId={sid} />
          <ResultsPanel data={d.student} studentId={sid} />
          <FormsPanel data={d.student} />
          <DeadlinesPanel data={d.student} studentId={sid} />
          <EventsPanel dashboard={d} />
          <NoticesPanel dashboard={d} />
          <InboxPanel dashboard={d} />
          <Panel icon={FileText} title="Questions for the college">
            <p className="text-sm text-ink-muted">
              Ask the college office about attendance, fees, examinations or anything else. You can
              follow the answer here.
            </p>
            <div className="mt-3">
              <SectionLink to="/queries">Ask a question</SectionLink>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

export function HomePage() {
  const { user } = useAuth();
  const status = useServiceChecks(api);
  if (!user) return null;
  if (user.limited) return <PendingHome />;
  const firstName = user.full_name.split(/\s+/)[0] ?? user.full_name;

  return (
    <>
      <WelcomeBanner />
      <ChooseClassCard className="mb-6" />
      <section className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {STRINGS.home.greeting(dayPart(), firstName)}
        </h1>
        <p className="mt-2 max-w-prose text-ink-muted">
          {user.role === 'PARENT' ? STRINGS.home.overviewParent : STRINGS.home.overviewStudent}
          {user.institution ? ` ${user.institution.name}.` : ''}
        </p>
        <div className="mt-3 flex items-center gap-2 text-sm text-ink-muted">
          {status.loading ? (
            <>
              <Spinner size="sm" label={null} /> Connecting to EduConnect…
            </>
          ) : status.allOperational ? (
            <Badge tone="success" dot>
              EduConnect is online
            </Badge>
          ) : (
            <Link to="/status" className="hover:underline">
              <Badge tone="warning" dot>
                Some services are unavailable
              </Badge>
            </Link>
          )}
        </div>
      </section>

      {status.health.isError ? (
        <Alert
          tone="danger"
          title="We can't reach EduConnect right now"
          className="mb-6"
          action={
            <Button variant="secondary" size="sm" onClick={status.refresh}>
              Try again
            </Button>
          }
        >
          Check your internet connection. If the problem continues, contact the college office.
        </Alert>
      ) : null}

      <Dashboard />
    </>
  );
}
