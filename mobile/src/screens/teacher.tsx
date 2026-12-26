/**
 * Teacher screens (ADR-052): dashboard and attendance for assigned classes, laid out like
 * the staff website. Marks entry, reports and everything else stay on the web.
 */
import type {
  AttendanceOptions,
  AttendanceSessionSummary,
  AttendanceSheet,
  AttendanceStatus,
  RecordInput,
  RollStudent,
  TeacherDashboard,
  TeacherDashboardClass,
  TeacherDashboardUpdate,
} from '@educonnect/api-client';
import { ApiClientError } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { BarList } from '@/components/charts';
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Card,
  CardLink,
  Cards,
  DateField,
  Divider,
  EmptyState,
  ErrorState,
  Field,
  IconTile,
  LoadingCards,
  Page,
  PanelEmpty,
  PanelList,
  PanelRow,
  Row,
  SelectField,
  Skeleton,
  StatCard,
  StatGrid,
  T,
  alpha,
  toneColors,
  useToast,
  type IconName,
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  classChoices,
  policySentence,
  selectionFor,
  settleSelection,
  type ClassSelection,
} from '@/lib/classes';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import { divisionLabel, priorityBadge } from '@/lib/labels';
import { useTheme } from '@/lib/theme';

const students = (n: number) => `${n} student${n === 1 ? '' : 's'}`;
/** Two decimals, as on the staff website: "40.00%". */
const exactPercent = (value: number | null) => (value === null ? '–' : `${value.toFixed(2)}%`);

const openAttendance = (c?: TeacherDashboardClass) =>
  router.navigate({
    pathname: '/attendance',
    params: { division: c?.division_id ?? '', subject: c?.subject_id ?? '' },
  });

// ------------------------------------------------------------------ dashboard

export function TeacherHome() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ['teacher', 'dashboard'],
    queryFn: ({ signal }) => api().teacher.dashboard(signal),
  });
  const college = user?.institution?.name ?? '';
  const refresh = () => {
    void q.refetch();
    void queryClient.invalidateQueries({ queryKey: ['attendance', 'sessions'] });
  };
  return (
    <Page
      hero
      leading={<Avatar name={user?.full_name ?? ''} size={48} />}
      title={`Welcome, ${user?.full_name.split(/\s+/)[0] ?? ''}`}
      description={
        q.data ? `Today is ${formatDate(q.data.today)}${college ? ` · ${college}` : ''}` : college
      }
      actions={
        <>
          <Button
            label="Refresh"
            variant="secondary"
            icon="refresh-cw"
            busy={q.isFetching && !q.isPending}
            disabled={q.isPending}
            onPress={refresh}
          />
          <Button label="Take attendance" icon="clipboard-check" onPress={() => openAttendance()} />
        </>
      }
      refreshing={q.isRefetching}
      onRefresh={refresh}
    >
      {q.isPending ? (
        <LoadingCards label="Loading your dashboard" />
      ) : q.error ? (
        <ErrorState
          title="The dashboard could not be loaded"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <Dashboard d={q.data} />
      )}
    </Page>
  );
}

function Dashboard({ d }: { d: TeacherDashboard }) {
  const n = d.counts;
  const pending = n.classes_today - n.classes_marked;
  const unrecorded = d.todays_classes.filter((c) => c.status === 'not_marked');
  return (
    <Cards>
      <StatGrid>
        <StatCard
          label="Assigned divisions"
          value={String(n.divisions)}
          icon="school"
          tone="brand"
        />
        <StatCard
          label="Assigned subjects"
          value={String(n.subjects)}
          icon="book-open"
          tone="accent"
        />
        <StatCard
          label="Students"
          value={String(n.students)}
          hint="Enrolled in your divisions"
          icon="users"
          tone="info"
        />
        <StatCard
          label="Attendance today"
          value={`${n.classes_marked} of ${n.classes_today}`}
          hint={
            n.classes_today === 0
              ? 'No subjects assigned'
              : pending === 0
                ? 'Every class recorded'
                : `${pending} class${pending === 1 ? '' : 'es'} not recorded yet`
          }
          icon="calendar-check"
          tone={n.classes_today > 0 && pending > 0 ? 'warning' : 'success'}
          onPress={() => openAttendance()}
        />
        <StatCard
          label={`Below ${d.policy.threshold}%`}
          value={String(n.short_students)}
          hint={
            n.shortages === n.short_students
              ? 'Students short in your classes'
              : `${n.shortages} shortages, overall or by subject`
          }
          icon="triangle-alert"
          tone={n.short_students > 0 ? 'danger' : 'success'}
        />
      </StatGrid>

      <Card
        icon="graduation-cap"
        title="Today's classes"
        description="Your subject classes and whether attendance has been recorded today."
        flush
      >
        {d.todays_classes.length === 0 ? (
          <PanelEmpty>
            No subject classes assigned. Ask the college office to set up your teaching assignments.
          </PanelEmpty>
        ) : (
          <PanelList label="Today's classes">
            {d.todays_classes.map((c) => (
              <ClassRow key={c.id} cls={c} />
            ))}
          </PanelList>
        )}
      </Card>

      <Card
        icon="list-todo"
        tone="warning"
        title="Pending tasks"
        description="What still waits for you."
        flush
      >
        {unrecorded.length ? (
          <PanelList label="Pending tasks">
            <PanelRow
              leading={<IconTile icon="clipboard-check" tone="warning" />}
              title="Record today's attendance"
              detail={unrecorded.map((c) => `${c.subject_code} ${c.division_code}`).join(', ')}
              onPress={() => openAttendance(unrecorded[0])}
            />
          </PanelList>
        ) : (
          <PanelEmpty>Nothing is waiting for you.</PanelEmpty>
        )}
      </Card>

      <RecentLectures />

      <Card
        icon="triangle-alert"
        tone="danger"
        title="Attendance shortages"
        description={`Students under the required ${d.policy.threshold}%, lowest first.`}
        flush
      >
        {d.shortages.length === 0 ? (
          <PanelEmpty>No shortages in your classes.</PanelEmpty>
        ) : (
          <PanelList label="Attendance shortages">
            {d.shortages.map((s) => (
              <PanelRow
                key={`${s.student_id}:${s.subject_id ?? 'overall'}`}
                leading={<Avatar name={s.full_name ?? 'Unknown'} />}
                title={s.full_name ?? 'Unknown'}
                detail={`${s.division_code} · ${s.subject_code ?? 'Overall'} · ${s.attended}/${s.counted} lectures`}
                trailing={<Badge tone="danger" label={exactPercent(s.percentage)} />}
              />
            ))}
          </PanelList>
        )}
      </Card>

      <Card
        icon="activity"
        tone="success"
        title="Recent activity"
        description="Attendance taken, corrected or cancelled in your classes."
        flush
      >
        {d.recent_updates.length === 0 ? (
          <PanelEmpty>No attendance recorded yet.</PanelEmpty>
        ) : (
          <PanelList label="Recent activity">
            {d.recent_updates.map((u) => {
              const kind = UPDATE[u.kind];
              return (
                <PanelRow
                  key={u.id}
                  leading={<IconTile icon={kind.icon} tone={kind.tone} />}
                  title={`${u.subject_code} · ${u.division_code} · ${formatDate(u.session_date)} L${u.period_no}`}
                  detail={`${kind.text} by ${u.by_name ?? 'unknown'} · ${formatDateTime(u.at)}`}
                  trailing={<Badge dot tone={kind.tone} label={kind.label} />}
                />
              );
            })}
          </PanelList>
        )}
      </Card>

      <Announcements d={d} />

      <Card
        icon="school"
        tone="accent"
        title="Your assignments"
        description="Divisions and subjects assigned to you."
        flush
      >
        {d.assignments.length === 0 ? (
          <PanelEmpty>No assignments yet.</PanelEmpty>
        ) : (
          <PanelList label="Your assignments">
            {d.assignments.map((a) => {
              const own = a.assignment_type === 'class_teacher';
              return (
                <PanelRow
                  key={a.id}
                  leading={
                    <IconTile icon={own ? 'school' : 'book-open'} tone={own ? 'info' : 'brand'} />
                  }
                  title={own ? 'Class teacher' : `${a.subject_code} · ${a.subject_name}`}
                  detail={`${divisionLabel(a.division_name)} · ${a.course_code} Sem ${a.semester_number} · ${a.academic_year}`}
                  trailing={<T variant="muted">{students(a.student_count)}</T>}
                />
              );
            })}
          </PanelList>
        )}
      </Card>

      <Callout
        icon="monitor"
        title="Marks entry and reports are on the web"
        detail="Use the staff website for examination marks, reports and corrections older than the edit window."
      />
    </Cards>
  );
}

const UPDATE: Record<
  TeacherDashboardUpdate['kind'],
  { label: string; text: string; tone: Tone; icon: IconName }
> = {
  marked: { label: 'Taken', text: 'Attendance taken', tone: 'success', icon: 'clipboard-check' },
  corrected: { label: 'Corrected', text: 'Attendance corrected', tone: 'info', icon: 'square-pen' },
  cancelled: { label: 'Cancelled', text: 'Lecture cancelled', tone: 'warning', icon: 'calendar-x' },
};

function ClassRow({ cls }: { cls: TeacherDashboardClass }) {
  const held = cls.sessions.filter((s) => s.status !== 'cancelled');
  const open = cls.status === 'not_marked';
  return (
    <View style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingVertical: 14 }}>
      <IconTile icon="book-open" tone={open ? 'accent' : 'success'} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T variant="strong">
          {cls.subject_code ? `${cls.subject_code} · ${cls.subject_name}` : 'Class teacher'}
        </T>
        <T variant="small" style={{ marginTop: 2 }}>
          {`${divisionLabel(cls.division_name)} · ${cls.course_code} Sem ${cls.semester_number} · ${students(cls.student_count)}${
            held.length
              ? ` · ${held.map((s) => `L${s.period_no}: ${s.present}/${s.marked} present`).join(', ')}`
              : ''
          }`}
        </T>
        <Row style={{ gap: 12, marginTop: 10 }}>
          <Badge
            dot
            tone={
              cls.status === 'marked'
                ? 'success'
                : cls.status === 'cancelled'
                  ? 'warning'
                  : 'neutral'
            }
            label={
              cls.status === 'marked'
                ? 'Recorded'
                : cls.status === 'cancelled'
                  ? 'Cancelled'
                  : 'Not recorded'
            }
          />
          {cls.subject_id ? (
            <Button
              label={open ? 'Take attendance' : 'Open'}
              accessibilityLabel={`${open ? 'Take attendance' : 'Open'}: ${cls.subject_code} ${cls.division_code}`}
              variant={open ? 'primary' : 'secondary'}
              size="sm"
              onPress={() => openAttendance(cls)}
            />
          ) : null}
        </Row>
      </View>
    </View>
  );
}

const LATEST = { status: 'submitted' as const, page: 1, page_size: 6 };

function lectureBar(s: AttendanceSessionSummary) {
  const marked = s.present + s.absent + s.approved_leave;
  return {
    key: s.id,
    label: `${formatDate(s.session_date)} · L${s.period_no} · ${s.subject_code} · ${s.division_code}`,
    // Only the length of the bar; the text gives the server's counts.
    value: marked ? (s.present / marked) * 100 : 0,
    display: `${s.present} of ${marked}`,
  };
}

function RecentLectures() {
  const q = useQuery({
    queryKey: ['attendance', 'sessions', LATEST],
    queryFn: ({ signal }) => api().attendance.sessions(LATEST, signal),
  });
  return (
    <Card
      icon="chart-column"
      title="Attendance overview"
      description="Students present in your latest lectures."
      flush
    >
      {q.isPending ? (
        <View
          accessibilityLabel="Loading the latest lectures"
          style={{ gap: 12, paddingHorizontal: 20, paddingBottom: 20 }}
        >
          <Skeleton height={28} />
          <Skeleton height={28} />
        </View>
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <PanelEmpty>No lectures recorded yet.</PanelEmpty>
      ) : (
        <View style={{ gap: 12, paddingHorizontal: 20, paddingBottom: 24 }}>
          <T variant="small">Newest first</T>
          <BarList
            label="Students present in your latest lectures"
            data={q.data.items.map(lectureBar)}
          />
        </View>
      )}
    </Card>
  );
}

function Announcements({ d }: { d: TeacherDashboard }) {
  return (
    <Card
      icon="megaphone"
      tone="info"
      title="Announcements"
      description="Published for teachers and staff."
      action={<CardLink label="View all" onPress={() => router.navigate('/notices')} />}
      flush
    >
      {d.announcements.length === 0 ? (
        <PanelEmpty>No announcements.</PanelEmpty>
      ) : (
        <PanelList label="Announcements">
          {d.announcements.map((a) => {
            const word = priorityBadge(a.priority);
            return (
              <Pressable
                key={a.id}
                accessibilityRole="button"
                accessibilityLabel={a.title}
                onPress={() => router.push({ pathname: '/notices/[id]', params: { id: a.id } })}
                style={{ paddingHorizontal: 20, paddingVertical: 12 }}
              >
                <Row style={{ gap: 8 }}>
                  <T variant="label" style={{ flexShrink: 1 }}>
                    {a.title}
                  </T>
                  {word ? <Badge {...word} /> : null}
                </Row>
                <T variant="muted" numberOfLines={3} style={{ marginTop: 2 }}>
                  {a.body}
                </T>
                <T variant="small" style={{ marginTop: 4 }}>
                  {formatDateTime(a.published_at)}
                </T>
              </Pressable>
            );
          })}
        </PanelList>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ attendance

const STATUSES: {
  value: AttendanceStatus;
  short: string;
  label: string;
  count: string;
  tone: 'success' | 'danger' | 'info';
}[] = [
  { value: 'present', short: 'P', label: 'Present', count: 'present', tone: 'success' },
  { value: 'absent', short: 'A', label: 'Absent', count: 'absent', tone: 'danger' },
  {
    value: 'approved_leave',
    short: 'L',
    label: 'Approved leave',
    count: 'on leave',
    tone: 'info',
  },
];

/** "2 present": coloured once somebody is counted. */
function Tally({ count, word, tone }: { count: number; word: string; tone: Tone }) {
  const { c } = useTheme();
  const look = toneColors(c, tone);
  return (
    <View
      style={{
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 2,
        backgroundColor: count ? look.bg : c.subtle,
      }}
    >
      <T variant="small" color={count ? look.fg : c['ink-muted']} style={{ fontWeight: '500' }}>
        <T variant="small" color={count ? look.fg : c['ink-muted']} style={{ fontWeight: '600' }}>
          {count}
        </T>{' '}
        {word}
      </T>
    </View>
  );
}

export function TeacherAttendance({ division, subject }: { division?: string; subject?: string }) {
  const options = useQuery({
    queryKey: ['attendance', 'options'],
    queryFn: ({ signal }) => api().attendance.options(signal),
  });
  return (
    <Page
      crumbs={[{ label: 'Attendance' }, { label: 'Take attendance' }]}
      title="Take attendance"
      description="Choose the class and lecture, then mark every student."
      refreshing={options.isRefetching}
      onRefresh={() => void options.refetch()}
    >
      {options.isPending ? (
        <LoadingCards label="Loading your classes" />
      ) : options.error ? (
        <ErrorState
          title="Your classes could not be loaded"
          message={errorMessage(options.error)}
          onRetry={() => void options.refetch()}
        />
      ) : options.data.classes.length === 0 ? (
        <Card flush>
          <EmptyState
            icon="clipboard-check"
            title="No classes to take attendance for"
            detail="Attendance can be taken once a subject or class-teacher assignment is set up for you."
          />
        </Card>
      ) : (
        <Workspace options={options.data} division={division} subject={subject} />
      )}
    </Page>
  );
}

function Workspace({
  options,
  division,
  subject,
}: {
  options: AttendanceOptions;
  division?: string;
  subject?: string;
}) {
  // A class picked here wins until the screen is opened for another class (dashboard tap).
  const param = `${division ?? ''}:${subject ?? ''}`;
  const [pick, setPick] = useState<{ param: string; sel: ClassSelection } | null>(null);
  const [date, setDate] = useState(options.today);
  const [period, setPeriod] = useState('1');
  const sel = settleSelection(
    options.classes,
    pick?.param === param ? pick.sel : selectionFor(options.classes, division, subject),
  );
  const choices = classChoices(options.classes, sel);
  const update = (changes: Partial<ClassSelection>) =>
    setPick({ param, sel: settleSelection(options.classes, { ...sel, ...changes }) });
  return (
    <>
      <Card
        icon="book-open"
        title="Class and lecture"
        description={options.policy ? policySentence(options.policy) : undefined}
      >
        <SelectField
          label="Academic year"
          options={choices.years}
          value={sel.year}
          onChange={(year) => update({ year, semester: '', division: '' })}
        />
        <SelectField
          label="Semester"
          options={choices.semesters}
          value={sel.semester}
          onChange={(semester) => update({ semester, division: '' })}
        />
        <SelectField
          label="Division"
          options={choices.divisions}
          value={sel.division}
          onChange={(value) => update({ division: value })}
        />
        <SelectField
          label="Subject"
          options={choices.subjects}
          value={sel.subject}
          onChange={(value) => update({ subject: value })}
        />
        <DateField label="Date" value={date} max={options.today} onChange={setDate} />
        <SelectField
          label="Lecture"
          options={Array.from({ length: Math.max(1, options.periods_per_day) }, (_, i) => ({
            value: String(i + 1),
            label: `Period ${i + 1}`,
          }))}
          value={period}
          onChange={setPeriod}
        />
      </Card>
      {sel.division && sel.subject ? (
        <Sheet
          key={`${sel.division}|${sel.subject}|${date}|${period}`}
          division={sel.division}
          subject={sel.subject}
          date={date}
          period={Number(period)}
          today={options.today}
        />
      ) : null}
    </>
  );
}

function rollOf(data: AttendanceSheet | undefined): RollStudent[] {
  if (!data) return [];
  const roll: RollStudent[] = data.exists
    ? [...data.session.records, ...data.session.unrecorded_students]
    : [...data.students];
  return roll.sort((a, b) => (a.roll_no ?? 9999) - (b.roll_no ?? 9999));
}

function Sheet({
  division,
  subject,
  date,
  period,
  today,
}: {
  division: string;
  subject: string;
  date: string;
  period: number;
  today: string;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const query = { division_id: division, subject_id: subject, date, period };
  const sheet = useQuery({
    queryKey: ['attendance', 'sheet', query],
    queryFn: ({ signal }) => api().attendance.sheet(query, signal),
  });
  // Only the teacher's changes are state; everything else comes from the saved sheet.
  const [overrides, setOverrides] = useState<Record<string, AttendanceStatus>>({});
  const [reason, setReason] = useState('');

  const data = sheet.data;
  const roll = useMemo(() => rollOf(data), [data]);
  const saved = useMemo(() => {
    const out: Record<string, AttendanceStatus> = {};
    if (data?.exists) for (const r of data.session.records) out[r.student_id] = r.status;
    return out;
  }, [data]);
  const markOf = (id: string): AttendanceStatus => overrides[id] ?? saved[id] ?? 'present';
  const rights = data ? (data.exists ? data.session.rights : data.rights) : null;
  const changed = roll.filter((s) => saved[s.student_id] !== markOf(s.student_id));

  const save = useMutation({
    mutationFn: async () => {
      if (!data) throw new Error('No sheet');
      const records = (list: RollStudent[]): RecordInput[] =>
        list.map((s) => ({ student_id: s.student_id, status: markOf(s.student_id) }));
      if (data.exists) {
        return api().attendance.updateSession(data.session.id, {
          records: records(changed),
          reason: reason.trim() || null,
        });
      }
      return api().attendance.createSession({
        division_id: division,
        subject_id: subject,
        session_date: date,
        period_no: period,
        records: records(roll),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
    },
    onSuccess: async () => {
      toast(data?.exists ? 'Attendance corrected' : 'Attendance saved');
      setReason('');
      setOverrides({});
      await queryClient.invalidateQueries({ queryKey: ['attendance', 'sheet'] });
      void queryClient.invalidateQueries({ queryKey: ['attendance', 'sessions'] });
      await queryClient.invalidateQueries({ queryKey: ['teacher', 'dashboard'] });
    },
    onError: (e) => {
      const msg =
        e instanceof ApiClientError && e.code === 'conflict'
          ? 'Someone else saved this lecture first. Pull down to reload.'
          : errorMessage(e);
      toast(msg, 'danger');
    },
  });

  if (sheet.isPending) return <LoadingCards label="Loading students" count={1} />;
  if (sheet.error || !data || !rights) {
    return (
      <ErrorState
        title="The class list could not be loaded"
        message={errorMessage(sheet.error)}
        onRetry={() => void sheet.refetch()}
      />
    );
  }

  const session = data.exists ? data.session : null;
  const cancelled = session?.status === 'cancelled';
  const editable = rights.can_edit && !cancelled;
  const when = `${formatDate(date)} · Lecture ${period}${date === today ? ' · today' : ''}`;
  const title = data.exists
    ? `${data.session.subject.code} · ${data.session.division.code}`
    : `${data.subject.code} · ${data.division.code}`;
  const reasonMissing = rights.reason_required && !reason.trim();
  return (
    <Card
      icon="users"
      tone={cancelled ? 'warning' : session ? 'success' : 'accent'}
      title={title}
      badge={
        session ? (
          cancelled ? (
            <Badge tone="warning" label="Cancelled" />
          ) : (
            <Badge tone="success" label="Saved" />
          )
        ) : (
          <Badge label="Not taken yet" />
        )
      }
      description={
        session
          ? `${when} · taken by ${session.created_by_name ?? 'unknown'} ${formatDateTime(session.submitted_at)}${
              session.edit_count
                ? ` · corrected ${session.edit_count} time${session.edit_count === 1 ? '' : 's'}`
                : ''
            }`
          : when
      }
      flush
    >
      <View style={{ gap: 16, paddingHorizontal: 20, paddingBottom: 16 }}>
        {cancelled ? (
          <Callout
            tone="warning"
            title="This lecture was cancelled"
            detail={`${session?.cancel_reason ? `${session.cancel_reason} ` : ''}Its attendance is kept for the record but not counted.`}
          />
        ) : !rights.can_edit ? (
          <Callout
            tone="warning"
            title="Attendance cannot be changed"
            detail={rights.message ?? undefined}
          />
        ) : rights.reason_required ? (
          <Callout
            tone="info"
            title="A reason is needed"
            detail={`${rights.message ? `${rights.message} ` : ''}The change is recorded with your name.`}
          />
        ) : session && rights.deadline ? (
          <T variant="muted">
            {`You can correct this attendance until ${formatDateTime(rights.deadline)}.`}
          </T>
        ) : null}
        {roll.length ? (
          <>
            <Row style={{ columnGap: 12, rowGap: 8 }}>
              <View accessibilityLiveRegion="polite">
                <Row style={{ gap: 6 }}>
                  {STATUSES.map((s) => {
                    const n = roll.filter((r) => markOf(r.student_id) === s.value).length;
                    return <Tally key={s.value} count={n} word={s.count} tone={s.tone} />;
                  })}
                </Row>
              </View>
              <T variant="muted">{roll.length} enrolled</T>
            </Row>
            {editable ? (
              <Button
                label="Mark all present"
                variant="secondary"
                size="sm"
                icon="check-check"
                onPress={() =>
                  setOverrides(Object.fromEntries(roll.map((s) => [s.student_id, 'present'])))
                }
              />
            ) : null}
          </>
        ) : (
          <EmptyState
            icon="users"
            title="No students are enrolled in this division"
            detail="The college office enrols students before attendance is taken."
          />
        )}
      </View>
      {roll.length ? (
        <>
          <Divider />
          <PanelList label={`Attendance for ${title}, ${when}`} tight>
            {roll.map((s) => (
              <StudentRow
                key={s.student_id}
                student={s}
                status={markOf(s.student_id)}
                disabled={!editable}
                onChange={(status) => setOverrides((o) => ({ ...o, [s.student_id]: status }))}
              />
            ))}
          </PanelList>
        </>
      ) : null}
      {editable && roll.length ? (
        <>
          <Divider />
          <View style={{ gap: 16, padding: 20 }}>
            <Field
              label={rights.reason_required ? 'Reason for the change' : 'Reason (optional)'}
              hint={
                session
                  ? 'Kept in the change history with your name.'
                  : 'For a late entry, say why it is being entered now.'
              }
              value={reason}
              onChangeText={setReason}
              multiline
              maxLength={500}
            />
            <Button
              label={
                session
                  ? `Save corrections${changed.length ? ` (${changed.length})` : ''}`
                  : 'Save attendance'
              }
              busy={save.isPending}
              disabled={(session !== null && changed.length === 0) || reasonMissing}
              onPress={() => save.mutate()}
            />
          </View>
        </>
      ) : null}
    </Card>
  );
}

function StudentRow({
  student: s,
  status,
  disabled,
  onChange,
}: {
  student: RollStudent;
  status: AttendanceStatus;
  disabled: boolean;
  onChange(status: AttendanceStatus): void;
}) {
  const { c, radius } = useTheme();
  return (
    <View
      style={{
        gap: 10,
        paddingHorizontal: 20,
        paddingVertical: 16,
        backgroundColor: status === 'absent' ? alpha(c['danger-soft'], 0.4) : 'transparent',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar name={s.full_name} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T variant="label">{s.full_name}</T>
          <T variant="small">{`Roll ${s.roll_no ?? '–'} · ${s.enrollment_no}`}</T>
        </View>
      </View>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={`Attendance for ${s.full_name}`}
        style={{ flexDirection: 'row', gap: 6 }}
      >
        {STATUSES.map((o) => {
          const on = status === o.value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityLabel={o.label}
              accessibilityState={{ checked: on, disabled }}
              disabled={disabled}
              onPress={() => onChange(o.value)}
              style={{
                width: 44,
                height: 44,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderRadius: radius.control,
                borderColor: on ? c[`${o.tone}-solid`] : c['line-strong'],
                backgroundColor: on ? c[`${o.tone}-solid`] : c.surface,
                opacity: disabled ? 0.7 : 1,
              }}
            >
              <T
                variant="strong"
                color={on ? '#ffffff' : c['ink-muted']}
                maxFontSizeMultiplier={1.4}
              >
                {o.short}
              </T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
