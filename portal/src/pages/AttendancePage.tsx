import type { StudentAttendanceEntry } from '@educonnect/api-client';
import { STRINGS } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime, linkedStudentsQueryKey } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ContentSkeleton,
  cx,
  EmptyState,
  FilterBar,
  PanelEmpty,
  PanelList,
  PanelRow,
  SelectField,
  StatCard,
  StatGrid,
  Table,
  TextField,
  Td,
  Th,
  type Tone,
  Tr,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  BellRing,
  BookOpen,
  Calculator,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarX,
  Gauge,
  ListChecks,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { AttendanceCalendar } from '../components/AttendanceCalendar';
import { AttendanceBadge, AttendanceMeter, AttendanceRing } from '../components/AttendanceMeter';
import { LoadError, PortalHeader, AddChildLink } from '../components/PortalHeader';
import { StudentSwitcher } from '../components/StudentSwitcher';
import { api } from '../lib/api';
import { attendanceTone } from '../lib/portal';

const STATUS_LABEL: Record<StudentAttendanceEntry['status'], string> = {
  present: 'Present',
  absent: 'Absent',
  approved_leave: 'Approved leave',
};
const STATUS_TONE: Record<StudentAttendanceEntry['status'], Tone> = {
  present: 'success',
  absent: 'danger',
  approved_leave: 'info',
};
const EVENT_LABEL = {
  crossed_below: 'Fell below the required attendance',
  reminder: 'Still below the required attendance',
  recovered: 'Back above the required attendance',
} as const;

/** Lectures shown at first, and added by each "Show more". */
const STEP = 20;

/** /attendance: opens the only student directly, or asks which one. */
export function AttendancePage() {
  const { user } = useAuth();
  const students = useQuery({
    queryKey: linkedStudentsQueryKey,
    queryFn: ({ signal }) => api.portal.students(signal),
  });
  const header = (
    <PortalHeader
      crumbs={[{ label: 'Attendance' }]}
      title="Attendance"
      description="Lecture attendance marked by teachers, subject by subject."
    />
  );
  if (students.isPending) {
    return (
      <>
        {header}
        <ContentSkeleton label="Loading" />
      </>
    );
  }
  if (students.isError) {
    return (
      <>
        {header}
        <LoadError
          title="We couldn't load attendance"
          error={students.error}
          retry={() => void students.refetch()}
        />
      </>
    );
  }
  const first = students.data[0];
  if (first) return <Navigate to={`/attendance/${first.id}`} replace />;
  return (
    <>
      {header}
      <Card>
        <EmptyState
          icon={<CalendarCheck className="size-5" aria-hidden />}
          title="No student linked"
          description="The college office links students to accounts. Contact them if this is wrong."
          action={user?.role === 'PARENT' ? <AddChildLink /> : undefined}
        />
      </Card>
    </>
  );
}

/** One student's attendance: summary, subjects, alerts and the lecture history. */
export function StudentAttendancePage() {
  const { studentId = '' } = useParams();
  const navigate = useNavigate();
  const [semester, setSemester] = useState<string | undefined>();
  const [subject, setSubject] = useState('');
  const [status, setStatus] = useState('');
  const [month, setMonth] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [shown, setShown] = useState(STEP);
  const { user } = useAuth();
  const t = STRINGS.attendance;
  const badRange = Boolean(from && to && from > to);
  const range = badRange ? {} : { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const students = useQuery({
    queryKey: linkedStudentsQueryKey,
    queryFn: ({ signal }) => api.portal.students(signal),
  });
  const report = useQuery({
    queryKey: ['portal', 'attendance', studentId, semester ?? null, range.from, range.to],
    queryFn: ({ signal }) =>
      api.attendance.reports.student(
        studentId,
        { ...(semester ? { semester_id: semester } : {}), ...range },
        signal,
      ),
    enabled: Boolean(studentId),
    placeholderData: (previous) => previous,
  });
  const history = useMemo(
    () =>
      (report.data?.history ?? []).filter(
        (h) => (!subject || h.subject_code === subject) && (!status || h.status === status),
      ),
    [report.data, subject, status],
  );

  const crumbs = [
    { label: 'Attendance', to: '/attendance' },
    { label: report.data?.student.full_name ?? 'Student' },
  ];
  if (report.isPending) {
    return (
      <>
        <PortalHeader crumbs={crumbs} title="Attendance" />
        <ContentSkeleton label="Loading attendance" />
      </>
    );
  }
  if (report.isError) {
    const missing = (report.error as { status?: number }).status === 404;
    return (
      <>
        <PortalHeader crumbs={crumbs} title="Attendance" />
        {missing ? (
          <Card>
            <EmptyState
              icon={<CalendarCheck className="size-5" aria-hidden />}
              title="Student not found"
              description="This student is not linked to your account."
            />
          </Card>
        ) : (
          <LoadError
            title="We couldn't load attendance"
            error={report.error}
            retry={() => void report.refetch()}
          />
        )}
      </>
    );
  }
  const r = report.data;
  const threshold = r.policy.threshold;
  const overall = r.overall;
  const current = r.semesters.find((s) => s.id === r.semester_id);
  const short = r.subjects.filter((s) => s.is_short);
  // A student's own page is "My Attendance" (spec); a parent sees the child's name.
  const own = user?.role === 'STUDENT';
  const pickMonth = (value: string) => {
    setMonth(value);
    if (!value) return;
    const [y, m] = value.split('-').map(Number) as [number, number];
    const last = new Date(y, m, 0).getDate();
    setFrom(`${value}-01`);
    setTo(`${value}-${String(last).padStart(2, '0')}`);
  };

  return (
    <>
      <PortalHeader
        crumbs={crumbs}
        title={own ? t.title : t.titleFor(r.student.full_name)}
        description={
          current
            ? `${current.course_code} semester ${current.number} (${current.academic_year}), division ${current.division_code}. Required attendance: ${threshold}%.`
            : 'No enrollment found.'
        }
        actions={
          r.semesters.length > 1 ? (
            <SelectField
              label="Semester"
              value={r.semester_id ?? ''}
              onChange={(e) => setSemester(e.target.value)}
              options={r.semesters.map((s) => ({
                value: s.id,
                label: `Semester ${s.number} · ${s.academic_year}`,
              }))}
            />
          ) : undefined
        }
      />
      <StudentSwitcher
        students={students.data ?? []}
        selected={studentId}
        onSelect={(id) => {
          setSemester(undefined);
          void navigate(`/attendance/${id}`);
        }}
      />

      {short.length || overall?.is_short ? (
        <Alert
          tone="danger"
          title={own ? t.belowLimit : t.belowLimitFor(r.student.full_name)}
          className="mb-6"
        >
          <p>{t.currentAndRequired(overall?.percentage ?? null, threshold)}</p>
          {short.length ? (
            <p>{t.subjectsBelow(short.map((s) => `${s.code} (${s.percentage}%)`).join(', '))}</p>
          ) : null}
          <p className="mt-1">{t.guidance}</p>
        </Alert>
      ) : null}

      <div className="space-y-6 fresh:stagger">
        {r.days && r.days.working ? (
          <StatGrid>
            <StatCard
              label={t.workingDays}
              value={r.days.working}
              icon={CalendarDays}
              tone="brand"
            />
            <StatCard
              label={t.presentDays}
              value={r.days.present}
              icon={CalendarCheck}
              tone="success"
            />
            <StatCard label={t.absentDays} value={r.days.absent} icon={CalendarX} tone="danger" />
            <StatCard label={t.leaveDays} value={r.days.leave} icon={CalendarClock} tone="info" />
          </StatGrid>
        ) : null}

        <div className="grid gap-4 md:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]">
          <Card>
            <CardHeader title="Overall" icon={Gauge} tone="success" />
            <CardBody className="flex flex-col items-center gap-3 text-center">
              {overall && overall.counted > 0 ? (
                <>
                  <AttendanceRing
                    percentage={overall.percentage}
                    threshold={threshold}
                    short={overall.is_short}
                    label="Overall attendance"
                  />
                  <AttendanceBadge
                    percentage={overall.percentage}
                    threshold={threshold}
                    short={overall.is_short}
                  />
                  <p className="text-sm text-ink-muted">
                    {overall.attended} of {overall.counted} lectures attended
                  </p>
                  <dl className="grid w-full grid-cols-3 gap-2 text-xs">
                    <LectureCount label="Present" value={overall.present} tone="bg-success-soft" />
                    <LectureCount label="Absent" value={overall.absent} tone="bg-danger-soft" />
                    <LectureCount
                      label="Leave"
                      value={overall.approved_leave}
                      tone="bg-info-soft"
                    />
                  </dl>
                </>
              ) : (
                <p className="self-start text-sm text-ink-muted">No lectures marked yet.</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Subject-wise attendance" icon={BookOpen} />
            {r.subjects.length === 0 ? (
              <PanelEmpty>No subjects for this semester.</PanelEmpty>
            ) : (
              <ul className="divide-y divide-line/70 pb-2">
                {r.subjects.map((s) => {
                  const tone = attendanceTone(s.percentage, threshold, s.is_short);
                  return (
                    <li key={s.id} className="px-5 py-3.5">
                      <div className="mb-2 flex items-start justify-between gap-3 text-sm">
                        <div className="min-w-0">
                          <p>
                            <span className="font-medium text-ink">{s.code}</span>{' '}
                            <span className="text-ink-muted">{s.name}</span>
                          </p>
                          <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                            {s.counted === 0
                              ? 'No lectures counted yet'
                              : `${s.attended}/${s.counted} · ${t.missed(s.absent)}`}
                            {s.is_short ? (
                              <span className="font-medium text-danger">
                                {' '}
                                · Below the required {threshold}%
                              </span>
                            ) : null}
                          </p>
                        </div>
                        <span
                          className={cx(
                            'shrink-0 font-semibold tabular-nums',
                            tone === 'danger' ? 'text-danger' : 'text-ink',
                          )}
                        >
                          {s.percentage === null ? '–' : `${s.percentage}%`}
                        </span>
                      </div>
                      <AttendanceMeter
                        size="sm"
                        percentage={s.percentage}
                        threshold={threshold}
                        short={s.is_short}
                        label={`${s.name} attendance`}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <AttendanceCalendar
            // A new semester or month starts at its own latest month.
            key={`${r.semester_id}-${range.from ?? ''}-${range.to ?? ''}`}
            history={r.history}
          />
          <div className="space-y-4">
            {r.alert_events.length ? (
              <Card>
                <CardHeader
                  title="Attendance alerts"
                  description="Messages the college sent about this student's attendance."
                  icon={BellRing}
                  tone="warning"
                />
                <PanelList>
                  {r.alert_events.map((e) => (
                    <PanelRow
                      key={e.id}
                      icon={e.event_type === 'recovered' ? TrendingUp : TrendingDown}
                      tone={e.event_type === 'recovered' ? 'success' : 'danger'}
                      title={EVENT_LABEL[e.event_type]}
                      detail={`${e.subject_code ? e.subject_code : 'Overall'}${
                        e.condition.percentage != null ? ` · ${e.condition.percentage}%` : ''
                      } · ${formatDateTime(e.created_at)}`}
                    />
                  ))}
                </PanelList>
              </Card>
            ) : null}
            <Card>
              <CardHeader title={t.howTitle} icon={Calculator} tone="info" />
              <CardBody>
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-muted">
                  {t.how(r.policy.leave_policy, threshold, r.policy.min_sessions).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          </div>
        </div>

        <Card>
          <CardHeader
            title="Attendance history"
            description="Every lecture marked this semester."
            icon={ListChecks}
          />
          <FilterBar>
            <TextField
              label={t.month}
              type="month"
              value={month}
              onChange={(e) => pickMonth(e.target.value)}
              className="max-sm:col-span-full"
            />
            <TextField
              label={t.from}
              type="date"
              value={from}
              onChange={(e) => {
                setMonth('');
                setFrom(e.target.value);
              }}
              error={badRange ? t.badRange : undefined}
            />
            <TextField
              label={t.to}
              type="date"
              value={to}
              onChange={(e) => {
                setMonth('');
                setTo(e.target.value);
              }}
            />
            <SelectField
              label="Subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="sm:max-w-60"
              options={[
                { value: '', label: 'All subjects' },
                ...r.subjects.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` })),
              ]}
            />
            <SelectField
              label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[
                { value: '', label: 'Any status' },
                { value: 'absent', label: 'Absent' },
                { value: 'present', label: 'Present' },
                { value: 'approved_leave', label: 'Approved leave' },
              ]}
            />
            {from || to ? (
              <Button
                variant="ghost"
                className="max-sm:col-span-full"
                onClick={() => {
                  setMonth('');
                  setFrom('');
                  setTo('');
                }}
              >
                {t.clearDates}
              </Button>
            ) : null}
          </FilterBar>
          {history.length === 0 ? (
            <PanelEmpty>{t.noMatch}</PanelEmpty>
          ) : (
            <>
              <Table caption="Attendance history">
                <thead>
                  <Tr>
                    <Th>Date</Th>
                    <Th>Period</Th>
                    <Th>Subject</Th>
                    <Th>Status</Th>
                  </Tr>
                </thead>
                <tbody>
                  {history.slice(0, shown).map((h) => (
                    <Tr key={h.session_id}>
                      <Td>{formatDate(h.session_date)}</Td>
                      <Td>{h.period_no}</Td>
                      <Td>
                        <span className="font-medium">{h.subject_code}</span>{' '}
                        <span className="text-ink-muted">{h.subject_name}</span>
                      </Td>
                      <Td>
                        <span className="inline-flex flex-wrap items-center gap-2">
                          {h.session_status === 'cancelled' ? (
                            <Badge>Lecture cancelled</Badge>
                          ) : (
                            <Badge tone={STATUS_TONE[h.status]} dot>
                              {STATUS_LABEL[h.status]}
                            </Badge>
                          )}
                          {h.corrections ? (
                            <span className="text-xs text-ink-muted">corrected</span>
                          ) : null}
                        </span>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              {history.length > shown ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 px-5 py-3">
                  <p className="text-sm text-ink-muted">
                    Showing {shown} of {history.length} lectures
                  </p>
                  <Button variant="secondary" size="sm" onClick={() => setShown((n) => n + STEP)}>
                    Show more
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </Card>
      </div>
    </>
  );
}

function LectureCount({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className={cx('flex flex-col rounded-control px-1 py-2', tone)}>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-base font-semibold text-ink tabular-nums">{value}</dd>
    </div>
  );
}
