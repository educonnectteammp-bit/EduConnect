/** Parent and student screens: the same data and rules as the web portal (Phase 9). */
import type { DashboardStudent, PublishedResultBrief } from '@educonnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, ScrollView, View } from 'react-native';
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
  return (
    <Screen refreshing={data.refreshing} onRefresh={data.refresh}>
      <Header title={`Hello, ${first}`} subtitle={user?.institution?.name ?? 'EduConnect'} />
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
              detail={`Required ${student.attendance.threshold}%`}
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
            <ListRow title="All notices and events" onPress={() => router.push('/notices')} />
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
      onPress={() => router.navigate('/fees')}
    />
  );
}

// ------------------------------------------------------------------ attendance

const STATUS: Record<string, { label: string; tone: Tone }> = {
  present: { label: 'Present', tone: 'success' },
  absent: { label: 'Absent', tone: 'danger' },
  approved_leave: { label: 'Approved leave', tone: 'info' },
};

export function FamilyAttendance() {
  const data = useStudentData();
  const a = data.student?.attendance;
  return (
    <Screen refreshing={data.refreshing} onRefresh={data.refresh}>
      <Header title="Attendance" subtitle={data.student?.profile.full_name} />
      <StudentPicker />
      {data.state !== 'ready' || !a ? (
        <Gate {...data} label="Loading attendance" />
      ) : !a.overall ? (
        <EmptyState
          icon="calendar-outline"
          title="No attendance recorded yet"
          detail="Lectures appear here once teachers mark them."
        />
      ) : (
        <>
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <T variant="number">{percent(a.overall.percentage)}</T>
              <Badge
                label={a.is_short ? 'Below required' : 'On track'}
                tone={a.is_short ? 'danger' : 'success'}
              />
            </Row>
            <Meter
              value={a.overall.percentage}
              target={a.threshold}
              label={`Overall attendance ${percent(a.overall.percentage)}, required ${a.threshold}%`}
              tone={a.is_short ? 'danger' : undefined}
            />
            <T variant="small">
              {a.overall.attended} of {a.overall.counted} lectures · required {a.threshold}%
            </T>
          </Card>
          {a.short_subjects.length ? (
            <StatusNote
              tone="warning"
              icon="warning-outline"
              title="Below the required attendance in"
              detail={a.short_subjects
                .map((s) => `${s.name} (${percent(s.percentage)})`)
                .join(', ')}
            />
          ) : null}
          <Card title="Subject-wise" icon="book-outline">
            {a.subjects.map((s, i) => (
              <View key={s.id} style={{ gap: 6 }}>
                {i ? <Divider /> : null}
                <Row style={{ justifyContent: 'space-between', gap: 8 }}>
                  <T variant="body" style={{ flex: 1 }}>
                    {s.name}
                  </T>
                  <T variant="label" color={s.is_short ? undefined : undefined}>
                    {percent(s.percentage)}
                  </T>
                </Row>
                <Meter
                  value={s.percentage}
                  target={a.threshold}
                  label={`${s.name} ${percent(s.percentage)}`}
                  tone={s.is_short ? 'danger' : undefined}
                />
                <T variant="small">
                  {s.attended} of {s.counted} lectures
                </T>
              </View>
            ))}
          </Card>
          <Card title="Recent lectures" icon="time-outline">
            {a.recent.length === 0 ? (
              <T variant="muted">No recent lectures.</T>
            ) : (
              a.recent
                .slice(0, 15)
                .map((e) => (
                  <ListRow
                    key={`${e.session_id}`}
                    title={`${e.subject_code} · Period ${e.period_no}`}
                    subtitle={formatDate(e.session_date)}
                    right={
                      <Badge
                        label={STATUS[e.status]?.label ?? sentence(e.status)}
                        tone={STATUS[e.status]?.tone ?? 'neutral'}
                      />
                    }
                  />
                ))
            )}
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
            {results.data.results.length === 0 ? (
              <EmptyState
                icon="ribbon-outline"
                title="No results published yet"
                detail="Results appear here when the college publishes them."
              />
            ) : (
              results.data.results.map((r) => (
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

export function FamilyFees() {
  const data = useStudentData();
  const fees = data.student?.fees;
  return (
    <Screen refreshing={data.refreshing} onRefresh={data.refresh}>
      <Header title="Fees" subtitle={data.student?.profile.full_name} />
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
          <Card title="Recent payments" icon="checkmark-done-outline">
            {fees.recent_payments.length === 0 ? (
              <T variant="muted">No payments recorded yet.</T>
            ) : (
              fees.recent_payments.map((p) => (
                <ListRow
                  key={p.id}
                  title={`${formatMoney(p.amount)} · ${p.fee_name}`}
                  subtitle={`Receipt ${p.receipt_no} · ${formatDate(p.paid_at)} · ${sentence(p.method)}`}
                  right={
                    p.status !== 'verified' ? (
                      <Badge label={sentence(p.status)} tone="warning" />
                    ) : null
                  }
                  onPress={() =>
                    router.push({
                      pathname: '/receipt/[id]',
                      params: { id: p.id, no: p.receipt_no },
                    })
                  }
                  accessibilityLabel={`Payment of ${formatMoney(p.amount)} for ${p.fee_name}, receipt ${p.receipt_no}. Open the receipt`}
                />
              ))
            )}
          </Card>
        </>
      )}
    </Screen>
  );
}
