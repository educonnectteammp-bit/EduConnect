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
  formatDate,
  formatDateTime,
  PendingHome,
  rupees,
  titleCase,
  WelcomeBanner,
  LinkChildCard,
  messageKind,
} from '@educonnect/screens';
import {
  Alert,
  Avatar,
  Badge,
  BarList,
  Button,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  CardLink,
  cx,
  DateTile,
  EmptyState,
  IconTile,
  PageHeader,
  PanelEmpty,
  PanelList,
  PanelRow,
  Skeleton,
  StatCard,
  StatGrid,
  type AccentTone,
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
  Megaphone,
  MessageSquare,
  UserRound,
  Wallet,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AttendanceBadge, AttendanceMeter, AttendanceRing } from '../components/AttendanceMeter';
import { FeeMeter } from '../components/FeeMeter';
import { ActionLink, LoadError, AddChildLink } from '../components/PortalHeader';
import { StudentSwitcher } from '../components/StudentSwitcher';
import { api } from '../lib/api';
import { attendanceTone, dashboardKey } from '../lib/portal';

function placement(s: PortalStudent) {
  return s.division_name
    ? `${divisionLabel(s.division_name)} · Semester ${s.semester_number} · Roll ${s.roll_no}`
    : 'Not enrolled this semester';
}

// ------------------------------------------------------------------ welcome

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full bg-surface/80 px-3 py-1 text-xs font-medium text-ink ring-1 ring-line/70">
      {children}
    </span>
  );
}

/** Greeting on the soft card. A student's own class and record are part of it. */
function Welcome({ record }: { record?: PortalStudent }) {
  const { user } = useAuth();
  const status = useServiceChecks(api);
  if (!user) return null;
  const firstName = user.full_name.split(/\s+/)[0] ?? user.full_name;
  return (
    <>
      <PageHeader
        variant="hero"
        leading={
          <Avatar name={user.full_name} size="lg" className="max-sm:size-12 max-sm:text-base" />
        }
        title={STRINGS.home.greeting(dayPart(), firstName)}
        description={
          <>
            <span className="block">
              {user.role === 'PARENT' ? STRINGS.home.overviewParent : STRINGS.home.overviewStudent}
              {user.institution ? ` ${user.institution.name}.` : ''}
            </span>
            <span className="mt-3 flex flex-wrap items-center gap-2">
              {record ? (
                <>
                  <Chip>{record.course_name}</Chip>
                  <Chip>{placement(record)}</Chip>
                  <Chip>Enrollment no. {record.enrollment_no}</Chip>
                </>
              ) : null}
              {status.loading ? null : status.allOperational ? (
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
            </span>
          </>
        }
        actions={record ? <RecordLink student={record} own /> : undefined}
      />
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
    </>
  );
}

function RecordLink({ student, own }: { student: PortalStudent; own: boolean }) {
  return (
    <Link
      to={`/students/${student.id}`}
      aria-label={`${own ? 'View my record' : 'View record'}: ${student.full_name}`}
      className={buttonStyles({ variant: 'secondary', size: 'sm' })}
    >
      {own ? 'My full record' : 'Full record'}
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  );
}

/** Whose figures follow: shown to parents, under their own greeting. */
function ProfileCard({ student }: { student: PortalStudent }) {
  return (
    <section
      aria-label="Student"
      className="flex flex-wrap items-center gap-4 rounded-card border border-info/15 bg-linear-120 from-info-soft via-surface to-surface p-5 shadow-card"
    >
      <Avatar name={student.full_name} size="lg" className="max-sm:size-12 max-sm:text-base" />
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-lg font-semibold break-words text-ink">{student.full_name}</h2>
        {student.relationship ? (
          <p className="text-sm text-ink-muted">
            You are linked as {titleCase(student.relationship).toLowerCase()}
            {student.is_primary ? ' and are the main contact' : ''}
          </p>
        ) : null}
        <p className="mt-2.5 flex flex-wrap gap-2">
          <Chip>{student.course_name}</Chip>
          <Chip>{placement(student)}</Chip>
          <Chip>Enrollment no. {student.enrollment_no}</Chip>
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <RecordLink student={student} own={false} />
        <AddChildLink variant="ghost" />
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ alerts and figures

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
          action={<ActionLink to={i.to}>View details</ActionLink>}
        >
          {i.text}
        </Alert>
      ))}
    </section>
  );
}

/** The four figures looked at most. A problem is said in words, not only in colour. */
function Figures({
  data,
  studentId,
  unread,
}: {
  data: DashboardStudent;
  studentId: string;
  unread: number;
}) {
  const { overall, threshold } = data.attendance;
  const fees = data.fees;
  const latest = data.results.latest;
  const problem = (text: string) => <span className="font-medium text-danger">{text}</span>;
  return (
    <StatGrid>
      <StatCard
        label="Attendance"
        value={overall && overall.percentage !== null ? `${overall.percentage}%` : '–'}
        hint={
          !overall || overall.counted === 0
            ? 'No lectures marked yet'
            : overall.is_short
              ? problem(`Below the required ${threshold}%`)
              : `${threshold}% is required`
        }
        icon={CalendarCheck}
        tone="brand"
        to={`/attendance/${studentId}`}
      />
      {fees.visibility === 'hidden' ? (
        <StatCard
          label="Fees due"
          value="–"
          hint="Shared with parents only"
          icon={Wallet}
          tone="accent"
        />
      ) : (
        <StatCard
          label="Fees due"
          value={
            'balance' in fees.summary
              ? rupees(fees.summary.balance)
              : fees.summary.all_paid
                ? 'All paid'
                : 'Amount due'
          }
          hint={
            fees.summary.overdue_count > 0
              ? problem(`${fees.summary.overdue_count} overdue`)
              : fees.summary.next_due_date
                ? `Next due ${formatDate(fees.summary.next_due_date)}`
                : 'Nothing is due'
          }
          icon={Wallet}
          tone="accent"
          to={`/fees/${studentId}`}
        />
      )}
      <StatCard
        label="Latest result"
        value={latest ? `${latest.percentage}%` : '–'}
        hint={
          latest
            ? `${latest.examination_name}${latest.grade ? ` · ${latest.grade}` : ''}`
            : 'No results published yet'
        }
        icon={Award}
        tone="success"
        to={latest ? `/results/${studentId}/${latest.examination_id}` : `/results/${studentId}`}
      />
      <StatCard
        label="Unread messages"
        value={unread}
        hint={unread ? 'Waiting in your inbox' : 'You have read everything'}
        icon={BellRing}
        tone="info"
        to="/inbox"
      />
    </StatGrid>
  );
}

/** Shortcuts to the pages used most (S-22). Fees only when the college shows them. */
function QuickActions({ data, studentId }: { data: DashboardStudent; studentId: string }) {
  const actions: { to: string; label: string; icon: typeof Wallet; tone: AccentTone }[] = [
    {
      to: `/attendance/${studentId}`,
      label: STRINGS.actions.attendance,
      icon: CalendarCheck,
      tone: 'success',
    },
    { to: `/results/${studentId}`, label: STRINGS.actions.results, icon: Award, tone: 'brand' },
    ...(data.fees.visibility === 'hidden'
      ? []
      : [
          {
            to: `/fees/${studentId}`,
            label: STRINGS.actions.fees,
            icon: Wallet,
            tone: 'accent' as const,
          },
        ]),
    { to: '/forms', label: STRINGS.actions.forms, icon: ClipboardList, tone: 'info' },
    { to: '/queries/new', label: STRINGS.actions.askOffice, icon: MessageSquare, tone: 'brand' },
    { to: '/inbox', label: STRINGS.actions.inbox, icon: Inbox, tone: 'info' },
  ];
  return (
    <nav aria-label={STRINGS.home.quickActions}>
      <ul
        className={cx(
          'grid grid-cols-3 gap-2 sm:gap-3',
          actions.length === 6 ? 'md:grid-cols-6' : 'md:grid-cols-5',
        )}
      >
        {actions.map(({ to, label, icon, tone }) => (
          <li key={to}>
            <Link
              to={to}
              className="flex h-full flex-col items-center gap-2 rounded-card border border-line/70 bg-surface px-2 py-3.5 text-center text-xs font-medium text-ink shadow-card transition duration-200 hover:-translate-y-0.5 hover:shadow-raised motion-reduce:hover:translate-y-0 sm:text-sm"
            >
              <IconTile icon={icon} tone={tone} />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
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
    <Card className="@container md:col-span-2">
      <CardHeader
        title="Attendance"
        description={
          a.days && a.days.working
            ? STRINGS.home.attendanceDays(a.days.working, a.days.present, a.days.absent) +
              (a.days.leave ? ` · ${STRINGS.home.leaveDays(a.days.leave)}` : '')
            : undefined
        }
        icon={CalendarCheck}
        tone="success"
        actions={<CardLink to={`/attendance/${studentId}`} label="Details" about="of attendance" />}
      />
      {!a.semester ? (
        <PanelEmpty>No enrollment for this semester yet.</PanelEmpty>
      ) : !overall || overall.counted === 0 ? (
        <PanelEmpty>
          No lectures have been marked yet this semester. Attendance appears here as teachers mark
          it.
        </PanelEmpty>
      ) : (
        <CardBody className="grid items-center gap-6 @lg:grid-cols-[auto_1fr] @lg:gap-8">
          <div className="flex flex-col items-center gap-3">
            <AttendanceRing
              percentage={overall.percentage}
              threshold={a.threshold}
              short={overall.is_short}
              label="Overall attendance"
            />
            <AttendanceBadge
              percentage={overall.percentage}
              threshold={a.threshold}
              short={overall.is_short}
            />
            <p className="text-xs text-ink-muted">
              {overall.attended} of {overall.counted} lectures
            </p>
          </div>
          {lowest.length ? (
            <div className="min-w-0">
              <h3 className="mb-3 text-sm font-medium text-ink-muted">Subjects, lowest first</h3>
              <ul className="space-y-3.5">
                {lowest.map((s) => (
                  <li key={s.id}>
                    <div className="mb-1.5 flex justify-between gap-3 text-sm">
                      <span className="min-w-0 text-ink">
                        <span className="font-medium">{s.code}</span>{' '}
                        <span className="text-ink-muted">{s.name}</span>
                      </span>
                      <span
                        className={cx(
                          'font-semibold tabular-nums',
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
            </div>
          ) : null}
        </CardBody>
      )}
    </Card>
  );
}

function FeesPanel({ fees, studentId }: { fees: DashboardFees; studentId: string }) {
  if (fees.visibility === 'hidden') {
    return (
      <Card>
        <CardHeader title="Fees" icon={Wallet} tone="accent" />
        <PanelEmpty>
          Your college shares fee details with parents. Ask the college office for your fee
          position.
        </PanelEmpty>
      </Card>
    );
  }
  const summary = fees.summary;
  const last = fees.recent_payments[0];
  return (
    <Card className="flex flex-col">
      <CardHeader
        title="Fees"
        icon={Wallet}
        tone="accent"
        actions={<CardLink to={`/fees/${studentId}`} label="View all" about="fees and receipts" />}
      />
      {'balance' in summary && summary.paid + summary.balance > 0 ? (
        <CardBody className="pb-3">
          <FeeMeter paid={summary.paid} balance={summary.balance} />
        </CardBody>
      ) : null}
      {fees.pending.length ? (
        <PanelList>
          {fees.pending.slice(0, 4).map((f) => (
            <PanelRow
              key={f.id}
              title={f.name}
              detail={
                f.due_date
                  ? `${f.balance !== undefined ? `${rupees(f.balance)} · ` : ''}Due ${formatDate(f.due_date)}`
                  : f.balance !== undefined
                    ? rupees(f.balance)
                    : undefined
              }
              trailing={
                <Badge tone={FEE_STATUS_TONE[f.display_status]}>
                  {FEE_STATUS_LABEL[f.display_status]}
                </Badge>
              }
            />
          ))}
        </PanelList>
      ) : (
        <PanelEmpty>Nothing is due. All fees are settled.</PanelEmpty>
      )}
      {last ? (
        <p className="mt-auto border-t border-line/70 px-5 py-3 text-xs text-ink-muted">
          Last payment {rupees(last.amount)} on {formatDate(last.paid_at)} · receipt{' '}
          {last.receipt_no}
        </p>
      ) : null}
    </Card>
  );
}

function ResultsPanel({ data, studentId }: { data: DashboardStudent; studentId: string }) {
  const r = data.results;
  const trend = r.progress.trend.slice(-5);
  const next = r.upcoming[0];
  return (
    <Card className="flex flex-col">
      <CardHeader
        title="Results and progress"
        icon={Award}
        actions={<CardLink to={`/results/${studentId}`} label="View all" about="results" />}
      />
      {r.latest ? (
        <PanelList>
          <PanelRow
            title={r.latest.examination_name}
            to={`/results/${studentId}/${r.latest.examination_id}`}
            detail={`${r.latest.total_obtained} / ${r.latest.total_max} · ${r.latest.percentage}%${
              r.latest.grade ? ` · ${r.latest.grade}` : ''
            }`}
            trailing={
              <Badge tone={r.latest.result === 'pass' ? 'success' : 'danger'} dot>
                {r.latest.result === 'pass' ? 'Passed' : 'Not passed'}
              </Badge>
            }
          />
        </PanelList>
      ) : (
        <PanelEmpty>
          No results published yet. Marks appear here only after the college publishes them.
        </PanelEmpty>
      )}
      {trend.length > 1 ? (
        <CardBody className="pt-1">
          <h3 className="text-sm font-medium text-ink-muted">Percentage by examination</h3>
          <BarList
            name="Percentage by examination"
            note={
              r.progress.average_percentage !== null
                ? `Average ${r.progress.average_percentage}%`
                : undefined
            }
            max={100}
            labelHeader="Examination"
            valueHeader="Percentage"
            empty={{ title: 'No results yet', description: '' }}
            data={trend.map((t) => ({
              key: t.examination_id,
              label: t.examination_name,
              value: t.percentage,
              display: `${t.percentage}%${t.result === 'pass' ? '' : ' · not passed'}`,
            }))}
          />
        </CardBody>
      ) : null}
      {next ? (
        <div className="mx-5 mt-auto mb-5 flex items-center gap-3 rounded-tile bg-brand-50 px-4 py-3 text-sm">
          <CalendarClock className="size-5 shrink-0 text-brand-700" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium text-ink">Coming up: {next.name}</p>
            <p className="text-xs text-ink-muted">
              {next.starts_on ? `From ${formatDate(next.starts_on)}` : 'Dates to be announced'} ·{' '}
              {next.papers.length} paper{next.papers.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function MiniStat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div
      className={cx(
        'flex flex-col-reverse rounded-control px-2 py-2.5 text-center',
        value ? tone : 'bg-subtle',
      )}
    >
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="text-lg leading-tight font-semibold text-ink tabular-nums">{value}</dd>
    </div>
  );
}

function FormsPanel({ data }: { data: DashboardStudent }) {
  const f = data.forms;
  const d = data.documents;
  return (
    <Card className="flex flex-col">
      <CardHeader
        title="Forms and documents"
        icon={ClipboardList}
        tone="info"
        actions={<CardLink to="/forms" label="View all" about="forms" />}
      />
      <CardBody className="pb-3">
        <dl className="grid grid-cols-3 gap-2">
          <MiniStat label="To do" value={f.summary.to_do} tone="bg-warning-soft" />
          <MiniStat label="Overdue" value={f.summary.overdue} tone="bg-danger-soft" />
          <MiniStat label="In review" value={f.summary.waiting_review} tone="bg-info-soft" />
        </dl>
      </CardBody>
      {f.pending.length ? (
        <PanelList>
          {f.pending.map((item) => (
            <PanelRow
              key={item.id}
              title={item.title}
              to={`/forms/${item.id}`}
              detail={item.due_at ? `Closes ${formatDateTime(item.due_at)}` : 'No closing date'}
              trailing={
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
              }
            />
          ))}
        </PanelList>
      ) : (
        <PanelEmpty>No forms are waiting to be filled in.</PanelEmpty>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 border-t border-line/70 px-5 py-2 text-sm">
        <span className="flex flex-wrap items-center gap-2 text-ink-muted">
          <FolderOpen className="size-4" aria-hidden />
          {d.total} document{d.total === 1 ? '' : 's'} on record
          {d.pending ? <Badge tone="warning">{d.pending} awaiting check</Badge> : null}
          {d.rejected ? <Badge tone="danger">{d.rejected} rejected</Badge> : null}
        </span>
        <CardLink to="/documents" label="Documents" />
      </div>
    </Card>
  );
}

const DEADLINE: Record<DashboardDeadline['kind'], { label: string; to(id: string): string }> = {
  fee: { label: 'Fee', to: () => '/fees' },
  form: { label: 'Form', to: (id) => `/forms/${id}` },
  exam: { label: 'Examination', to: () => '/results' },
  event: { label: 'Event', to: (id) => `/notices/${id}` },
};

function DeadlinesPanel({ data, studentId }: { data: DashboardStudent; studentId: string }) {
  return (
    <Card>
      <CardHeader title="Upcoming deadlines" icon={CalendarClock} tone="warning" />
      {data.deadlines.length === 0 ? (
        <PanelEmpty>Nothing due in the next 30 days.</PanelEmpty>
      ) : (
        <PanelList>
          {data.deadlines.slice(0, 6).map((d) => {
            const kind = DEADLINE[d.kind];
            return (
              <PanelRow
                key={`${d.kind}-${d.id}`}
                leading={<DateTile value={d.date} tone={d.overdue ? 'danger' : 'accent'} />}
                title={d.title}
                to={
                  d.kind === 'fee' || d.kind === 'exam'
                    ? `${kind.to(d.id)}/${studentId}`
                    : kind.to(d.id)
                }
                detail={`${kind.label} · ${formatDate(d.date)}`}
                trailing={d.overdue ? <Badge tone="danger">Overdue</Badge> : undefined}
              />
            );
          })}
        </PanelList>
      )}
    </Card>
  );
}

/** "New" and the priority of a notice or message, in words. */
function Marks({ unread, priority }: { unread: boolean; priority?: string }) {
  if (!unread && priority !== 'urgent' && priority !== 'important') return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {unread ? <Badge tone="info">New</Badge> : null}
      {priority === 'urgent' ? <Badge tone="danger">Urgent</Badge> : null}
      {priority === 'important' ? <Badge tone="warning">Important</Badge> : null}
    </span>
  );
}

function NoticesPanel({ dashboard }: { dashboard: PortalDashboard }) {
  const items = dashboard.announcements.items;
  return (
    <Card>
      <CardHeader
        title="College announcements"
        icon={Megaphone}
        tone="accent"
        actions={<CardLink to="/notices" label="View all" about="notices" />}
      />
      {items.length === 0 ? (
        <PanelEmpty>No announcements yet.</PanelEmpty>
      ) : (
        <PanelList>
          {items.map((n) => (
            <PanelRow
              key={n.id}
              title={n.title}
              to={`/notices/${n.id}`}
              detail={`${n.kind_label} · ${formatDate(n.published_at)}`}
              trailing={<Marks unread={!n.is_read} priority={n.priority} />}
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}

function InboxPanel({ dashboard }: { dashboard: PortalDashboard }) {
  const { items, unread } = dashboard.notifications;
  return (
    <Card className="md:max-xl:col-span-2">
      <CardHeader
        title={
          unread ? `${STRINGS.home.recentMessages} (${unread} unread)` : STRINGS.home.recentMessages
        }
        icon={BellRing}
        tone="info"
        actions={<CardLink to="/inbox" label="View all" about="messages" />}
      />
      {items.length === 0 ? (
        <PanelEmpty>
          Messages from the college about attendance, fees, results and forms appear here.
        </PanelEmpty>
      ) : (
        <PanelList>
          {items.map((n) => (
            <PanelRow
              key={n.id}
              icon={messageKind(n).icon}
              tone={n.read_at ? 'neutral' : 'info'}
              title={n.title}
              detail={`${formatDateTime(n.created_at)}${n.student_name ? ` · ${n.student_name}` : ''}`}
              trailing={<Marks unread={!n.read_at} priority={n.priority} />}
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}

function EventsPanel({ dashboard }: { dashboard: PortalDashboard }) {
  const items = dashboard.events.slice(0, 4);
  return (
    <Card>
      <CardHeader
        title={STRINGS.home.events}
        icon={CalendarDays}
        actions={<CardLink to="/events" label="View all" about="events" />}
      />
      {items.length === 0 ? (
        <PanelEmpty>{STRINGS.home.noEvents}</PanelEmpty>
      ) : (
        <PanelList>
          {items.map((e) => (
            <PanelRow
              key={e.id}
              leading={<DateTile value={e.event_starts_at} />}
              title={e.title}
              to={`/events/${e.id}`}
              detail={`${formatDateTime(e.event_starts_at)}${e.event_venue ? ` · ${e.event_venue}` : ''}`}
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}

function AskTheOffice() {
  return (
    <section
      aria-label="Questions for the college"
      className="flex flex-wrap items-center gap-4 rounded-card border border-line/70 bg-linear-120 from-brand-50 via-surface to-accent-soft p-5 shadow-card"
    >
      <IconTile icon={FileText} size="lg" />
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-[1.0625rem] font-semibold text-ink">Questions for the college</h2>
        <p className="mt-0.5 text-sm text-ink-muted">
          Ask the college office about attendance, fees, examinations or anything else. You can
          follow the answer here.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link to="/queries" className={buttonStyles({ variant: 'secondary' })}>
          My questions
        </Link>
        <Link to="/queries/new" className={buttonStyles()}>
          Ask a question
        </Link>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ page

function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading your dashboard">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 rounded-card" />
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-56 rounded-card" />
        ))}
      </div>
    </div>
  );
}

function Dashboard() {
  const { user } = useAuth();
  const own = user?.role === 'STUDENT';
  const [params, setParams] = useSearchParams();
  const requested = params.get('student');
  const dashboard = useQuery({
    queryKey: dashboardKey(requested),
    queryFn: ({ signal }) => api.portal.dashboard(requested, signal),
    // Keep the current child on screen while the next one loads.
    placeholderData: keepPreviousData,
  });

  if (dashboard.isPending) {
    return (
      <>
        <Welcome />
        <DashboardSkeleton />
      </>
    );
  }
  if (dashboard.isError) {
    // A student id that is not the user's own or linked child (A-41).
    const notLinked =
      requested && dashboard.error instanceof ApiClientError && dashboard.error.status === 404;
    return (
      <>
        <Welcome />
        {notLinked ? (
          <Alert
            tone="warning"
            title="This student is not linked to your account"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setParams({}, { replace: true })}
              >
                Show my dashboard
              </Button>
            }
          >
            The link may be old, or meant for another account.
          </Alert>
        ) : (
          <LoadError
            title="We couldn't load your dashboard"
            error={dashboard.error}
            retry={() => void dashboard.refetch()}
          />
        )}
      </>
    );
  }
  const d = dashboard.data;
  if (d.students.length === 0 || !d.student || !d.selected_student_id) {
    return (
      <>
        <Welcome />
        <Card className={own ? 'mb-6' : 'mb-4'}>
          <EmptyState
            icon={<UserRound className="size-5" aria-hidden />}
            title={
              own
                ? 'Your account is not linked to a student record yet'
                : 'No students linked to your account'
            }
            description={
              own
                ? 'The college office links accounts to student records. Contact them if this is wrong.'
                : 'Ask to link your child below. Attendance, results and fees appear here once the college approves the link.'
            }
          />
        </Card>
        {own ? null : <LinkChildCard className="mb-6" />}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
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
      <Welcome record={own ? d.student.profile : undefined} />
      <StudentSwitcher
        students={d.students}
        selected={sid}
        onSelect={(id) => setParams({ student: id }, { replace: true })}
      />
      <div className="space-y-6">
        {own ? null : <ProfileCard student={d.student.profile} />}
        <Warnings data={d.student} base={sid} />
        <Figures data={d.student} studentId={sid} unread={d.notifications.unread} />
        <QuickActions data={d.student} studentId={sid} />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <AttendancePanel data={d.student} studentId={sid} />
          <DeadlinesPanel data={d.student} studentId={sid} />
          <FeesPanel fees={d.student.fees} studentId={sid} />
          <ResultsPanel data={d.student} studentId={sid} />
          <FormsPanel data={d.student} />
          <NoticesPanel dashboard={d} />
          <EventsPanel dashboard={d} />
          <InboxPanel dashboard={d} />
        </div>
        <AskTheOffice />
      </div>
    </>
  );
}

export function HomePage() {
  const { user } = useAuth();
  if (!user) return null;
  if (user.limited) return <PendingHome />;
  return (
    <>
      <WelcomeBanner />
      <ChooseClassCard className="mb-6" />
      <Dashboard />
    </>
  );
}
