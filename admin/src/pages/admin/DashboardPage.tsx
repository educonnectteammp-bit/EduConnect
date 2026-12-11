import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime } from '@educonnect/screens';
import {
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  BellOff,
  Building2,
  CalendarClock,
  ClipboardList,
  FileWarning,
  GraduationCap,
  IndianRupee,
  RefreshCw,
  UserCheck,
  UserRound,
  Users,
  UsersRound,
} from 'lucide-react';
import { Link } from 'react-router';
import { AttendanceTrend } from '../../components/AttendanceTrend';
import { formatMoney, formatNumber, problemText } from '../../lib/admin';

const dashboardKey = ['admin', 'dashboard'] as const;

/** Live institution statistics; every number comes from GET /admin/dashboard. */
export function DashboardPage() {
  const { api, user, can } = useAuth();
  const canFees = can('fees.manage');
  const stats = useQuery({
    queryKey: dashboardKey,
    queryFn: ({ signal }) => api.admin.dashboard(signal),
    refetchInterval: 120_000,
  });

  const header = (
    <>
      <Breadcrumbs items={[{ label: 'Dashboard' }]} />
      <PageHeader
        title="Dashboard"
        description={
          stats.data
            ? `Today is ${formatDate(stats.data.today)} · updated ${formatDateTime(stats.data.generated_at)}`
            : user?.institution?.name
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
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-card" />
          ))}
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

  const d = stats.data;
  const today = d.attendance_today;
  const low = d.low_attendance;

  return (
    <>
      {header}

      <h2 className="sr-only">People</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
          label="Teachers"
          value={formatNumber(d.people.teachers)}
          hint="Active teaching staff"
          icon={GraduationCap}
          tone="info"
          to="/teachers"
        />
        <StatCard
          label="Parents"
          value={formatNumber(d.people.parents)}
          hint={`${formatNumber(d.people.parents_with_login)} can sign in`}
          icon={UsersRound}
          tone="info"
          to="/parents"
        />
        <StatCard
          label="Departments"
          value={formatNumber(d.people.departments)}
          icon={Building2}
          to="/academics/departments"
        />
      </div>

      <h2 className="mt-8 mb-3 text-sm font-semibold text-ink">Today and upcoming</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
            today.percentage !== null && today.percentage < d.settings.attendance_threshold
              ? 'warning'
              : 'success'
          }
        />
        <StatCard
          label={`Below ${d.settings.attendance_threshold}% attendance`}
          value={formatNumber(low.students)}
          hint={`of ${formatNumber(low.students_with_attendance)} students with attendance this semester`}
          icon={UserRound}
          tone={low.students > 0 ? 'warning' : 'success'}
          to="/attendance/shortages"
        />
        <StatCard
          label="Pending fees"
          value={formatMoney(d.fees.pending_amount)}
          hint={`${formatNumber(d.fees.pending_count)} unpaid · ${formatNumber(d.fees.overdue_count)} overdue`}
          icon={IndianRupee}
          tone={d.fees.overdue_count > 0 ? 'danger' : 'neutral'}
          to={canFees ? '/fees?status=pending' : undefined}
        />
        <StatCard
          label="Fee deadlines"
          value={formatNumber(d.fees.upcoming_count)}
          hint={`unpaid student fees due in the next ${d.settings.fee_reminder_days} days`}
          icon={CalendarClock}
          tone={d.fees.upcoming_count > 0 ? 'warning' : 'neutral'}
          to={canFees ? '/fees?status=pending' : undefined}
        />
        <StatCard
          label="Upcoming examinations"
          value={formatNumber(d.examinations.upcoming_count)}
          hint={`in the next ${d.settings.exam_lookahead_days} days`}
          icon={ClipboardList}
        />
        <StatCard
          label="Incomplete forms"
          value={formatNumber(d.forms.incomplete)}
          hint={`${formatNumber(d.forms.overdue)} past the due date`}
          icon={FileWarning}
          tone={d.forms.overdue > 0 ? 'warning' : 'neutral'}
        />
        <StatCard
          label="Notifications"
          value={formatNumber(d.notifications.total)}
          hint={`${formatNumber(d.notifications.pending)} waiting to send`}
          icon={Bell}
        />
        <StatCard
          label="Failed notifications"
          value={formatNumber(d.notifications.failed)}
          hint={`${formatNumber(d.notifications.failed_attempts)} failed delivery attempts`}
          icon={BellOff}
          tone={d.notifications.failed > 0 ? 'danger' : 'success'}
        />
      </div>

      <div className="mt-8 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Attendance, last two weeks"
            description="Share of marked students who were present, per day."
          />
          <AttendanceTrend
            points={d.attendance_trend}
            threshold={d.settings.attendance_threshold}
          />
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader
              title="Fee deadlines"
              description={`Next ${d.settings.fee_reminder_days} days`}
            />
            {d.fees.upcoming.length === 0 ? (
              <EmptyState title="No fees due soon" />
            ) : (
              <ul className="divide-y divide-line">
                {d.fees.upcoming.map((fee) => (
                  <li
                    key={`${fee.fee_structure_id ?? 'individual'}-${fee.name}-${fee.due_date}`}
                    className="flex items-start justify-between gap-3 px-5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{fee.name}</p>
                      <p className="text-xs text-ink-muted">
                        Due {formatDate(fee.due_date)} · {fee.students} student
                        {fee.students === 1 ? '' : 's'}
                      </p>
                    </div>
                    <p className="shrink-0 text-sm font-medium text-ink tabular-nums">
                      {formatMoney(fee.outstanding)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader
              title="Examinations"
              description={`Next ${d.settings.exam_lookahead_days} days`}
            />
            {d.examinations.upcoming.length === 0 ? (
              <EmptyState title="No examinations scheduled" />
            ) : (
              <ul className="divide-y divide-line">
                {d.examinations.upcoming.map((exam) => (
                  <li key={exam.id} className="px-5 py-3">
                    <Link
                      to={`/exams/${exam.id}`}
                      className="text-sm font-medium text-brand-700 hover:underline"
                    >
                      {exam.name}
                    </Link>
                    {exam.status === 'draft' ? (
                      <span className="ml-2 text-xs text-ink-muted">(draft)</span>
                    ) : null}
                    <p className="text-xs text-ink-muted">
                      {exam.exam_type_name} · {exam.course_code} Sem {exam.semester_number} ·{' '}
                      {formatDate(exam.starts_on)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
