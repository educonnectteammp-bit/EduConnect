import type { TeacherDashboard, TeacherDashboardClass } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { divisionLabel, formatDate, formatDateTime } from '@educonnect/screens';
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
  buttonStyles,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  CalendarCheck,
  ClipboardCheck,
  Landmark,
  Megaphone,
  RefreshCw,
  TriangleAlert,
  Users,
} from 'lucide-react';
import { Link } from 'react-router';
import { formatNumber, problemText } from '../../lib/admin';
import { attendanceKeys, formatPercent, policySentence } from '../../lib/attendance';

/** The signed-in teacher's own classes; every figure comes from GET /teacher/dashboard. */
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
        title={`Welcome, ${firstName}`}
        description={
          dashboard.data
            ? `Today is ${formatDate(dashboard.data.today)} · ${user?.institution?.name ?? ''}`
            : user?.institution?.name
        }
        actions={
          <div className="flex gap-2">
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
        <div
          role="status"
          aria-label="Loading dashboard"
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-card" />
          ))}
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
  const c = d.counts;
  const pending = c.classes_today - c.classes_marked;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label="Assigned subjects"
          value={formatNumber(c.subjects)}
          icon={BookOpen}
          tone="info"
          to="/classes"
        />
        <StatCard
          label="Assigned divisions"
          value={formatNumber(c.divisions)}
          icon={Landmark}
          tone="info"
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
      </div>

      <div className="mt-8 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Today's classes"
            description="Your subject classes and whether attendance has been recorded today."
          />
          {d.todays_classes.length === 0 ? (
            <EmptyState
              title="No subject classes assigned"
              description="Ask the college office to set up your teaching assignments."
            />
          ) : (
            <ul className="divide-y divide-line">
              {d.todays_classes.map((cls) => (
                <ClassRow key={cls.id} cls={cls} today={d.today} />
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Announcements" description="Published for teachers and staff." />
          {d.announcements.length === 0 ? (
            <EmptyState
              icon={<Megaphone className="size-5" aria-hidden />}
              title="No announcements"
            />
          ) : (
            <ul className="divide-y divide-line">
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
                  <p className="mt-0.5 line-clamp-3 text-sm text-ink-muted">{a.body}</p>
                  <p className="mt-1 text-xs text-ink-faint">{formatDateTime(a.published_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader
            title="Students with attendance shortages"
            description={policySentence(d.policy)}
            actions={
              <Link
                to="/attendance/shortages"
                className="text-sm font-medium text-brand-700 hover:underline"
              >
                View all
              </Link>
            }
          />
          {d.shortages.length === 0 ? (
            <EmptyState title="No shortages in your classes" />
          ) : (
            <ul className="divide-y divide-line">
              {d.shortages.map((s) => (
                <li
                  key={`${s.student_id}:${s.subject_id ?? 'overall'}`}
                  className="flex items-center justify-between gap-3 px-5 py-3"
                >
                  <div className="min-w-0">
                    <Link
                      to={`/students/${s.student_id}`}
                      className="truncate text-sm font-medium text-brand-700 hover:underline"
                    >
                      {s.full_name}
                    </Link>
                    <p className="text-xs text-ink-muted">
                      {s.division_code} · {s.subject_code ?? 'Overall'} · {s.attended}/{s.counted}{' '}
                      lectures
                    </p>
                  </div>
                  <Badge tone="danger">{formatPercent(s.percentage)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Recent academic updates"
            description="Attendance taken, corrected or cancelled in your classes."
            actions={
              <Link
                to="/attendance/records"
                className="text-sm font-medium text-brand-700 hover:underline"
              >
                All records
              </Link>
            }
          />
          {d.recent_updates.length === 0 ? (
            <EmptyState title="No attendance recorded yet" />
          ) : (
            <ul className="divide-y divide-line">
              {d.recent_updates.map((u) => (
                <li key={u.id} className="flex items-start justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <Link
                      to={`/attendance/records/${u.id}`}
                      className="text-sm font-medium text-brand-700 hover:underline"
                    >
                      {u.subject_code} · {u.division_code} · {formatDate(u.session_date)} L
                      {u.period_no}
                    </Link>
                    <p className="text-xs text-ink-muted">
                      {u.kind === 'cancelled'
                        ? 'Lecture cancelled'
                        : u.kind === 'corrected'
                          ? 'Attendance corrected'
                          : 'Attendance taken'}{' '}
                      by {u.by_name ?? 'unknown'} · {formatDateTime(u.at)}
                    </p>
                  </div>
                  <Badge
                    tone={
                      u.kind === 'cancelled'
                        ? 'warning'
                        : u.kind === 'corrected'
                          ? 'info'
                          : 'success'
                    }
                  >
                    {u.kind === 'cancelled'
                      ? 'Cancelled'
                      : u.kind === 'corrected'
                        ? 'Corrected'
                        : 'Taken'}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Your assignments"
          description="Divisions and subjects assigned to you."
          actions={
            <Link to="/classes" className="text-sm font-medium text-brand-700 hover:underline">
              My classes
            </Link>
          }
        />
        {d.assignments.length === 0 ? (
          <EmptyState title="No assignments yet" />
        ) : (
          <ul className="divide-y divide-line">
            {d.assignments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <span className="font-medium text-ink">{divisionLabel(a.division_name)}</span>
                <span className="text-ink-muted">
                  {a.course_code} Sem {a.semester_number} · {a.academic_year} · {a.student_count}{' '}
                  students
                </span>
                {a.assignment_type === 'class_teacher' ? (
                  <Badge tone="info">Class teacher</Badge>
                ) : (
                  <Badge>
                    {a.subject_code} · {a.subject_name}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function ClassRow({ cls, today }: { cls: TeacherDashboardClass; today: string }) {
  const held = cls.sessions.filter((s) => s.status !== 'cancelled');
  const link = `/attendance?division=${cls.division_id}&subject=${cls.subject_id}&date=${today}`;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">
          {cls.subject_code} · {cls.subject_name}
        </p>
        <p className="text-xs text-ink-muted">
          {divisionLabel(cls.division_name)} · {cls.course_code} Sem {cls.semester_number} ·{' '}
          {cls.student_count} students
          {held.length
            ? ` · ${held
                .map((s) => `L${s.period_no}: ${s.present}/${s.marked} present`)
                .join(', ')}`
            : ''}
        </p>
      </div>
      {cls.status === 'marked' ? (
        <Badge tone="success">Recorded</Badge>
      ) : cls.status === 'cancelled' ? (
        <Badge tone="warning">Cancelled</Badge>
      ) : (
        <Badge>Not recorded</Badge>
      )}
      <Link
        to={link}
        className={buttonStyles({
          variant: cls.status === 'not_marked' ? 'primary' : 'secondary',
          size: 'sm',
        })}
      >
        {cls.status === 'not_marked' ? 'Take attendance' : 'Open'}
      </Link>
    </li>
  );
}
