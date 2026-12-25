import type {
  AttendanceSessionSummary,
  TeacherDashboard,
  TeacherDashboardClass,
  TeacherDashboardUpdate,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { divisionLabel, formatDate, formatDateTime } from '@educonnect/screens';
import {
  Avatar,
  Badge,
  BarList,
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  CardLink,
  ErrorState,
  IconTile,
  PageHeader,
  PanelEmpty,
  PanelList,
  PanelRow,
  Skeleton,
  StatCard,
  StatGrid,
  type Tone,
  buttonStyles,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BookOpen,
  CalendarCheck,
  CalendarX,
  ChartColumn,
  ClipboardCheck,
  ClipboardPenLine,
  GraduationCap,
  ListTodo,
  Megaphone,
  MessagesSquare,
  RefreshCw,
  School,
  SquarePen,
  TriangleAlert,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { PanelCard } from '../../components/Panel';
import { formatNumber, problemText } from '../../lib/admin';
import { attendanceKeys, formatPercent } from '../../lib/attendance';
import { examKeys } from '../../lib/exams';

/**
 * The signed-in teacher's own classes. The figures come from GET /teacher/dashboard; the
 * recent lectures, unfinished mark sheets and queries come from the lists the teacher can
 * already open, each with its own request, so one that fails does not hide the others.
 */
export function TeacherDashboardPage() {
  const { api, user } = useAuth();
  const dashboard = useQuery({
    queryKey: attendanceKeys.teacherDashboard,
    queryFn: ({ signal }) => api.teacher.dashboard(signal),
    refetchInterval: 120_000,
  });
  const firstName = user?.full_name.split(/\s+/)[0] ?? '';

  const header = (
    <>
      <Breadcrumbs items={[{ label: 'Dashboard' }]} />
      <PageHeader
        variant="hero"
        leading={
          <Avatar
            name={user?.full_name ?? ''}
            size="lg"
            className="max-sm:size-12 max-sm:text-base"
          />
        }
        title={`Welcome, ${firstName}`}
        description={
          dashboard.data
            ? `Today is ${formatDate(dashboard.data.today)} · ${user?.institution?.name ?? ''}`
            : user?.institution?.name
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              loading={dashboard.isFetching && !dashboard.isPending}
              disabled={dashboard.isPending}
              leadingIcon={<RefreshCw className="size-4" aria-hidden />}
              onClick={() => void dashboard.refetch()}
            >
              Refresh
            </Button>
            <Link to="/attendance" className={buttonStyles()}>
              <ClipboardCheck className="size-4" aria-hidden />
              Take attendance
            </Link>
          </div>
        }
      />
    </>
  );

  if (dashboard.isPending) {
    return (
      <>
        {header}
        <div role="status" aria-label="Loading dashboard">
          <StatGrid columns={5} className="mb-6">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-32 rounded-card" />
            ))}
          </StatGrid>
          <div className="grid gap-4 lg:grid-cols-3">
            <Skeleton className="h-72 rounded-card lg:col-span-2" />
            <Skeleton className="h-72 rounded-card" />
          </div>
        </div>
      </>
    );
  }
  if (dashboard.isError) {
    return (
      <>
        {header}
        <ErrorState
          title="The dashboard could not be loaded"
          message={problemText(dashboard.error)}
          onRetry={() => void dashboard.refetch()}
        />
      </>
    );
  }
  return (
    <>
      {header}
      <DashboardBody d={dashboard.data} />
    </>
  );
}

function DashboardBody({ d }: { d: TeacherDashboard }) {
  const { can } = useAuth();
  const c = d.counts;
  const pending = c.classes_today - c.classes_marked;
  return (
    <div className="space-y-4 sm:space-y-6 fresh:stagger">
      <StatGrid columns={5}>
        <StatCard
          label="Assigned divisions"
          value={formatNumber(c.divisions)}
          icon={School}
          tone="brand"
          to="/classes"
        />
        <StatCard
          label="Assigned subjects"
          value={formatNumber(c.subjects)}
          icon={BookOpen}
          tone="accent"
          to="/classes"
        />
        <StatCard
          label="Students"
          value={formatNumber(c.students)}
          hint="Enrolled in your divisions"
          icon={Users}
          tone="info"
          to="/students"
        />
        <StatCard
          label="Attendance today"
          value={`${c.classes_marked} of ${c.classes_today}`}
          hint={
            c.classes_today === 0
              ? 'No subjects assigned'
              : pending === 0
                ? 'Every class recorded'
                : `${pending} class${pending === 1 ? '' : 'es'} not recorded yet`
          }
          icon={CalendarCheck}
          tone={c.classes_today > 0 && pending > 0 ? 'warning' : 'success'}
          to="/attendance"
        />
        <StatCard
          label={`Below ${d.policy.threshold}%`}
          value={formatNumber(c.short_students)}
          hint={
            c.shortages === c.short_students
              ? 'Students short in your classes'
              : `${c.shortages} shortages, overall or by subject`
          }
          icon={TriangleAlert}
          tone={c.short_students > 0 ? 'danger' : 'success'}
          to="/attendance/shortages"
        />
      </StatGrid>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            icon={GraduationCap}
            tone="brand"
            title="Today's classes"
            description="Your subject classes and whether attendance has been recorded today."
          />
          {d.todays_classes.length === 0 ? (
            <PanelEmpty>
              No subject classes assigned. Ask the college office to set up your teaching
              assignments.
            </PanelEmpty>
          ) : (
            <PanelList>
              {d.todays_classes.map((cls) => (
                <ClassRow key={cls.id} cls={cls} today={d.today} />
              ))}
            </PanelList>
          )}
        </Card>
        <PendingTasks unrecorded={d.todays_classes.filter((x) => x.status === 'not_marked')} />
      </div>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-2">
        {can('attendance.read') ? <RecentLectures /> : null}
        <Card>
          <CardHeader
            icon={TriangleAlert}
            tone="danger"
            title="Attendance shortages"
            description={`Students under the required ${d.policy.threshold}%, lowest first.`}
            actions={<CardLink to="/attendance/shortages" label="View all" about="shortages" />}
          />
          {d.shortages.length === 0 ? (
            <PanelEmpty>No shortages in your classes.</PanelEmpty>
          ) : (
            <PanelList>
              {d.shortages.map((s) => (
                <PanelRow
                  key={`${s.student_id}:${s.subject_id ?? 'overall'}`}
                  leading={<Avatar name={s.full_name ?? 'Unknown'} />}
                  title={s.full_name ?? 'Unknown'}
                  to={`/students/${s.student_id}`}
                  detail={`${s.division_code} · ${s.subject_code ?? 'Overall'} · ${s.attended}/${s.counted} lectures`}
                  trailing={<Badge tone="danger">{formatPercent(s.percentage)}</Badge>}
                />
              ))}
            </PanelList>
          )}
        </Card>
      </div>

      <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            icon={Activity}
            tone="success"
            title="Recent activity"
            description="Attendance taken, corrected or cancelled in your classes."
            actions={<CardLink to="/attendance/records" label="All records" />}
          />
          {d.recent_updates.length === 0 ? (
            <PanelEmpty>No attendance recorded yet.</PanelEmpty>
          ) : (
            <PanelList>
              {d.recent_updates.map((u) => {
                const kind = UPDATE[u.kind];
                return (
                  <PanelRow
                    key={u.id}
                    icon={kind.icon}
                    tone={kind.tone}
                    title={`${u.subject_code} · ${u.division_code} · ${formatDate(u.session_date)} L${u.period_no}`}
                    to={`/attendance/records/${u.id}`}
                    detail={`${kind.text} by ${u.by_name ?? 'unknown'} · ${formatDateTime(u.at)}`}
                    trailing={
                      <Badge tone={kind.tone} dot>
                        {kind.label}
                      </Badge>
                    }
                  />
                );
              })}
            </PanelList>
          )}
        </Card>
        <div className="space-y-4 sm:space-y-6">
          <Card>
            <CardHeader
              icon={Megaphone}
              tone="info"
              title="Announcements"
              description="Published for teachers and staff."
              actions={
                can('announcements.read') ? (
                  <CardLink to="/notices" label="View all" about="notices and events" />
                ) : undefined
              }
            />
            {d.announcements.length === 0 ? (
              <PanelEmpty>No announcements.</PanelEmpty>
            ) : (
              <ul className="divide-y divide-line/70 pb-2">
                {d.announcements.map((a) => (
                  <li key={a.id} className="px-5 py-3">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                      {a.title}
                      {a.priority !== 'normal' ? (
                        <Badge tone={a.priority === 'urgent' ? 'danger' : 'warning'}>
                          {a.priority === 'urgent' ? 'Urgent' : 'Important'}
                        </Badge>
                      ) : null}
                    </p>
                    <p className="mt-0.5 line-clamp-3 text-sm break-words text-ink-muted">
                      {a.body}
                    </p>
                    <p className="mt-1 text-xs text-ink-muted">{formatDateTime(a.published_at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader
              icon={School}
              tone="accent"
              title="Your assignments"
              description="Divisions and subjects assigned to you."
              actions={<CardLink to="/classes" label="My classes" />}
            />
            {d.assignments.length === 0 ? (
              <PanelEmpty>No assignments yet.</PanelEmpty>
            ) : (
              <PanelList>
                {d.assignments.map((a) => (
                  <PanelRow
                    key={a.id}
                    icon={a.assignment_type === 'class_teacher' ? School : BookOpen}
                    tone={a.assignment_type === 'class_teacher' ? 'info' : 'brand'}
                    title={
                      a.assignment_type === 'class_teacher'
                        ? 'Class teacher'
                        : `${a.subject_code} · ${a.subject_name}`
                    }
                    detail={`${divisionLabel(a.division_name)} · ${a.course_code} Sem ${a.semester_number} · ${a.academic_year}`}
                    trailing={
                      <span className="text-ink-muted tabular-nums">
                        {a.student_count} student{a.student_count === 1 ? '' : 's'}
                      </span>
                    }
                  />
                ))}
              </PanelList>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

const UPDATE: Record<
  TeacherDashboardUpdate['kind'],
  { label: string; text: string; tone: Tone; icon: LucideIcon }
> = {
  marked: { label: 'Taken', text: 'Attendance taken', tone: 'success', icon: ClipboardCheck },
  corrected: { label: 'Corrected', text: 'Attendance corrected', tone: 'info', icon: SquarePen },
  cancelled: { label: 'Cancelled', text: 'Lecture cancelled', tone: 'warning', icon: CalendarX },
};

function ClassRow({ cls, today }: { cls: TeacherDashboardClass; today: string }) {
  const held = cls.sessions.filter((s) => s.status !== 'cancelled');
  const link = `/attendance?division=${cls.division_id}&subject=${cls.subject_id}&date=${today}`;
  const open = cls.status === 'not_marked';
  return (
    <li className="flex items-start gap-3 px-5 py-3.5 sm:items-center">
      <IconTile icon={BookOpen} tone={open ? 'accent' : 'success'} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="min-w-0 flex-1 basis-52">
          <p className="text-sm font-semibold break-words text-ink">
            {cls.subject_code} · {cls.subject_name}
          </p>
          <p className="mt-0.5 text-xs text-ink-muted">
            {divisionLabel(cls.division_name)} · {cls.course_code} Sem {cls.semester_number} ·{' '}
            {cls.student_count} student{cls.student_count === 1 ? '' : 's'}
            {held.length
              ? ` · ${held
                  .map((s) => `L${s.period_no}: ${s.present}/${s.marked} present`)
                  .join(', ')}`
              : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {cls.status === 'marked' ? (
            <Badge tone="success" dot>
              Recorded
            </Badge>
          ) : cls.status === 'cancelled' ? (
            <Badge tone="warning" dot>
              Cancelled
            </Badge>
          ) : (
            <Badge dot>Not recorded</Badge>
          )}
          <Link
            to={link}
            className={buttonStyles({ variant: open ? 'primary' : 'secondary', size: 'sm' })}
          >
            {open ? 'Take attendance' : 'Open'}
          </Link>
        </div>
      </div>
    </li>
  );
}

const MAX_SHEETS = 3;

/** What still waits for this teacher: today's attendance, mark sheets and queries. */
function PendingTasks({ unrecorded }: { unrecorded: TeacherDashboardClass[] }) {
  const { api, can } = useAuth();
  const marks = can('marks.read');
  const answers = can('feedback.respond');
  const sheetQuery = { status: 'draft' as const };
  const sheets = useQuery({
    queryKey: examKeys.sheets(sheetQuery),
    queryFn: ({ signal }) => api.exams.sheets.list(sheetQuery, signal),
    enabled: marks,
  });
  const queryFilter = { status: 'active' as const, page: 1, page_size: 1 };
  const queries = useQuery({
    queryKey: ['staff-queries', 'list', queryFilter],
    queryFn: ({ signal }) => api.staffQueries.list(queryFilter, signal),
    enabled: answers,
  });
  const open = marks ? (sheets.data ?? []) : [];
  const waiting = answers ? (queries.data?.total ?? 0) : 0;
  const loading = (marks && sheets.isPending) || (answers && queries.isPending);
  const failed = [
    ...(marks && sheets.isError ? [{ what: 'Mark sheets', retry: sheets.refetch }] : []),
    ...(answers && queries.isError ? [{ what: 'Queries', retry: queries.refetch }] : []),
  ];
  const rows: ReactNode[] = [];
  if (unrecorded.length) {
    rows.push(
      <PanelRow
        key="attendance"
        icon={ClipboardCheck}
        tone="warning"
        title="Record today's attendance"
        to="/attendance"
        detail={unrecorded.map((c) => `${c.subject_code} ${c.division_code}`).join(', ')}
      />,
    );
  }
  for (const s of open.slice(0, MAX_SHEETS)) {
    rows.push(
      <PanelRow
        key={`${s.examination_subject_id}:${s.division_id}`}
        icon={ClipboardPenLine}
        tone="brand"
        title={`Enter marks: ${s.subject_code}, ${divisionLabel(s.division_name)}`}
        to={`/marks/${s.examination_subject_id}/${s.division_id}`}
        detail={`${s.examination_name} · ${s.entered} of ${s.students} entered`}
      />,
    );
  }
  if (open.length > MAX_SHEETS) {
    const more = open.length - MAX_SHEETS;
    rows.push(
      <PanelRow
        key="more-sheets"
        icon={ClipboardPenLine}
        tone="neutral"
        title={`${more} more mark sheet${more === 1 ? '' : 's'}`}
        to="/marks?status=draft"
      />,
    );
  }
  if (waiting) {
    rows.push(
      <PanelRow
        key="queries"
        icon={MessagesSquare}
        tone="info"
        title={`Answer ${waiting} quer${waiting === 1 ? 'y' : 'ies'}`}
        to="/queries"
        detail="Assigned to you by the college office"
      />,
    );
  }
  return (
    <Card>
      <CardHeader
        icon={ListTodo}
        tone="warning"
        title="Pending tasks"
        description="What still waits for you."
      />
      {rows.length ? <PanelList>{rows}</PanelList> : null}
      {loading ? (
        <div role="status" aria-label="Loading tasks" className="space-y-3 px-5 pt-2 pb-5">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : failed.length ? (
        failed.map((f) => (
          <div
            key={f.what}
            className="flex flex-wrap items-center justify-between gap-2 px-5 pt-1 pb-4 text-sm"
          >
            <p className="text-danger">{f.what} could not be checked.</p>
            <Button variant="secondary" size="sm" onClick={() => void f.retry()}>
              Try again
            </Button>
          </div>
        ))
      ) : rows.length === 0 ? (
        <PanelEmpty>Nothing is waiting for you.</PanelEmpty>
      ) : null}
    </Card>
  );
}

const LECTURES = 6;

/** Present students in the latest lectures: the server's counts, no percentages of our own. */
function RecentLectures() {
  const { api } = useAuth();
  const filter = { status: 'submitted' as const, page: 1, page_size: LECTURES };
  const lectures = useQuery({
    queryKey: attendanceKeys.sessions(filter),
    queryFn: ({ signal }) => api.attendance.sessions(filter, signal),
  });
  return (
    <PanelCard
      title="Attendance overview"
      description="Students present in your latest lectures."
      icon={ChartColumn}
      tone="brand"
      link={{ to: '/attendance/reports', label: 'Reports', about: 'on attendance' }}
      query={lectures}
      isEmpty={(page) => page.items.length === 0}
      empty="No lectures recorded yet."
    >
      {(page) => (
        <div className="px-5 pb-6">
          <BarList
            name="Students present in your latest lectures"
            data={page.items.map(lectureBar)}
            max={100}
            labelHeader="Lecture"
            valueHeader="Present"
            note="Newest first"
            empty={{ title: 'No lectures yet', description: '' }}
          />
        </div>
      )}
    </PanelCard>
  );
}

function lectureBar(s: AttendanceSessionSummary) {
  const marked = s.present + s.absent + s.approved_leave;
  return {
    key: s.id,
    label: `${formatDate(s.session_date)} · L${s.period_no} · ${s.subject_code} · ${s.division_code}`,
    // Only the length of the bar; the text gives the counts.
    value: marked ? (s.present / marked) * 100 : 0,
    display: `${s.present} of ${marked}`,
    detail: `${s.absent} absent, ${s.approved_leave} on leave`,
  };
}
