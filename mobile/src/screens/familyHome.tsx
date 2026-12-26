/** The home page of a parent or student, in the order of the website's home page. */
import {
  STRINGS,
  dayPart,
  type DashboardDeadline,
  type DashboardStudent,
  type PortalDashboard,
  type PortalStudent,
} from '@educonnect/api-client';
import { shadows } from '@educonnect/ui/tokens';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { Icon } from '@/components/Icon';
import {
  AttendanceBadge,
  AttendanceMeter,
  AttendanceRing,
  BarList,
  FeeMeter,
  attendanceTone,
} from '@/components/charts';
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Card,
  CardLink,
  Cards,
  Chip,
  DateTile,
  Divider,
  IconTile,
  MiniStats,
  Page,
  PanelEmpty,
  PanelList,
  PanelRow,
  QuickActions,
  Row,
  StatCard,
  StatGrid,
  T,
  alpha,
  wash,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatDateTime, formatMoney, sentence } from '@/lib/format';
import { FEE_STATUS, divisionLabel, messageKind, priorityBadge } from '@/lib/labels';
import { openPortal } from '@/lib/portal';
import { useTheme } from '@/lib/theme';
import { ChooseClassCard } from '@/screens/chooseClass';
import { Gate, StudentSwitcher, useStudentData } from './family';
import { openNotice } from './notices';

const placement = (s: PortalStudent) =>
  s.division_name
    ? `${divisionLabel(s.division_name)} · Semester ${s.semester_number} · Roll ${s.roll_no}`
    : 'Not enrolled this semester';

const openResult = (student: string, exam: string) =>
  router.push({ pathname: '/result/[student]/[exam]', params: { student, exam } });

export function FamilyHome() {
  const { user } = useAuth();
  const data = useStudentData();
  const { student, dashboard } = data;
  const own = user?.role === 'STUDENT';
  const first = user?.full_name.split(/\s+/)[0] ?? '';
  const record = own ? student?.profile : undefined;
  const d = dashboard.data;
  return (
    <Page
      hero
      leading={<Avatar name={user?.full_name ?? ''} size={48} />}
      title={STRINGS.home.greeting(dayPart(), first)}
      description={`${own ? STRINGS.home.overviewStudent : STRINGS.home.overviewParent}${
        user?.institution ? ` ${user.institution.name}.` : ''
      }`}
      extra={
        <Row style={{ gap: 8, marginTop: 12 }}>
          {record ? (
            <>
              <Chip label={record.course_name} />
              <Chip label={placement(record)} />
              <Chip label={`Enrollment no. ${record.enrollment_no}`} />
            </>
          ) : null}
          <ServiceBadge />
        </Row>
      }
      actions={
        record ? (
          <Button
            label="My full record"
            trailingIcon="chevron-right"
            variant="secondary"
            size="sm"
            accessibilityHint="Opens the web portal"
            onPress={() => openPortal(`/students/${record.id}`)}
          />
        ) : undefined
      }
      refreshing={data.refreshing}
      onRefresh={data.refresh}
    >
      <ChooseClassCard />
      <StudentSwitcher />
      {data.state !== 'ready' || !student || !d ? (
        <>
          <Gate {...data} what="your dashboard" />
          {data.state === 'none' && d ? (
            <Cards>
              <NoticesPanel dashboard={d} />
              <EventsPanel dashboard={d} />
              <MessagesPanel dashboard={d} />
            </Cards>
          ) : null}
        </>
      ) : (
        <>
          {own ? null : <ProfileCard student={student.profile} />}
          <Warnings data={student} />
          <Figures data={student} unread={d.notifications.unread} />
          <Shortcuts data={student} />
          <Cards>
            <AttendancePanel data={student} />
            <DeadlinesPanel data={student} />
            <FeesPanel data={student} />
            <ResultsPanel data={student} />
            <FormsPanel data={student} />
            <NoticesPanel dashboard={d} />
            <EventsPanel dashboard={d} />
            <MessagesPanel dashboard={d} />
          </Cards>
          <AskTheOffice />
        </>
      )}
    </Page>
  );
}

/** "EduConnect is online", from the same check as the website's status page. */
function ServiceBadge() {
  const service = useQuery({
    queryKey: ['system', 'readiness'],
    queryFn: ({ signal }) => api().readiness(signal),
    refetchInterval: 60_000,
  });
  if (service.isPending) return null;
  return service.data?.status === 'ready' ? (
    <Badge dot tone="success" label="EduConnect is online" />
  ) : (
    <Badge dot tone="warning" label="Some services are unavailable" />
  );
}

/** Whose figures follow: shown to parents, under their own greeting. */
function ProfileCard({ student }: { student: PortalStudent }) {
  const { c, radius } = useTheme();
  return (
    <View
      style={[
        {
          gap: 16,
          padding: 20,
          borderWidth: 1,
          borderColor: alpha(c.info, 0.15),
          borderRadius: radius.card,
          boxShadow: shadows.card,
        },
        wash(c['info-soft'], c.surface, c.surface),
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
        <Avatar name={student.full_name} size={48} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T variant="heading" style={{ fontSize: 18 }}>
            {student.full_name}
          </T>
          {student.relationship ? (
            <T variant="muted">
              You are linked as {sentence(student.relationship).toLowerCase()}
              {student.is_primary ? ' and are the main contact' : ''}
            </T>
          ) : null}
          <Row style={{ gap: 8, marginTop: 10 }}>
            <Chip label={student.course_name} />
            <Chip label={placement(student)} />
            <Chip label={`Enrollment no. ${student.enrollment_no}`} />
          </Row>
        </View>
      </View>
      <Row style={{ gap: 8 }}>
        <Button
          label="Full record"
          trailingIcon="chevron-right"
          variant="secondary"
          size="sm"
          accessibilityLabel={`View record: ${student.full_name}`}
          accessibilityHint="Opens the web portal"
          onPress={() => openPortal(`/students/${student.id}`)}
        />
        <Button
          label="Add a child"
          icon="user-plus"
          variant="ghost"
          size="sm"
          onPress={() => router.navigate('/settings')}
        />
      </Row>
    </View>
  );
}

// ------------------------------------------------------------------ alerts and figures

function Warnings({ data }: { data: DashboardStudent }) {
  const items: { tone: 'danger' | 'warning'; title: string; text: string; open(): void }[] = [];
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
      open: () => router.navigate('/attendance'),
    });
  }
  const fees = data.fees;
  if (fees.visibility !== 'hidden' && fees.summary.overdue_count > 0) {
    const n = fees.summary.overdue_count;
    items.push({
      tone: 'danger',
      title: 'Fees overdue',
      text: `${n} fee${n === 1 ? ' is' : 's are'} past the due date.`,
      open: () => router.navigate('/fees'),
    });
  }
  const late = data.forms.summary.overdue;
  if (late > 0) {
    items.push({
      tone: 'warning',
      title: 'Forms overdue',
      text: `${late} form${late === 1 ? ' is' : 's are'} past the closing date and not submitted.`,
      open: () => router.navigate('/forms'),
    });
  }
  if (items.length === 0) return null;
  return (
    <View accessibilityLabel="Needs attention" style={{ gap: 12 }}>
      {items.map((i) => (
        <Callout key={i.title} tone={i.tone} title={i.title} detail={i.text}>
          <View style={{ marginTop: 10 }}>
            <Button
              label="View details"
              accessibilityLabel={`View details: ${i.title}`}
              variant="secondary"
              size="sm"
              onPress={i.open}
            />
          </View>
        </Callout>
      ))}
    </View>
  );
}

/** The four figures looked at most. A problem is said in words, not only in colour. */
function Figures({ data, unread }: { data: DashboardStudent; unread: number }) {
  const { overall, threshold } = data.attendance;
  const fees = data.fees;
  const latest = data.results.latest;
  return (
    <StatGrid>
      <StatCard
        label="Attendance"
        value={overall && overall.percentage !== null ? `${overall.percentage}%` : '–'}
        hint={
          !overall || overall.counted === 0
            ? 'No lectures marked yet'
            : overall.is_short
              ? `Below the required ${threshold}%`
              : `${threshold}% is required`
        }
        problem={overall?.is_short}
        icon="calendar-check"
        tone="brand"
        onPress={() => router.navigate('/attendance')}
      />
      {fees.visibility === 'hidden' ? (
        <StatCard
          label="Fees due"
          value="–"
          hint="Shared with parents only"
          icon="wallet"
          tone="accent"
        />
      ) : (
        <StatCard
          label="Fees due"
          value={
            'balance' in fees.summary
              ? formatMoney(fees.summary.balance)
              : fees.summary.all_paid
                ? 'All paid'
                : 'Amount due'
          }
          hint={
            fees.summary.overdue_count > 0
              ? `${fees.summary.overdue_count} overdue`
              : fees.summary.next_due_date
                ? `Next due ${formatDate(fees.summary.next_due_date)}`
                : 'Nothing is due'
          }
          problem={fees.summary.overdue_count > 0}
          icon="wallet"
          tone="accent"
          onPress={() => router.navigate('/fees')}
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
        icon="award"
        tone="success"
        onPress={() =>
          latest ? openResult(data.profile.id, latest.examination_id) : router.navigate('/results')
        }
      />
      <StatCard
        label="Unread messages"
        value={String(unread)}
        hint={unread ? 'Waiting in your inbox' : 'You have read everything'}
        icon="bell-ring"
        tone="info"
        onPress={() => router.navigate('/inbox')}
      />
    </StatGrid>
  );
}

/** Shortcuts to the pages used most (S-22). Fees only when the college shows them. */
function Shortcuts({ data }: { data: DashboardStudent }) {
  const t = STRINGS.actions;
  return (
    <QuickActions
      items={[
        {
          label: t.attendance,
          icon: 'calendar-check',
          tone: 'success',
          onPress: () => router.navigate('/attendance'),
        },
        {
          label: t.results,
          icon: 'award',
          tone: 'brand',
          onPress: () => router.navigate('/results'),
        },
        ...(data.fees.visibility === 'hidden'
          ? []
          : [
              {
                label: t.fees,
                icon: 'wallet' as const,
                tone: 'accent' as const,
                onPress: () => router.navigate('/fees'),
              },
            ]),
        {
          label: t.forms,
          icon: 'clipboard-list',
          tone: 'info',
          onPress: () => router.navigate('/forms'),
        },
        {
          label: t.askOffice,
          icon: 'message-square',
          tone: 'brand',
          external: true,
          onPress: () => openPortal('/queries/new'),
        },
        {
          label: t.inbox,
          icon: 'inbox',
          tone: 'info',
          onPress: () => router.navigate('/inbox'),
        },
      ]}
    />
  );
}

// ------------------------------------------------------------------ panels

function AttendancePanel({ data }: { data: DashboardStudent }) {
  const { c } = useTheme();
  const a = data.attendance;
  const overall = a.overall;
  const lowest = [...a.subjects]
    .filter((s) => s.percentage !== null)
    .sort((x, y) => (x.percentage ?? 0) - (y.percentage ?? 0))
    .slice(0, 4);
  const empty = !a.semester
    ? 'No enrollment for this semester yet.'
    : !overall || overall.counted === 0
      ? 'No lectures have been marked yet this semester. Attendance appears here as teachers mark it.'
      : null;
  return (
    <Card
      title="Attendance"
      description={
        a.days?.working
          ? STRINGS.home.attendanceDays(a.days.working, a.days.present, a.days.absent) +
            (a.days.leave ? ` · ${STRINGS.home.leaveDays(a.days.leave)}` : '')
          : undefined
      }
      icon="calendar-check"
      tone="success"
      action={
        <CardLink
          label="Details"
          accessibilityLabel="Details of attendance"
          onPress={() => router.navigate('/attendance')}
        />
      }
      flush={empty !== null}
    >
      {empty !== null || !overall ? (
        <PanelEmpty>{empty}</PanelEmpty>
      ) : (
        <>
          <View style={{ alignItems: 'center', gap: 12 }}>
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
            <T variant="small">
              {overall.attended} of {overall.counted} lectures
            </T>
          </View>
          {lowest.length ? (
            <View style={{ marginTop: 12, gap: 14 }}>
              <T variant="label" color={c['ink-muted']}>
                Subjects, lowest first
              </T>
              {lowest.map((s) => (
                <SubjectLine
                  key={s.id}
                  code={s.code}
                  name={s.name}
                  percentage={s.percentage}
                  threshold={a.threshold}
                  short={s.is_short}
                />
              ))}
            </View>
          ) : null}
        </>
      )}
    </Card>
  );
}

/** "DSU Data Structures … 100%" over its meter. */
export function SubjectLine({
  code,
  name,
  detail,
  problem,
  percentage,
  threshold,
  short,
}: {
  code: string;
  name: string;
  detail?: string;
  /** After the detail, in red. */
  problem?: string;
  percentage: number | null;
  threshold: number;
  short: boolean;
}) {
  const { c } = useTheme();
  const low = attendanceTone(percentage, threshold, short) === 'danger';
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T>
            <T variant="label">{code}</T> <T variant="muted">{name}</T>
          </T>
          {detail ? (
            <T variant="small" style={{ marginTop: 2 }}>
              {detail}
              {problem ? (
                <T variant="small" color={c.danger} style={{ fontWeight: '500' }}>
                  {` · ${problem}`}
                </T>
              ) : null}
            </T>
          ) : null}
        </View>
        <T variant="strong" color={low ? c.danger : undefined}>
          {percentage === null ? '–' : `${percentage}%`}
        </T>
      </View>
      <AttendanceMeter
        small
        percentage={percentage}
        threshold={threshold}
        short={short}
        label={`${name} attendance`}
      />
    </View>
  );
}

const DEADLINE: Record<DashboardDeadline['kind'], { label: string; open(id: string): void }> = {
  fee: { label: 'Fee', open: () => router.navigate('/fees') },
  form: { label: 'Form', open: (id) => openPortal(`/forms/${id}`) },
  exam: { label: 'Examination', open: () => router.navigate('/results') },
  event: { label: 'Event', open: (id) => openNotice(id, 'events') },
};

function DeadlinesPanel({ data }: { data: DashboardStudent }) {
  return (
    <Card title="Upcoming deadlines" icon="calendar-clock" tone="warning" flush>
      {data.deadlines.length === 0 ? (
        <PanelEmpty>Nothing due in the next 30 days.</PanelEmpty>
      ) : (
        <PanelList>
          {data.deadlines.slice(0, 6).map((d) => (
            <PanelRow
              key={`${d.kind}-${d.id}`}
              leading={<DateTile value={d.date} tone={d.overdue ? 'danger' : 'accent'} />}
              title={d.title}
              detail={`${DEADLINE[d.kind].label} · ${formatDate(d.date)}`}
              trailing={d.overdue ? <Badge label="Overdue" tone="danger" /> : undefined}
              external={d.kind === 'form'}
              onPress={() => DEADLINE[d.kind].open(d.id)}
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}

function FeesPanel({ data }: { data: DashboardStudent }) {
  const fees = data.fees;
  if (fees.visibility === 'hidden') {
    return (
      <Card title="Fees" icon="wallet" tone="accent" flush>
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
    <Card
      title="Fees"
      icon="wallet"
      tone="accent"
      flush
      action={
        <CardLink
          label="View all"
          accessibilityLabel="View all fees and receipts"
          onPress={() => router.navigate('/fees')}
        />
      }
    >
      {'balance' in summary && summary.paid + summary.balance > 0 ? (
        <View style={{ paddingHorizontal: 20, paddingVertical: 12 }}>
          <FeeMeter paid={summary.paid} balance={summary.balance} />
        </View>
      ) : null}
      {fees.pending.length ? (
        <PanelList>
          {fees.pending.slice(0, 4).map((f) => (
            <PanelRow
              key={f.id}
              title={f.name}
              detail={
                [
                  f.balance !== undefined ? formatMoney(f.balance) : null,
                  f.due_date ? `Due ${formatDate(f.due_date)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined
              }
              trailing={<Badge {...FEE_STATUS[f.display_status]} />}
            />
          ))}
        </PanelList>
      ) : (
        <PanelEmpty>Nothing is due. All fees are settled.</PanelEmpty>
      )}
      {last ? (
        <>
          <Divider />
          <T variant="small" style={{ paddingHorizontal: 20, paddingVertical: 12 }}>
            Last payment {formatMoney(last.amount)} on {formatDate(last.paid_at)} · receipt{' '}
            {last.receipt_no}
          </T>
        </>
      ) : null}
    </Card>
  );
}

function ResultsPanel({ data }: { data: DashboardStudent }) {
  const { c, radius } = useTheme();
  const r = data.results;
  const latest = r.latest;
  const trend = r.progress.trend.slice(-5);
  const next = r.upcoming[0];
  return (
    <Card
      title="Results and progress"
      icon="award"
      flush
      action={
        <CardLink
          label="View all"
          accessibilityLabel="View all results"
          onPress={() => router.navigate('/results')}
        />
      }
    >
      {latest ? (
        <PanelList>
          <PanelRow
            title={latest.examination_name}
            detail={`${latest.total_obtained} / ${latest.total_max} · ${latest.percentage}%${
              latest.grade ? ` · ${latest.grade}` : ''
            }`}
            trailing={
              <Badge
                dot
                tone={latest.result === 'pass' ? 'success' : 'danger'}
                label={latest.result === 'pass' ? 'Passed' : 'Not passed'}
              />
            }
            onPress={() => openResult(data.profile.id, latest.examination_id)}
          />
        </PanelList>
      ) : (
        <PanelEmpty>
          No results published yet. Marks appear here only after the college publishes them.
        </PanelEmpty>
      )}
      {trend.length > 1 ? (
        <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 20, gap: 10 }}>
          <T variant="label" color={c['ink-muted']}>
            Percentage by examination
          </T>
          <BarList
            label="Percentage by examination"
            data={trend.map((t) => ({
              key: t.examination_id,
              label: t.examination_name,
              value: t.percentage,
              display: `${t.percentage}%${t.result === 'pass' ? '' : ' · not passed'}`,
            }))}
          />
          {r.progress.average_percentage !== null ? (
            <T variant="small">Average {r.progress.average_percentage}%</T>
          ) : null}
        </View>
      ) : null}
      {next ? (
        <View
          accessible
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            marginHorizontal: 20,
            marginBottom: 20,
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderRadius: radius.tile,
            backgroundColor: c.brand[50],
          }}
        >
          <Icon name="calendar-clock" size={20} color={c.brand[700]} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T variant="label">Coming up: {next.name}</T>
            <T variant="small">
              {next.starts_on ? `From ${formatDate(next.starts_on)}` : 'Dates to be announced'} ·{' '}
              {next.papers.length} paper{next.papers.length === 1 ? '' : 's'}
            </T>
          </View>
        </View>
      ) : null}
    </Card>
  );
}

function FormsPanel({ data }: { data: DashboardStudent }) {
  const { c } = useTheme();
  const f = data.forms;
  const d = data.documents;
  return (
    <Card
      title="Forms and documents"
      icon="clipboard-list"
      tone="info"
      flush
      action={
        <CardLink
          label="View all"
          accessibilityLabel="View all forms"
          onPress={() => router.navigate('/forms')}
        />
      }
    >
      <View style={{ paddingHorizontal: 20, paddingVertical: 12 }}>
        <MiniStats
          valueFirst
          items={[
            {
              label: 'To do',
              value: f.summary.to_do,
              tone: f.summary.to_do ? 'warning' : 'neutral',
            },
            {
              label: 'Overdue',
              value: f.summary.overdue,
              tone: f.summary.overdue ? 'danger' : 'neutral',
            },
            {
              label: 'In review',
              value: f.summary.waiting_review,
              tone: f.summary.waiting_review ? 'info' : 'neutral',
            },
          ]}
        />
      </View>
      {f.pending.length ? (
        <PanelList>
          {f.pending.map((item) => (
            <PanelRow
              key={item.id}
              title={item.title}
              detail={item.due_at ? `Closes ${formatDateTime(item.due_at)}` : 'No closing date'}
              trailing={
                item.is_overdue ? (
                  <Badge tone="danger" label="Overdue" />
                ) : item.status === 'resubmission_requested' ? (
                  <Badge tone="warning" label="Correction needed" />
                ) : (
                  <Badge tone="info" label="To fill in" />
                )
              }
              external
              onPress={() => openPortal(`/forms/${item.id}`)}
            />
          ))}
        </PanelList>
      ) : (
        <PanelEmpty>No forms are waiting to be filled in.</PanelEmpty>
      )}
      <Divider />
      <Row
        style={{
          justifyContent: 'space-between',
          columnGap: 12,
          paddingHorizontal: 20,
          paddingVertical: 8,
        }}
      >
        <Row style={{ gap: 8 }}>
          <Icon name="folder-open" size={16} color={c['ink-muted']} />
          <T variant="muted">
            {d.total} document{d.total === 1 ? '' : 's'} on record
          </T>
          {d.pending ? <Badge tone="warning" label={`${d.pending} awaiting check`} /> : null}
          {d.rejected ? <Badge tone="danger" label={`${d.rejected} rejected`} /> : null}
        </Row>
        <CardLink label="Documents" external onPress={() => openPortal('/documents')} />
      </Row>
    </Card>
  );
}

/** "New" and the priority of a notice or message, in words: one beside it, two under it. */
function marks(unread: boolean, priority?: string) {
  const word = priorityBadge(priority);
  const fresh = unread ? <Badge tone="info" label="New" /> : null;
  if (!word) return { trailing: fresh };
  const both = (
    <>
      {fresh}
      <Badge {...word} />
    </>
  );
  return fresh ? { badges: both } : { trailing: both };
}

function NoticesPanel({ dashboard }: { dashboard: PortalDashboard }) {
  const items = dashboard.announcements.items;
  return (
    <Card
      title="College announcements"
      icon="megaphone"
      tone="accent"
      flush
      action={
        <CardLink
          label="View all"
          accessibilityLabel="View all notices"
          onPress={() => router.navigate('/notices')}
        />
      }
    >
      {items.length === 0 ? (
        <PanelEmpty>No announcements yet.</PanelEmpty>
      ) : (
        <PanelList>
          {items.map((n) => (
            <PanelRow
              key={n.id}
              title={n.title}
              detail={`${n.kind_label} · ${formatDate(n.published_at)}`}
              {...marks(!n.is_read, n.priority)}
              onPress={() => openNotice(n.id)}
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
    <Card
      title={STRINGS.home.events}
      icon="calendar-days"
      flush
      action={
        <CardLink
          label="View all"
          accessibilityLabel="View all events"
          onPress={() => router.navigate('/events')}
        />
      }
    >
      {items.length === 0 ? (
        <PanelEmpty>{STRINGS.home.noEvents}</PanelEmpty>
      ) : (
        <PanelList>
          {items.map((e) => (
            <PanelRow
              key={e.id}
              leading={<DateTile value={e.event_starts_at} tone="brand" />}
              title={e.title}
              detail={`${formatDateTime(e.event_starts_at)}${
                e.event_venue ? ` · ${e.event_venue}` : ''
              }`}
              onPress={() => openNotice(e.id, 'events')}
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}

function MessagesPanel({ dashboard }: { dashboard: PortalDashboard }) {
  const { items, unread } = dashboard.notifications;
  return (
    <Card
      title={
        unread ? `${STRINGS.home.recentMessages} (${unread} unread)` : STRINGS.home.recentMessages
      }
      icon="bell-ring"
      tone="info"
      flush
      action={
        <CardLink
          label="View all"
          accessibilityLabel="View all messages"
          onPress={() => router.navigate('/inbox')}
        />
      }
    >
      {items.length === 0 ? (
        <PanelEmpty>
          Messages from the college about attendance, fees, results and forms appear here.
        </PanelEmpty>
      ) : (
        <PanelList>
          {items.map((n) => (
            <PanelRow
              key={n.id}
              leading={
                <IconTile icon={messageKind(n).icon} tone={n.read_at ? 'neutral' : 'info'} />
              }
              title={n.title}
              detail={`${formatDateTime(n.created_at)}${n.student_name ? ` · ${n.student_name}` : ''}`}
              {...marks(!n.read_at, n.priority)}
              onPress={() => router.push({ pathname: '/inbox/[id]', params: { id: n.id } })}
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}

function AskTheOffice() {
  const { c, radius } = useTheme();
  return (
    <View
      style={[
        {
          gap: 16,
          padding: 20,
          borderWidth: 1,
          borderColor: alpha(c.line, 0.7),
          borderRadius: radius.card,
          boxShadow: shadows.card,
        },
        wash(c.brand[50], c.surface, c.accent.soft),
      ]}
    >
      <IconTile icon="file-text" size={48} />
      <View>
        <T variant="heading">Questions for the college</T>
        <T variant="muted" style={{ marginTop: 2 }}>
          Ask the college office about attendance, fees, examinations or anything else. You can
          follow the answer on the web portal.
        </T>
      </View>
      <Row style={{ gap: 8 }}>
        <Button
          label="My questions"
          variant="secondary"
          accessibilityHint="Opens the web portal"
          onPress={() => openPortal('/queries')}
        />
        <Button
          label="Ask a question"
          accessibilityHint="Opens the web portal"
          onPress={() => openPortal('/queries/new')}
        />
      </Row>
    </View>
  );
}
