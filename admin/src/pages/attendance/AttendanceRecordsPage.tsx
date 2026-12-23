import type { AttendanceSessionDetail } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Card,
  CardHeader,
  DescriptionList,
  EmptyState,
  SelectField,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  buttonStyles,
  StatCard,
  StatGrid,
  FilterBar,
} from '@educonnect/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ClipboardCheck,
  Pencil,
  BookOpen,
  Users,
  History,
  BellRing,
  UsersRound,
  UserCheck,
  UserX,
  CalendarOff,
} from 'lucide-react';
import { Link, useParams } from 'react-router';
import {
  AdminHeader,
  PagedBody,
  QueryBlock,
  PersonCell,
  AttendanceCounts,
} from '../../components/ListParts';
import { PAGE_SIZE, useListState } from '../../lib/admin';
import {
  STATUS_LABEL,
  STATUS_TONE,
  attendanceKeys,
  formatPercent,
  useAttendanceOptions,
  type Choice,
} from '../../lib/attendance';

const FILTERS = ['division_id', 'subject_id', 'from', 'to', 'status'] as const;

/** Every lecture recorded in the caller's scope, newest first. */
export function AttendanceRecordsPage() {
  const { api } = useAuth();
  const list = useListState('-date', FILTERS);
  const options = useAttendanceOptions();
  const f = list.filters;
  const query = {
    division_id: f.division_id || undefined,
    subject_id: f.subject_id || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    status: (f.status || undefined) as 'submitted' | 'cancelled' | undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const sessions = useQuery({
    queryKey: attendanceKeys.sessions(query),
    queryFn: ({ signal }) => api.attendance.sessions(query, signal),
    placeholderData: keepPreviousData,
  });

  const classes = options.data?.classes ?? [];
  const divisions: Choice[] = [];
  const subjects: Choice[] = [];
  for (const c of classes) {
    if (!divisions.some((d) => d.value === c.division_id)) {
      divisions.push({
        value: c.division_id,
        label: `${c.division_code} · ${c.course_code} Sem ${c.semester_number} (${c.academic_year})`,
      });
    }
    if (
      (!f.division_id || c.division_id === f.division_id) &&
      !subjects.some((s) => s.value === c.subject_id)
    ) {
      subjects.push({ value: c.subject_id, label: `${c.subject_code} · ${c.subject_name}` });
    }
  }

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Attendance' }, { label: 'Records' }]}
        title="Attendance records"
        description="Lectures recorded in your classes. Open one to see who marked it and every change made."
        actions={
          <Link to="/attendance" className={buttonStyles()}>
            <ClipboardCheck className="size-4" aria-hidden />
            Take attendance
          </Link>
        }
      />
      <Card>
        <FilterBar className="grid sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          <SelectField
            label="Division"
            placeholder="All divisions"
            options={divisions}
            value={f.division_id}
            onChange={(e) => list.setFilters({ division_id: e.target.value, subject_id: '' })}
          />
          <SelectField
            label="Subject"
            placeholder="All subjects"
            options={subjects}
            value={f.subject_id}
            onChange={(e) => list.setFilter('subject_id', e.target.value)}
          />
          <TextField
            label="From"
            type="date"
            value={f.from}
            onChange={(e) => list.setFilter('from', e.target.value)}
          />
          <TextField
            label="To"
            type="date"
            value={f.to}
            onChange={(e) => list.setFilter('to', e.target.value)}
          />
          <SelectField
            label="Lecture"
            className="max-sm:col-span-full"
            placeholder="Held and cancelled"
            options={[
              { value: 'submitted', label: 'Held' },
              { value: 'cancelled', label: 'Cancelled' },
            ]}
            value={f.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
        </FilterBar>
        <PagedBody
          query={sessions}
          label="attendance records"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<ClipboardCheck className="size-5" aria-hidden />}
              title="No attendance recorded yet"
              description="Lectures appear here once attendance is taken."
            />
          }
        >
          {(items) => (
            <Table caption="Attendance records">
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Class</Th>
                  <Th>Subject</Th>
                  <Th>Attendance</Th>
                  <Th>Taken by</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <Tr key={s.id}>
                    <Td>
                      <Link
                        to={`/attendance/records/${s.id}`}
                        className="font-medium whitespace-nowrap text-brand-700 hover:underline"
                      >
                        {formatDate(s.session_date)} · L{s.period_no}
                      </Link>
                      {s.status === 'cancelled' ? (
                        <Badge tone="warning" className="ml-2">
                          Cancelled
                        </Badge>
                      ) : s.edit_count > 0 ? (
                        <Badge className="ml-2">Corrected</Badge>
                      ) : null}
                    </Td>
                    <Td className="whitespace-nowrap">{s.division_code}</Td>
                    <Td>
                      {s.subject_code}
                      <span className="block text-xs text-ink-muted">{s.subject_name}</span>
                    </Td>
                    <Td data-wide>
                      <AttendanceCounts counts={s} />
                    </Td>
                    <Td>{s.marked_by_name ?? '–'}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
    </>
  );
}

/** One lecture: its marks, who took and changed them, and the alerts it raised. */
export function AttendanceSessionPage() {
  const { sessionId = '' } = useParams();
  const { api } = useAuth();
  const session = useQuery({
    queryKey: attendanceKeys.session(sessionId),
    queryFn: ({ signal }) => api.attendance.session(sessionId, signal),
  });
  return (
    <QueryBlock
      query={session}
      label="attendance record"
      page={{
        title: 'Attendance record',
        crumbs: [{ label: 'Attendance' }, { label: 'Records', to: '/attendance/records' }],
      }}
    >
      {(s) => <SessionDetail session={s} />}
    </QueryBlock>
  );
}

function SessionDetail({ session: s }: { session: AttendanceSessionDetail }) {
  const correctLink =
    `/attendance?division=${s.division_id}&subject=${s.subject_id}` +
    `&date=${s.session_date}&period=${s.period_no}`;
  const counted = s.counts.present + s.counts.absent + s.counts.approved_leave;
  return (
    <>
      <AdminHeader
        crumbs={[
          { label: 'Attendance' },
          { label: 'Records', to: '/attendance/records' },
          { label: `${s.subject.code} · ${formatDate(s.session_date)}` },
        ]}
        hero
        title={`${s.subject.code} ${s.subject.name}`}
        description={`${s.division.name} (${s.division.code}) · ${formatDate(s.session_date)} · Lecture ${s.period_no}`}
        actions={
          s.status !== 'cancelled' && s.rights.can_edit ? (
            <Link to={correctLink} className={buttonStyles()}>
              <Pencil className="size-4" aria-hidden />
              Correct attendance
            </Link>
          ) : null
        }
      />

      {s.status === 'cancelled' ? (
        <Alert tone="warning" title="This lecture was cancelled" className="mb-6">
          {s.cancel_reason} The marks below are kept for the record but not counted.
        </Alert>
      ) : !s.rights.can_edit && s.rights.message ? (
        <Alert tone="info" className="mb-6">
          {s.rights.message}
        </Alert>
      ) : null}

      <StatGrid columns={4} className="mb-6">
        <StatCard label="Marked" value={counted} hint="students" icon={UsersRound} tone="brand" />
        <StatCard label="Present" value={s.counts.present} icon={UserCheck} tone="success" />
        <StatCard
          label="Absent"
          value={s.counts.absent}
          icon={UserX}
          tone={s.counts.absent ? 'danger' : 'neutral'}
        />
        <StatCard
          label="Approved leave"
          value={s.counts.approved_leave}
          icon={CalendarOff}
          tone="info"
        />
      </StatGrid>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader icon={BookOpen} title="Lecture" />
          <div className="px-5 pb-4">
            <DescriptionList
              items={[
                {
                  label: 'Class',
                  value: `${s.division.course_code} Sem ${s.division.semester_number} · ${s.division.code}`,
                },
                { label: 'Academic year', value: s.division.academic_year },
                { label: 'Topic', value: s.topic || '–' },
                {
                  label: 'Taken by',
                  value: `${s.created_by_name ?? 'Unknown'} · ${formatDateTime(s.submitted_at)}`,
                },
                {
                  label: 'Last changed',
                  value: s.last_edited_at
                    ? `${s.last_edited_by_name ?? 'Unknown'} · ${formatDateTime(s.last_edited_at)}`
                    : 'Never',
                },
                { label: 'Corrections', value: String(s.edit_count) },
              ]}
            />
          </div>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader
            icon={Users}
            tone="info"
            title="Students"
            description={`${s.records.length} marked`}
          />
          {s.records.length === 0 ? (
            <EmptyState title="No marks recorded for this lecture" />
          ) : (
            <Table caption="Marks for this lecture">
              <thead>
                <tr>
                  <Th>Student</Th>
                  <Th className="w-16">Roll</Th>
                  <Th>Status</Th>
                  <Th>Remarks</Th>
                  <Th>Marked by</Th>
                </tr>
              </thead>
              <tbody>
                {s.records.map((r) => (
                  <Tr key={r.student_id}>
                    <Td>
                      <PersonCell
                        name={r.full_name}
                        to={`/students/${r.student_id}`}
                        detail={r.enrollment_no}
                      />
                    </Td>
                    <Td className="tabular-nums">{r.roll_no ?? '–'}</Td>
                    <Td>
                      <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                    </Td>
                    <Td>{r.remarks || '–'}</Td>
                    <Td className="text-sm">{r.marked_by_name ?? '–'}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          icon={History}
          tone="accent"
          title="Change history"
          description="Every mark and correction, with who made it and why. This history cannot be edited."
        />
        {s.changes.length === 0 ? (
          <EmptyState title="No changes recorded" />
        ) : (
          <Table caption="Change history">
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Student</Th>
                <Th>Change</Th>
                <Th>Reason</Th>
                <Th>By</Th>
              </tr>
            </thead>
            <tbody>
              {s.changes.map((c) => (
                <Tr key={c.id}>
                  <Td className="text-sm whitespace-nowrap">{formatDateTime(c.changed_at)}</Td>
                  <Td>{c.full_name}</Td>
                  <Td className="text-sm">
                    {c.change_type === 'marked' ? (
                      <>Marked {STATUS_LABEL[c.new_status].toLowerCase()}</>
                    ) : (
                      <>
                        {c.old_status ? STATUS_LABEL[c.old_status] : '–'} →{' '}
                        <span className="font-medium text-ink">{STATUS_LABEL[c.new_status]}</span>
                        {c.old_remarks !== c.new_remarks ? ' (remarks changed)' : ''}
                      </>
                    )}
                  </Td>
                  <Td className="text-sm">{c.reason || '–'}</Td>
                  <Td className="text-sm">{c.changed_by_name ?? '–'}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card className="mt-6">
        <CardHeader
          icon={BellRing}
          tone="warning"
          title="Shortage alerts raised by this lecture"
          description="Guardians are told once when a student falls below the minimum, then reminded after the cool-down."
        />
        {(s.alert_events ?? []).length === 0 ? (
          <EmptyState title="No alerts were raised" />
        ) : (
          <ul className="divide-y divide-line">
            {(s.alert_events ?? []).map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <Badge tone={e.event_type === 'recovered' ? 'success' : 'warning'}>
                  {e.event_type === 'crossed_below'
                    ? 'Fell below minimum'
                    : e.event_type === 'reminder'
                      ? 'Reminder'
                      : 'Recovered'}
                </Badge>
                <span className="font-medium text-ink">{e.full_name}</span>
                <span className="text-ink-muted">
                  {e.subject_id ? 'Subject' : 'Overall'} {formatPercent(e.condition.percentage)} ·{' '}
                  {e.notification_count} guardian notification
                  {e.notification_count === 1 ? '' : 's'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
