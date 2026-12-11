import type { StudentAttendanceEntry } from '@educonnect/api-client';
import { errorMessage, formatDate, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  PageHeader,
  SelectField,
  Spinner,
  Table,
  Td,
  Th,
  Tr,
  cx,
  type Tone,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { AttendanceBadge, AttendanceMeter } from '../components/AttendanceMeter';
import { attendanceTone } from '../lib/portal';
import { StudentSwitcher } from '../components/StudentSwitcher';
import { api } from '../lib/api';

const studentsKey = ['portal', 'students'] as const;

function Loading({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-8">
      <Spinner label={label} />
    </div>
  );
}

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

/** /attendance: opens the only student directly, or asks which one. */
export function AttendancePage() {
  const students = useQuery({
    queryKey: studentsKey,
    queryFn: ({ signal }) => api.portal.students(signal),
  });
  const header = (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Attendance' }]} />
      <PageHeader
        title="Attendance"
        description="Lecture attendance marked by teachers, subject by subject."
      />
    </>
  );
  if (students.isPending) {
    return (
      <>
        {header}
        <Loading label="Loading" />
      </>
    );
  }
  if (students.isError) {
    return (
      <>
        {header}
        <Alert tone="danger" title="We couldn't load attendance">
          {errorMessage(students.error)}
        </Alert>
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
  const students = useQuery({
    queryKey: studentsKey,
    queryFn: ({ signal }) => api.portal.students(signal),
  });
  const report = useQuery({
    queryKey: ['portal', 'attendance', studentId, semester ?? null],
    queryFn: ({ signal }) =>
      api.attendance.reports.student(studentId, semester ? { semester_id: semester } : {}, signal),
    enabled: Boolean(studentId),
  });
  const history = useMemo(
    () =>
      (report.data?.history ?? []).filter(
        (h) => (!subject || h.subject_code === subject) && (!status || h.status === status),
      ),
    [report.data, subject, status],
  );

  const crumbs = (
    <Breadcrumbs
      items={[
        { label: 'Home', to: '/' },
        { label: 'Attendance', to: '/attendance' },
        { label: report.data?.student.full_name ?? 'Student' },
      ]}
    />
  );
  if (report.isPending) {
    return (
      <>
        {crumbs}
        <Loading label="Loading attendance" />
      </>
    );
  }
  if (report.isError) {
    const missing = (report.error as { status?: number }).status === 404;
    return (
      <>
        {crumbs}
        {missing ? (
          <Card>
            <EmptyState
              title="Student not found"
              description="This student is not linked to your account."
            />
          </Card>
        ) : (
          <Alert
            tone="danger"
            title="We couldn't load attendance"
            action={
              <Button variant="secondary" size="sm" onClick={() => void report.refetch()}>
                Try again
              </Button>
            }
          >
            {errorMessage(report.error)}
          </Alert>
        )}
      </>
    );
  }
  const r = report.data;
  const threshold = r.policy.threshold;
  const overall = r.overall;
  const current = r.semesters.find((s) => s.id === r.semester_id);
  const short = r.subjects.filter((s) => s.is_short);

  return (
    <>
      {crumbs}
      <PageHeader
        title={`Attendance · ${r.student.full_name}`}
        description={
          current
            ? `${current.course_code} semester ${current.number} (${current.academic_year}), division ${current.division_code}. Required attendance: ${threshold}%.`
            : 'No enrollment found.'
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
        <Alert tone="danger" title="Attendance shortage" className="mb-6">
          {overall?.is_short
            ? `Overall attendance is ${overall.percentage}%, below the required ${threshold}%. `
            : ''}
          {short.length
            ? `Below ${threshold}% in ${short.map((s) => `${s.code} (${s.percentage}%)`).join(', ')}. `
            : ''}
          Students below the requirement may not be allowed to sit examinations. Contact the class
          teacher if lectures were missed for a valid reason.
        </Alert>
      ) : null}

      {r.semesters.length > 1 ? (
        <div className="mb-4 max-w-xs">
          <SelectField
            label="Semester"
            value={r.semester_id ?? ''}
            onChange={(e) => setSemester(e.target.value)}
            options={r.semesters.map((s) => ({
              value: s.id,
              label: `Semester ${s.number} · ${s.academic_year}`,
            }))}
          />
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-1">
          <CardBody>
            <p className="text-xs text-ink-muted">Overall</p>
            {overall && overall.counted > 0 ? (
              <>
                <p className="text-4xl font-semibold text-ink tabular-nums">
                  {overall.percentage ?? '–'}%
                </p>
                <p className="mb-3 text-sm text-ink-muted">
                  {overall.attended} of {overall.counted} lectures
                </p>
                <AttendanceMeter
                  percentage={overall.percentage}
                  threshold={threshold}
                  short={overall.is_short}
                  label="Overall attendance"
                />
                <div className="mt-3">
                  <AttendanceBadge
                    percentage={overall.percentage}
                    threshold={threshold}
                    short={overall.is_short}
                  />
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-control bg-success-soft py-2">
                    <dt className="text-ink-muted">Present</dt>
                    <dd className="text-base font-semibold text-ink">{overall.present}</dd>
                  </div>
                  <div className="rounded-control bg-danger-soft py-2">
                    <dt className="text-ink-muted">Absent</dt>
                    <dd className="text-base font-semibold text-ink">{overall.absent}</dd>
                  </div>
                  <div className="rounded-control bg-info-soft py-2">
                    <dt className="text-ink-muted">Leave</dt>
                    <dd className="text-base font-semibold text-ink">{overall.approved_leave}</dd>
                  </div>
                </dl>
              </>
            ) : (
              <p className="mt-2 text-sm text-ink-muted">No lectures marked yet.</p>
            )}
          </CardBody>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader title="Subject-wise attendance" />
          {r.subjects.length === 0 ? (
            <CardBody>
              <p className="text-sm text-ink-muted">No subjects for this semester.</p>
            </CardBody>
          ) : (
            <ul className="divide-y divide-line">
              {r.subjects.map((s) => {
                const tone = attendanceTone(s.percentage, threshold, s.is_short);
                return (
                  <li key={s.id} className="px-5 py-3">
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0">
                        <span className="font-medium text-ink">{s.code}</span>{' '}
                        <span className="text-ink-muted">{s.name}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="text-xs text-ink-muted tabular-nums">
                          {s.attended}/{s.counted}
                        </span>
                        <span
                          className={cx(
                            'w-14 text-right font-semibold tabular-nums',
                            tone === 'danger' ? 'text-danger' : 'text-ink',
                          )}
                        >
                          {s.percentage === null ? '–' : `${s.percentage}%`}
                        </span>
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

      {r.alert_events.length ? (
        <Card className="mt-4">
          <CardHeader
            title="Attendance alerts"
            description="Messages the college sent about this student's attendance."
          />
          <ul className="divide-y divide-line">
            {r.alert_events.map((e) => (
              <li
                key={e.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
              >
                <span>
                  <Badge tone={e.event_type === 'recovered' ? 'success' : 'danger'} dot>
                    {EVENT_LABEL[e.event_type]}
                  </Badge>{' '}
                  <span className="text-ink-muted">
                    {e.subject_code ? `${e.subject_code}` : 'Overall'}
                    {e.condition.percentage != null ? ` · ${e.condition.percentage}%` : ''}
                  </span>
                </span>
                <span className="text-xs text-ink-muted">{formatDateTime(e.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="mt-4">
        <CardHeader title="Attendance history" description="Every lecture marked this semester." />
        <CardBody className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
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
        </CardBody>
        {history.length === 0 ? (
          <CardBody>
            <p className="text-sm text-ink-muted">No lectures match.</p>
          </CardBody>
        ) : (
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
              {history.map((h) => (
                <Tr key={`${h.session_id}`}>
                  <Td>{formatDate(h.session_date)}</Td>
                  <Td>{h.period_no}</Td>
                  <Td>
                    <span className="font-medium">{h.subject_code}</span>{' '}
                    <span className="hidden text-ink-muted sm:inline">{h.subject_name}</span>
                  </Td>
                  <Td>
                    {h.session_status === 'cancelled' ? (
                      <Badge>Lecture cancelled</Badge>
                    ) : (
                      <Badge tone={STATUS_TONE[h.status]}>{STATUS_LABEL[h.status]}</Badge>
                    )}
                    {h.corrections ? (
                      <span className="ml-2 text-xs text-ink-muted">corrected</span>
                    ) : null}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
