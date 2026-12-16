/** Parent and student screens: the same data and rules as the web portal (Phase 9). */
import type {
  DashboardStudent,
  FeeCategory,
  PortalPaymentStatus,
  PublishedResultBrief,
} from '@educonnect/api-client';
import { STRINGS, dayPart } from '@educonnect/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { router } from 'expo-router';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import {
  Badge,
  Card,
  Divider,
  EmptyState,
  ErrorState,
  Header,
  ListRow,
  LoadingCards,
  Meter,
  Row,
  Screen,
  Stat,
  StatusNote,
  T,
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { config } from '@/lib/config';
import { ChooseClassCard, MY_CLASS_KEY } from '@/screens/chooseClass';
import {
  errorMessage,
  formatDate,
  formatDateTime,
  formatMoney,
  percent,
  sentence,
} from '@/lib/format';
import { useDashboard, useStudent } from '@/lib/student';
import { useTheme } from '@/lib/theme';

export function StudentPicker() {
  const { students, selectedId, select } = useStudent();
  const { c } = useTheme();
  if (students.length < 2) return null;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Showing information for">
      <T variant="small" style={{ marginBottom: 6 }}>
        SHOWING INFORMATION FOR
      </T>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {students.map((s) => {
          const on = s.id === selectedId;
          return (
            <Pressable
              key={s.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => select(s.id)}
              style={{
                minHeight: 44,
                paddingHorizontal: 14,
                borderRadius: 999,
                justifyContent: 'center',
                backgroundColor: on ? c.primary : c.subtle,
              }}
            >
              <T variant="label" color={on ? c['on-primary'] : c['ink-muted']}>
                {s.full_name}
              </T>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Shared loading / error / no-student handling for the dashboard-driven tabs. */
function useStudentData() {
  const queryClient = useQueryClient();
  const students = useStudent();
  const dashboard = useDashboard();
  const student = dashboard.data?.student ?? null;
  let state: 'loading' | 'error' | 'none' | 'ready' = 'ready';
  if (students.loading || (dashboard.isPending && students.selectedId)) state = 'loading';
  else if (students.error || dashboard.error) state = 'error';
  else if (!student) state = 'none';
  const error = students.error ?? dashboard.error;
  return {
    state,
    student,
    dashboard,
    error,
    refreshing: dashboard.isRefetching,
    refresh: () => {
      students.refetch();
      void dashboard.refetch();
      void queryClient.invalidateQueries({ queryKey: MY_CLASS_KEY });
    },
  };
}

function Gate({
  state,
  error,
  refresh,
  label,
}: {
  state: string;
  error: unknown;
  refresh(): void;
  label: string;
}) {
  if (state === 'loading') return <LoadingCards label={label} />;
  if (state === 'error') return <ErrorState message={errorMessage(error)} onRetry={refresh} />;
  return (
    <EmptyState
      icon="people-outline"
      title="No student linked yet"
      detail="Ask the college office to link your account to your child's record."
    />
  );
}

function attendanceTone(a: DashboardStudent['attendance']): Tone {
  if (!a.overall || a.overall.percentage === null) return 'neutral';
  return a.is_short ? 'danger' : a.short_subjects.length ? 'warning' : 'success';
}

// ------------------------------------------------------------------ home

export function FamilyHome() {
  const { user } = useAuth();
  const data = useStudentData();
  const { student, dashboard } = data;
  const first = user?.full_name.split(' ')[0] ?? '';
  const days = student?.attendance.days;
  const messages = dashboard.data?.notifications;
  const events = dashboard.data?.events ?? [];
  return (
    <Screen refreshing={data.refreshing} onRefresh={data.refresh}>
      <Header
        title={STRINGS.home.greeting(dayPart(), first)}
        subtitle={`${
          user?.role === 'PARENT' ? STRINGS.home.overviewParent : STRINGS.home.overviewStudent
        } ${user?.institution?.name ?? ''}`.trim()}
      />
      <ChooseClassCard />
      <StudentPicker />
      {data.state !== 'ready' || !student ? (
        <Gate {...data} label="Loading your dashboard" />
      ) : (
        <>
          <Card>
            <T variant="heading">{student.profile.full_name}</T>
            <T variant="muted">
              {student.profile.course_name} · Enrollment {student.profile.enrollment_no}
            </T>
            <T variant="small">
              {[
                student.profile.division_name && `Division ${student.profile.division_name}`,
                student.profile.semester_number && `Semester ${student.profile.semester_number}`,
                student.profile.roll_no && `Roll ${student.profile.roll_no}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </T>
          </Card>
          <Row style={{ gap: 12 }}>
            <Stat
              icon="calendar-outline"
              label="Attendance"
              value={percent(student.attendance.overall?.percentage)}
              detail={
                days?.working
                  ? `${days.present}/${days.working} days · need ${student.attendance.threshold}%`
                  : `Required ${student.attendance.threshold}%`
              }
              tone={attendanceTone(student.attendance)}
              onPress={() => router.navigate('/attendance')}
            />
            <FeeStat student={student} />
          </Row>
          <Row style={{ gap: 12 }}>
            <Stat
              icon="ribbon-outline"
              label="Latest result"
              value={student.results.latest ? percent(student.results.latest.percentage) : '–'}
              detail={student.results.latest?.examination_name ?? 'No results published yet'}
              tone={student.results.latest?.result === 'fail' ? 'danger' : 'brand'}
              onPress={() => router.navigate('/results')}
            />
            <Stat
              icon="clipboard-outline"
              label="Forms to do"
              value={String(student.forms.summary.to_do)}
              detail={`${student.forms.summary.overdue} overdue`}
              tone={student.forms.summary.overdue ? 'danger' : 'neutral'}
              onPress={() => router.push('/forms')}
            />
          </Row>
          {days?.working ? (
            <T variant="small">
              {STRINGS.home.attendanceDays(days.working, days.present, days.absent)}
              {days.leave ? ` · ${STRINGS.home.leaveDays(days.leave)}` : ''}
            </T>
          ) : null}
          <Card title={STRINGS.home.quickActions} icon="flash-outline">
            {student.fees.visibility === 'hidden' ? null : (
              <ListRow
                icon="wallet-outline"
                title={STRINGS.actions.fees}
                onPress={() => router.push('/fees')}
              />
            )}
            <ListRow
              icon="clipboard-outline"
              title={STRINGS.actions.forms}
              onPress={() => router.push('/forms')}
            />
            <ListRow
              icon="chatbubbles-outline"
              title={STRINGS.actions.askOffice}
              subtitle="Opens the web portal"
              onPress={() => void Linking.openURL(`${config.portalUrl}/queries/new`)}
            />
          </Card>
          <Card title="Coming up" icon="time-outline">
            {student.deadlines.length === 0 ? (
              <T variant="muted">Nothing due in the next few weeks.</T>
            ) : (
              student.deadlines
                .slice(0, 6)
                .map((d) => (
                  <ListRow
                    key={`${d.kind}-${d.id}`}
                    title={d.title}
                    subtitle={`${sentence(d.kind)} · ${formatDate(d.date)}`}
                    right={d.overdue ? <Badge label="Overdue" tone="danger" /> : null}
                  />
                ))
            )}
          </Card>
          <Card
            title="Notices"
            icon="megaphone-outline"
            action={
              dashboard.data?.announcements.unread ? (
                <Badge label={`${dashboard.data.announcements.unread} new`} tone="brand" />
              ) : null
            }
          >
            {(dashboard.data?.announcements.items ?? []).length === 0 ? (
              <T variant="muted">No notices right now.</T>
            ) : (
              dashboard.data?.announcements.items
                .slice(0, 3)
                .map((n) => (
                  <ListRow
                    key={n.id}
                    title={n.title}
                    subtitle={`${n.kind_label} · ${formatDate(n.published_at)}`}
                    onPress={() => router.push({ pathname: '/notices/[id]', params: { id: n.id } })}
                  />
                ))
            )}
            <ListRow title="All notices" onPress={() => router.push('/notices')} />
          </Card>
          <Card title={STRINGS.home.events} icon="calendar-number-outline">
            {events.length === 0 ? (
              <T variant="muted">{STRINGS.home.noEvents}</T>
            ) : (
              events
                .slice(0, 3)
                .map((e) => (
                  <ListRow
                    key={e.id}
                    title={e.title}
                    subtitle={`${formatDateTime(e.event_starts_at)}${
                      e.event_venue ? ` · ${e.event_venue}` : ''
                    }`}
                    onPress={() => router.push({ pathname: '/notices/[id]', params: { id: e.id } })}
                  />
                ))
            )}
            <ListRow title={STRINGS.home.allEvents} onPress={() => router.push('/events')} />
          </Card>
          <Card
            title={STRINGS.home.recentMessages}
            icon="mail-outline"
            action={
              messages?.unread ? <Badge label={`${messages.unread} unread`} tone="brand" /> : null
            }
          >
            {(messages?.items ?? []).length === 0 ? (
              <T variant="muted">No messages yet.</T>
            ) : (
              messages?.items
                .slice(0, 3)
                .map((n) => (
                  <ListRow
                    key={n.id}
                    title={n.title}
                    subtitle={formatDateTime(n.created_at)}
                    unread={!n.read_at}
                    onPress={() => router.navigate('/inbox')}
                  />
                ))
            )}
          </Card>
        </>
      )}
    </Screen>
  );
}

function FeeStat({ student }: { student: DashboardStudent }) {
  const fees = student.fees;
  if (fees.visibility === 'hidden') {
    return <Stat icon="wallet-outline" label="Fees" value="–" detail="Ask the office" />;
  }
  const s = fees.summary;
  const balance = 'balance' in s ? formatMoney(s.balance) : s.all_paid ? 'Paid' : 'Due';
  return (
    <Stat
      icon="wallet-outline"
      label="Fees balance"
      value={balance}
      detail={
        s.overdue_count
          ? `${s.overdue_count} overdue`
          : s.next_due_date
            ? `Next due ${formatDate(s.next_due_date)}`
            : 'Nothing overdue'
      }
      tone={s.overdue_count ? 'danger' : 'success'}
      onPress={() => router.push('/fees')}
    />
  );
}

// ------------------------------------------------------------------ attendance

const STATUS: Record<string, { label: string; tone: Tone }> = {
  present: { label: 'Present', tone: 'success' },
  absent: { label: 'Absent', tone: 'danger' },
  approved_leave: { label: 'Approved leave', tone: 'info' },
};

/** Small horizontal choice chips (filters). */
export function Chips<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: { value: V; label: string }[];
  onChange(value: V): void;
}) {
  const { c, radius } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T variant="label">{label}</T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={label}
          style={{ flexDirection: 'row', gap: 8 }}
        >
          {options.map((o) => {
            const on = o.value === value;
            return (
              <Pressable
                key={o.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => onChange(o.value)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: radius.control,
                  borderWidth: 1,
                  borderColor: on ? c.brand[700] : c.line,
                  backgroundColor: on ? c.subtle : c.surface,
                }}
              >
                <T variant="label" color={on ? c.brand[700] : c['ink-muted']}>
                  {o.label}
                </T>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** First and last day of a month, `offset` months before the given day. */
function monthRange(today: string, offset: number) {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 - offset, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return {
    from: `${ym}-01`,
    to: `${ym}-${String(last).padStart(2, '0')}`,
    label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
  };
}

export function FamilyAttendance() {
  const { user } = useAuth();
  const { selectedId } = useStudent();
  const data = useStudentData();
  const t = STRINGS.attendance;
  const own = user?.role === 'STUDENT';
  const [month, setMonth] = useState('all');
  const [subject, setSubject] = useState('all');
  const [status, setStatus] = useState('all');
  const today = data.student?.attendance.today ?? new Date().toISOString().slice(0, 10);
  const months = [0, 1, 2, 3, 4, 5].map((i) => ({ key: String(i), ...monthRange(today, i) }));
  const range = months.find((m) => m.key === month);
  const report = useQuery({
    queryKey: ['portal', 'attendance', selectedId, range?.from ?? null],
    queryFn: ({ signal }) =>
      api().attendance.reports.student(
        selectedId!,
        range ? { from: range.from, to: range.to } : {},
        signal,
      ),
    enabled: selectedId !== null,
    placeholderData: (previous) => previous,
  });
  const refresh = () => {
    data.refresh();
    void report.refetch();
  };
  const r = report.data;
  const threshold = r?.policy.threshold ?? 75;
  const short = (r?.subjects ?? []).filter((s) => s.is_short);
  const history = (r?.history ?? []).filter(
    (h) =>
      (subject === 'all' || h.subject_code === subject) &&
      (status === 'all' || h.status === status),
  );
  return (
    <Screen refreshing={report.isRefetching} onRefresh={refresh}>
      <Header title={own ? t.title : 'Attendance'} subtitle={data.student?.profile.full_name} />
      <StudentPicker />
      {data.state !== 'ready' ? (
        <Gate {...data} label="Loading attendance" />
      ) : report.isPending ? (
        <LoadingCards label="Loading attendance" />
      ) : report.error || !r ? (
        <ErrorState message={errorMessage(report.error)} onRetry={refresh} />
      ) : (
        <>
          <Chips
            label={t.month}
            value={month}
            onChange={setMonth}
            options={[
              { value: 'all', label: 'Whole semester' },
              ...months.map((m) => ({ value: m.key, label: m.label })),
            ]}
          />
          {!r.overall || r.overall.counted + r.overall.approved_leave === 0 ? (
            <EmptyState
              icon="calendar-outline"
              title="No attendance recorded"
              detail="Lectures appear here once teachers mark them."
            />
          ) : (
            <>
              {r.overall.is_short || short.length ? (
                <StatusNote
                  tone="danger"
                  icon="warning-outline"
                  title={own ? t.belowLimit : t.belowLimitFor(r.student.full_name)}
                  detail={[
                    t.currentAndRequired(r.overall.percentage, threshold),
                    short.length
                      ? t.subjectsBelow(
                          short.map((s) => `${s.code} (${percent(s.percentage)})`).join(', '),
                        )
                      : '',
                    t.guidance,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
              ) : null}
              <Card>
                <Row style={{ justifyContent: 'space-between' }}>
                  <T variant="number">{percent(r.overall.percentage)}</T>
                  <Badge
                    label={r.overall.is_short ? 'Below required' : 'On track'}
                    tone={r.overall.is_short ? 'danger' : 'success'}
                  />
                </Row>
                <Meter
                  value={r.overall.percentage}
                  target={threshold}
                  label={`Overall attendance ${percent(r.overall.percentage)}, required ${threshold}%`}
                  tone={r.overall.is_short ? 'danger' : undefined}
                />
                {r.days?.working ? (
                  <T variant="body">
                    {STRINGS.home.attendanceDays(r.days.working, r.days.present, r.days.absent)}
                    {r.days.leave ? ` · ${STRINGS.home.leaveDays(r.days.leave)}` : ''}
                  </T>
                ) : null}
                <T variant="small">
                  {r.overall.attended} of {r.overall.counted} lectures · required {threshold}%
                </T>
              </Card>
              <Card title="Subject-wise" icon="book-outline">
                {r.subjects.map((s, i) => (
                  <View key={s.id} style={{ gap: 6 }}>
                    {i ? <Divider /> : null}
                    <Row style={{ justifyContent: 'space-between', gap: 8 }}>
                      <T variant="body" style={{ flex: 1 }}>
                        {s.code} · {s.name}
                      </T>
                      <T variant="label">{percent(s.percentage)}</T>
                    </Row>
                    <Meter
                      value={s.percentage}
                      target={threshold}
                      label={`${s.name} ${percent(s.percentage)}`}
                      tone={s.is_short ? 'danger' : undefined}
                    />
                    <T variant="small">
                      {s.attended} of {s.counted} lectures · {t.missed(s.absent)}
                    </T>
                  </View>
                ))}
              </Card>
            </>
          )}
          <Card title="Day by day" icon="time-outline">
            <Chips
              label="Subject"
              value={subject}
              onChange={setSubject}
              options={[
                { value: 'all', label: 'All' },
                ...r.subjects.map((s) => ({ value: s.code, label: s.code })),
              ]}
            />
            <Chips
              label="Status"
              value={status}
              onChange={setStatus}
              options={[
                { value: 'all', label: 'All' },
                { value: 'present', label: 'Present' },
                { value: 'absent', label: 'Absent' },
                { value: 'approved_leave', label: 'Leave' },
              ]}
            />
            {history.length === 0 ? (
              <T variant="muted">{t.noMatch}</T>
            ) : (
              history
                .slice(0, 60)
                .map((e) => (
                  <ListRow
                    key={`${e.session_id}`}
                    title={`${e.subject_code} · Period ${e.period_no}`}
                    subtitle={formatDate(e.session_date)}
                    right={
                      e.session_status === 'cancelled' ? (
                        <Badge label="Cancelled" tone="neutral" />
                      ) : (
                        <Badge
                          label={STATUS[e.status]?.label ?? sentence(e.status)}
                          tone={STATUS[e.status]?.tone ?? 'neutral'}
                        />
                      )
                    }
                  />
                ))
            )}
          </Card>
          <Card title={t.howTitle} icon="information-circle-outline">
            {t.how(r.policy.leave_policy, threshold, r.policy.min_sessions).map((line) => (
              <T key={line} variant="small">
                • {line}
              </T>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ results

export function FamilyResults() {
  const { selectedId } = useStudent();
  const data = useStudentData();
  const results = useQuery({
    queryKey: ['portal', 'results', selectedId],
    queryFn: ({ signal }) => api().exams.portal.student(selectedId!, signal),
    enabled: selectedId !== null,
  });
  const refresh = () => {
    data.refresh();
    void results.refetch();
  };
  const t = STRINGS.results;
  const [year, setYear] = useState('all');
  const [semester, setSemester] = useState('all');
  const all = results.data?.results ?? [];
  const years = [...new Set(all.map((x) => x.academic_year))];
  const semesters = [...new Set(all.map((x) => x.semester_number))].sort((a, b) => a - b);
  const shown = all.filter(
    (x) =>
      (year === 'all' || x.academic_year === year) &&
      (semester === 'all' || String(x.semester_number) === semester),
  );
  return (
    <Screen refreshing={results.isRefetching} onRefresh={refresh}>
      <Header title="Results" subtitle={data.student?.profile.full_name} />
      <StudentPicker />
      {data.state !== 'ready' ? (
        <Gate {...data} label="Loading results" />
      ) : results.isPending ? (
        <LoadingCards label="Loading results" />
      ) : results.error ? (
        <ErrorState message={errorMessage(results.error)} onRetry={refresh} />
      ) : (
        <>
          {data.student?.results.progress.average_percentage !== null &&
          data.student?.results.progress.average_percentage !== undefined ? (
            <Row style={{ gap: 12 }}>
              <Stat
                label="Average"
                value={percent(data.student.results.progress.average_percentage)}
                tone="brand"
                icon="stats-chart-outline"
              />
              <Stat
                label="Passed / failed"
                value={`${data.student.results.progress.passed_count} / ${data.student.results.progress.failed_count}`}
                icon="ribbon-outline"
              />
            </Row>
          ) : null}
          <Card title="Published results" icon="ribbon-outline">
            {all.length > 1 ? (
              <>
                <Chips
                  label={t.academicYear}
                  value={year}
                  onChange={setYear}
                  options={[
                    { value: 'all', label: t.allYears },
                    ...years.map((y) => ({ value: y, label: y })),
                  ]}
                />
                <Chips
                  label={t.semester}
                  value={semester}
                  onChange={setSemester}
                  options={[
                    { value: 'all', label: t.allSemesters },
                    ...semesters.map((n) => ({ value: String(n), label: t.semesterN(n) })),
                  ]}
                />
              </>
            ) : null}
            {all.length === 0 ? (
              <EmptyState
                icon="ribbon-outline"
                title="No results published yet"
                detail="Results appear here when the college publishes them."
              />
            ) : shown.length === 0 ? (
              <T variant="muted">{t.noMatch}</T>
            ) : (
              shown.map((r) => (
                <ResultRow key={r.examination_id} result={r} studentId={selectedId!} />
              ))
            )}
          </Card>
          <Card title="Upcoming examinations" icon="calendar-outline">
            {results.data.upcoming.length === 0 ? (
              <T variant="muted">None scheduled.</T>
            ) : (
              results.data.upcoming.map((u) => (
                <ListRow
                  key={u.id}
                  title={u.name}
                  subtitle={`${formatDate(u.starts_on)} – ${formatDate(u.ends_on)}`}
                />
              ))
            )}
          </Card>
        </>
      )}
    </Screen>
  );
}

function ResultRow({ result, studentId }: { result: PublishedResultBrief; studentId: string }) {
  return (
    <ListRow
      title={result.examination_name}
      subtitle={`${result.exam_type_name} · Semester ${result.semester_number} · ${result.total_obtained}/${result.total_max}`}
      right={
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <T variant="label">{percent(result.percentage)}</T>
          <Badge
            label={result.result === 'pass' ? 'Pass' : 'Fail'}
            tone={result.result === 'pass' ? 'success' : 'danger'}
          />
        </View>
      }
      onPress={() =>
        router.push({
          pathname: '/result/[student]/[exam]',
          params: { student: studentId, exam: result.examination_id },
        })
      }
    />
  );
}

export function ResultDetail({ studentId, examId }: { studentId: string; examId: string }) {
  const q = useQuery({
    queryKey: ['portal', 'result', studentId, examId],
    queryFn: ({ signal }) => api().exams.portal.exam(studentId, examId, signal),
  });
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isPending ? (
        <LoadingCards label="Loading result" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <Header title={q.data.examination_name} subtitle={q.data.student.full_name} />
          <Row style={{ gap: 12 }}>
            <Stat label="Percentage" value={percent(q.data.percentage)} tone="brand" />
            <Stat
              label="Result"
              value={q.data.result === 'pass' ? 'Pass' : 'Fail'}
              detail={q.data.grade ? `Grade ${q.data.grade}` : undefined}
              tone={q.data.result === 'pass' ? 'success' : 'danger'}
            />
          </Row>
          <Card title="Subjects" icon="book-outline">
            {q.data.detail.subjects.map((s, i) => (
              <View key={s.examination_subject_id}>
                {i ? <Divider /> : null}
                <Row style={{ justifyContent: 'space-between', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <T variant="body">{s.subject_name}</T>
                    <T variant="small">
                      {s.absent
                        ? 'Absent'
                        : `Internal ${s.internal_marks ?? '–'} · External ${s.external_marks ?? '–'}`}
                    </T>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <T variant="label">{s.total}</T>
                    <Badge
                      label={s.passed ? 'Pass' : 'Fail'}
                      tone={s.passed ? 'success' : 'danger'}
                    />
                  </View>
                </Row>
              </View>
            ))}
          </Card>
          <T variant="small">Published {formatDateTime(q.data.result_published_at)}</T>
        </>
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ fees

const FEE_STATUS: Record<string, { label: string; tone: Tone }> = {
  paid: { label: 'Paid', tone: 'success' },
  partial: { label: 'Part paid', tone: 'warning' },
  unpaid: { label: 'Unpaid', tone: 'neutral' },
  overdue: { label: 'Overdue', tone: 'danger' },
  waived: { label: 'Waived', tone: 'info' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

const CATEGORY_WORD: Partial<Record<FeeCategory, string>> = {
  tuition: 'Tuition',
  exam: 'Examination',
  laboratory: 'Laboratory',
  development: 'Development',
  library: 'Library',
  hostel: 'Hostel',
  transport: 'Transport',
  other: 'Other',
};

const PAYMENT_TONE: Record<PortalPaymentStatus, Tone> = {
  paid: 'success',
  pending: 'warning',
  failed: 'danger',
  refunded: 'neutral',
};

export function FamilyFees() {
  const { selectedId } = useStudent();
  const data = useStudentData();
  const fees = data.student?.fees;
  const t = STRINGS.fees;
  // The full fee view: breakdown by category and every payment (S-35, S-37).
  const full = useQuery({
    queryKey: ['portal', 'fees', selectedId],
    queryFn: ({ signal }) => api().fees.portal.student(selectedId!, signal),
    enabled: selectedId !== null && fees?.visibility === 'full',
  });
  const view = full.data?.visibility === 'full' ? full.data : null;
  const refresh = () => {
    data.refresh();
    void full.refetch();
  };
  return (
    <Screen edges={[]} refreshing={data.refreshing} onRefresh={refresh}>
      {data.student ? <T variant="muted">{data.student.profile.full_name}</T> : null}
      <StudentPicker />
      {data.state !== 'ready' || !fees ? (
        <Gate {...data} label="Loading fees" />
      ) : fees.visibility === 'hidden' ? (
        <StatusNote
          title="Fee details are not shown in the app"
          detail="Your college shares fee details at the office. Contact the accounts office for your balance."
        />
      ) : (
        <>
          {'balance' in fees.summary ? (
            <Row style={{ gap: 12 }}>
              <Stat
                label="Balance"
                value={formatMoney(fees.summary.balance)}
                tone={fees.summary.overdue_count ? 'danger' : 'brand'}
                icon="wallet-outline"
              />
              <Stat
                label="Paid"
                value={formatMoney(fees.summary.paid)}
                tone="success"
                icon="checkmark-circle-outline"
              />
            </Row>
          ) : (
            <StatusNote
              title={
                fees.summary.all_paid
                  ? 'All fees are paid'
                  : `${fees.summary.overdue_count} overdue`
              }
              detail={
                fees.summary.next_due_date
                  ? `Next due ${formatDate(fees.summary.next_due_date)}`
                  : undefined
              }
              tone={fees.summary.overdue_count ? 'danger' : 'success'}
            />
          )}
          <StatusNote
            icon="card-outline"
            title="Online payment is not available yet"
            detail="Pay at the college office or by the methods it accepts. Payments recorded by the office appear here with a receipt."
          />
          <Card title="To pay" icon="receipt-outline">
            {fees.pending.length === 0 ? (
              <T variant="muted">Nothing pending.</T>
            ) : (
              fees.pending.map((f) => (
                <ListRow
                  key={f.id}
                  title={f.name}
                  subtitle={`${sentence(f.category)} · due ${formatDate(f.due_date)}`}
                  right={
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      {f.balance !== undefined ? (
                        <T variant="label">{formatMoney(f.balance)}</T>
                      ) : null}
                      <Badge
                        {...(FEE_STATUS[f.display_status] ?? {
                          label: sentence(f.display_status),
                          tone: 'neutral' as Tone,
                        })}
                      />
                    </View>
                  }
                />
              ))
            )}
          </Card>
          {view?.by_category?.length ? (
            <Card title={t.breakdown} icon="pie-chart-outline">
              {view.by_category.map((g) => (
                <ListRow
                  key={g.category}
                  title={CATEGORY_WORD[g.category] ?? sentence(g.category)}
                  subtitle={`${t.total} ${formatMoney(g.total)} · ${t.paid} ${formatMoney(g.paid)}`}
                  right={<T variant="label">{formatMoney(g.balance)}</T>}
                  accessibilityLabel={`${CATEGORY_WORD[g.category] ?? g.category}: ${t.total} ${formatMoney(g.total)}, ${t.paid} ${formatMoney(g.paid)}, ${t.outstanding} ${formatMoney(g.balance)}`}
                />
              ))}
            </Card>
          ) : null}
          <Card title="Payment history" icon="checkmark-done-outline">
            {full.isPending && fees.visibility === 'full' ? (
              <LoadingCards label="Loading payments" count={1} />
            ) : !view || view.payments.length === 0 ? (
              <T variant="muted">No payments recorded yet.</T>
            ) : (
              view.payments.map((p) => {
                const word = p.payment_status ?? 'paid';
                const canOpen = p.has_receipt ?? word === 'paid';
                return (
                  <ListRow
                    key={p.id}
                    title={`${formatMoney(p.amount)} · ${p.fee_name}`}
                    subtitle={[
                      formatDate(p.paid_at),
                      sentence(p.method),
                      p.reference_no ? `Ref. ${p.reference_no}` : `Receipt ${p.receipt_no}`,
                      canOpen ? '' : t.noReceipt,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    right={<Badge label={t.paymentStatus[word]} tone={PAYMENT_TONE[word]} />}
                    onPress={
                      canOpen
                        ? () =>
                            router.push({
                              pathname: '/receipt/[id]',
                              params: { id: p.id, no: p.receipt_no },
                            })
                        : undefined
                    }
                    accessibilityLabel={`Payment of ${formatMoney(p.amount)} for ${p.fee_name}, ${t.paymentStatus[word]}.${canOpen ? ' Open the receipt' : ` ${t.paymentStatusHint[word]}`}`}
                  />
                );
              })
            )}
          </Card>
        </>
      )}
    </Screen>
  );
}
