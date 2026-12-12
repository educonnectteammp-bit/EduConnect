/**
 * Teacher screens (ADR-052): dashboard and attendance for assigned classes. Marks entry,
 * reports and everything else stay on the staff dashboard on the web.
 */
import type {
  AttendanceClassOption,
  AttendanceStatus,
  RecordInput,
  RollStudent,
} from '@educonnect/api-client';
import { ApiClientError } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import {
  Badge,
  Button,
  Card,
  Divider,
  EmptyState,
  ErrorState,
  Field,
  Header,
  ListRow,
  LoadingCards,
  Row,
  Screen,
  Stat,
  StatusNote,
  T,
  toneColors,
  useToast,
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage, formatDate, formatDateTime, percent, today } from '@/lib/format';
import { useTheme } from '@/lib/theme';

export function TeacherHome() {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ['teacher', 'dashboard'],
    queryFn: ({ signal }) => api().teacher.dashboard(signal),
  });
  const d = q.data;
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Header
        title={`Hello, ${user?.full_name.split(' ')[0] ?? ''}`}
        subtitle={user?.institution?.name ?? 'EduConnect'}
      />
      {q.isPending ? (
        <LoadingCards label="Loading your dashboard" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : !d ? null : (
        <>
          <Row style={{ gap: 12 }}>
            <Stat
              icon="checkbox-outline"
              label="Classes marked today"
              value={`${d.counts.classes_marked} / ${d.counts.classes_today}`}
              tone={d.counts.classes_marked < d.counts.classes_today ? 'warning' : 'success'}
              onPress={() => router.navigate('/attendance')}
            />
            <Stat
              icon="alert-circle-outline"
              label="Short attendance"
              value={String(d.counts.short_students)}
              detail={`Below ${d.policy.threshold}%`}
              tone={d.counts.short_students ? 'danger' : 'neutral'}
            />
          </Row>
          <Card title="Today's classes" icon="today-outline">
            {d.todays_classes.length === 0 ? (
              <T variant="muted">No classes on your timetable today.</T>
            ) : (
              d.todays_classes.map((c) => (
                <ListRow
                  key={c.id}
                  title={`${c.subject_name ?? 'Class teacher'} · ${c.division_code}`}
                  subtitle={`${c.course_code} · Semester ${c.semester_number} · ${c.student_count} students`}
                  right={
                    <Badge
                      label={
                        c.status === 'marked'
                          ? 'Marked'
                          : c.status === 'cancelled'
                            ? 'Cancelled'
                            : 'Not marked'
                      }
                      tone={
                        c.status === 'marked'
                          ? 'success'
                          : c.status === 'cancelled'
                            ? 'neutral'
                            : 'warning'
                      }
                    />
                  }
                  onPress={
                    c.subject_id
                      ? () =>
                          router.navigate({
                            pathname: '/attendance',
                            params: { division: c.division_id, subject: c.subject_id! },
                          })
                      : undefined
                  }
                />
              ))
            )}
          </Card>
          <Card title="Students below the requirement" icon="people-outline">
            {d.shortages.length === 0 ? (
              <T variant="muted">Nobody in your classes is below {d.policy.threshold}%.</T>
            ) : (
              d.shortages
                .slice(0, 8)
                .map((s) => (
                  <ListRow
                    key={`${s.student_id}-${s.subject_id ?? 'all'}`}
                    title={s.full_name ?? s.enrollment_no ?? 'Student'}
                    subtitle={`${s.division_code}${s.subject_code ? ` · ${s.subject_code}` : ' · overall'} · ${s.attended}/${s.counted}`}
                    right={<Badge label={percent(s.percentage)} tone="danger" />}
                  />
                ))
            )}
          </Card>
          <Card title="Notices for staff" icon="megaphone-outline">
            {d.announcements.length === 0 ? (
              <T variant="muted">No notices right now.</T>
            ) : (
              d.announcements
                .slice(0, 4)
                .map((a) => (
                  <ListRow
                    key={a.id}
                    title={a.title}
                    subtitle={formatDate(a.published_at)}
                    onPress={() => router.push({ pathname: '/notices/[id]', params: { id: a.id } })}
                  />
                ))
            )}
          </Card>
          <StatusNote
            icon="desktop-outline"
            title="Marks entry and reports are on the web"
            detail="Use the staff dashboard on a computer for examination marks, reports and corrections older than the edit window."
          />
        </>
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ attendance

const STATUSES: { value: AttendanceStatus; label: string; tone: Tone }[] = [
  { value: 'present', label: 'P', tone: 'success' },
  { value: 'absent', label: 'A', tone: 'danger' },
  { value: 'approved_leave', label: 'L', tone: 'info' },
];
const STATUS_NAME: Record<AttendanceStatus, string> = {
  present: 'Present',
  absent: 'Absent',
  approved_leave: 'Approved leave',
};

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function Chips<V extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V | null;
  options: { value: V; label: string }[];
  onChange(v: V): void;
}) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T variant="label">{label}</T>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={String(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${label}: ${o.label}`}
              onPress={() => onChange(o.value)}
              style={{
                minHeight: 44,
                minWidth: 44,
                paddingHorizontal: 14,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: on ? c.primary : c.subtle,
              }}
            >
              <T variant="label" color={on ? c['on-primary'] : c['ink-muted']}>
                {o.label}
              </T>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export function TeacherAttendance({ division, subject }: { division?: string; subject?: string }) {
  const options = useQuery({
    queryKey: ['attendance', 'options'],
    queryFn: ({ signal }) => api().attendance.options(signal),
  });
  const classes = useMemo(
    () => (options.data?.classes ?? []).filter((c) => c.is_current),
    [options.data],
  );
  // A class picked here wins until the screen is opened for another class (dashboard tap).
  const paramKey = division && subject ? `${division}:${subject}` : null;
  const [pick, setPick] = useState<{ param: string | null; key: string } | null>(null);
  const classKey = pick && pick.param === paramKey ? pick.key : paramKey;
  const setClassKey = (key: string) => setPick({ param: paramKey, key });
  const [date, setDate] = useState<string | null>(null);
  const [period, setPeriod] = useState(1);

  const keyOf = (c: AttendanceClassOption) => `${c.division_id}:${c.subject_id}`;
  const chosen = classes.find((c) => keyOf(c) === classKey) ?? classes[0] ?? null;
  const day = date ?? options.data?.today ?? today();

  return (
    <Screen refreshing={options.isRefetching} onRefresh={() => void options.refetch()}>
      <Header title="Attendance" subtitle="Your assigned classes" />
      {options.isPending ? (
        <LoadingCards label="Loading your classes" />
      ) : options.error ? (
        <ErrorState message={errorMessage(options.error)} onRetry={() => void options.refetch()} />
      ) : classes.length === 0 || !chosen ? (
        <EmptyState
          icon="school-outline"
          title="No classes assigned"
          detail="Ask the college office to assign your subjects for this year."
        />
      ) : (
        <>
          <Card>
            <Chips<string>
              label="Class"
              value={keyOf(chosen)}
              options={classes.map((c) => ({
                value: keyOf(c),
                label: `${c.subject_code} · ${c.division_code}`,
              }))}
              onChange={setClassKey}
            />
            <T variant="small">
              {chosen.subject_name} · {chosen.course_name} · Semester {chosen.semester_number}
            </T>
            <Divider />
            <T variant="label">Date</T>
            <Row style={{ gap: 8, justifyContent: 'space-between' }}>
              <Button
                label="Previous day"
                variant="secondary"
                icon="chevron-back"
                onPress={() => setDate(shiftDate(day, -1))}
              />
              <T variant="heading" accessibilityLiveRegion="polite">
                {formatDate(day)}
              </T>
              <Button
                label="Next day"
                variant="secondary"
                icon="chevron-forward"
                disabled={day >= (options.data?.today ?? today())}
                onPress={() => setDate(shiftDate(day, 1))}
              />
            </Row>
            <Divider />
            <Chips<number>
              label="Period"
              value={period}
              options={Array.from({ length: options.data?.periods_per_day ?? 8 }, (_, i) => ({
                value: i + 1,
                label: String(i + 1),
              }))}
              onChange={setPeriod}
            />
          </Card>
          <Sheet
            key={`${keyOf(chosen)}|${day}|${period}`}
            option={chosen}
            date={day}
            period={period}
          />
        </>
      )}
    </Screen>
  );
}

function Sheet({
  option,
  date,
  period,
}: {
  option: AttendanceClassOption;
  date: string;
  period: number;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { c } = useTheme();
  const query = { division_id: option.division_id, subject_id: option.subject_id, date, period };
  const sheet = useQuery({
    queryKey: ['attendance', 'sheet', query],
    queryFn: ({ signal }) => api().attendance.sheet(query, signal),
  });
  // Only the teacher's changes are state; everything else comes from the saved sheet.
  const [overrides, setOverrides] = useState<Record<string, AttendanceStatus>>({});
  const [reason, setReason] = useState('');
  const [correcting, setCorrecting] = useState(false);

  const data = sheet.data;
  const roll: RollStudent[] = !data
    ? []
    : data.exists
      ? [...data.session.records, ...data.session.unrecorded_students]
      : data.students;
  const saved: Record<string, AttendanceStatus> = useMemo(() => {
    const out: Record<string, AttendanceStatus> = {};
    if (data?.exists) for (const r of data.session.records) out[r.student_id] = r.status;
    return out;
  }, [data]);
  const marks: Record<string, AttendanceStatus> = {};
  for (const s of roll)
    marks[s.student_id] = overrides[s.student_id] ?? saved[s.student_id] ?? 'present';
  const editing = !data?.exists || correcting;
  const setEditing = setCorrecting;
  const setMark = (id: string, status: AttendanceStatus) =>
    setOverrides((o) => ({ ...o, [id]: status }));

  const rights = data ? (data.exists ? data.session.rights : data.rights) : null;
  const changed = roll.filter((s) => saved[s.student_id] !== marks[s.student_id]);

  const save = useMutation({
    mutationFn: async () => {
      if (!data) throw new Error('No sheet');
      if (data.exists) {
        const records: RecordInput[] = changed.map((s) => ({
          student_id: s.student_id,
          status: marks[s.student_id]!,
        }));
        return api().attendance.updateSession(data.session.id, {
          records,
          reason: rights?.reason_required ? reason.trim() : reason.trim() || null,
        });
      }
      const records: RecordInput[] = roll.map((s) => ({
        student_id: s.student_id,
        status: marks[s.student_id] ?? 'present',
      }));
      return api().attendance.createSession({
        division_id: option.division_id,
        subject_id: option.subject_id,
        session_date: date,
        period_no: period,
        records,
      });
    },
    onSuccess: async () => {
      toast(data?.exists ? 'Attendance corrected' : 'Attendance submitted');
      setReason('');
      setOverrides({});
      setCorrecting(false);
      await queryClient.invalidateQueries({ queryKey: ['attendance', 'sheet'] });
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

  if (sheet.isPending) return <LoadingCards label="Loading the class list" />;
  if (sheet.error)
    return <ErrorState message={errorMessage(sheet.error)} onRetry={() => void sheet.refetch()} />;
  if (!data || !rights) return null;

  if (data.exists && data.session.status === 'cancelled') {
    return (
      <StatusNote
        tone="neutral"
        icon="close-circle-outline"
        title="This lecture was cancelled"
        detail={data.session.cancel_reason ?? undefined}
      />
    );
  }
  if (roll.length === 0) {
    return <EmptyState icon="people-outline" title="No students in this division" />;
  }

  const counts = { present: 0, absent: 0, approved_leave: 0 } as Record<AttendanceStatus, number>;
  for (const s of roll) counts[marks[s.student_id] ?? 'present']++;
  const reasonMissing =
    data.exists && rights.reason_required && changed.length > 0 && !reason.trim();

  return (
    <>
      {data.exists ? (
        <StatusNote
          tone="success"
          icon="checkmark-circle-outline"
          title={`Submitted ${formatDateTime(data.session.submitted_at)}${data.session.created_by_name ? ` by ${data.session.created_by_name}` : ''}`}
          detail={
            rights.can_edit
              ? rights.deadline
                ? `Corrections allowed until ${formatDateTime(rights.deadline)}.`
                : 'Corrections allowed.'
              : (rights.message ?? 'This lecture can no longer be corrected from the app.')
          }
        />
      ) : !rights.can_edit ? (
        <StatusNote
          tone="warning"
          title="Attendance cannot be taken for this lecture"
          detail={rights.message ?? undefined}
        />
      ) : null}
      <Card
        title={`${roll.length} students`}
        icon="people-outline"
        action={
          data.exists && rights.can_edit && !editing ? (
            <Button
              label="Correct"
              variant="ghost"
              icon="create-outline"
              onPress={() => setEditing(true)}
            />
          ) : null
        }
      >
        <T variant="small" accessibilityLiveRegion="polite">
          Present {counts.present} · Absent {counts.absent} · Leave {counts.approved_leave}
        </T>
        {editing && !data.exists ? (
          <Row style={{ gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button
                label="All present"
                variant="secondary"
                onPress={() =>
                  setOverrides(
                    Object.fromEntries(
                      roll.map((s) => [s.student_id, 'present' as AttendanceStatus]),
                    ),
                  )
                }
              />
            </View>
          </Row>
        ) : null}
        {roll
          .slice()
          .sort((a, b) => (a.roll_no ?? 9999) - (b.roll_no ?? 9999))
          .map((s) => {
            const current = marks[s.student_id] ?? 'present';
            return (
              <View
                key={s.student_id}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56 }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T variant="body" numberOfLines={1}>
                    {s.roll_no ? `${s.roll_no}. ` : ''}
                    {s.full_name}
                  </T>
                  <T variant="small">{s.enrollment_no}</T>
                </View>
                {editing && rights.can_edit ? (
                  <View
                    accessibilityRole="radiogroup"
                    accessibilityLabel={`Attendance for ${s.full_name}`}
                    style={{ flexDirection: 'row', gap: 6 }}
                  >
                    {STATUSES.map((o) => {
                      const on = current === o.value;
                      const tone = toneColors(c, o.tone);
                      return (
                        <Pressable
                          key={o.value}
                          accessibilityRole="radio"
                          accessibilityLabel={STATUS_NAME[o.value]}
                          accessibilityState={{ checked: on }}
                          onPress={() => setMark(s.student_id, o.value)}
                          style={{
                            width: 44,
                            height: 44,
                            borderRadius: 10,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderWidth: 1,
                            borderColor: on ? tone.fg : c.line,
                            backgroundColor: on ? tone.bg : c.surface,
                          }}
                        >
                          <T variant="label" color={on ? tone.fg : c['ink-muted']}>
                            {o.label}
                          </T>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : (
                  <Badge
                    label={STATUS_NAME[current]}
                    tone={STATUSES.find((o) => o.value === current)!.tone}
                  />
                )}
              </View>
            );
          })}
      </Card>
      {editing && rights.can_edit ? (
        <>
          {data.exists ? (
            <Field
              label={
                rights.reason_required
                  ? 'Reason for the correction (required)'
                  : 'Reason for the correction'
              }
              value={reason}
              onChangeText={setReason}
              maxLength={500}
              error={reasonMissing ? 'Give a reason to save the correction.' : null}
            />
          ) : null}
          <Button
            label={
              data.exists
                ? `Save ${changed.length} correction${changed.length === 1 ? '' : 's'}`
                : 'Submit attendance'
            }
            icon="checkmark"
            busy={save.isPending}
            disabled={(data.exists && changed.length === 0) || reasonMissing}
            onPress={() => save.mutate()}
          />
          {data.exists ? (
            <Button
              label="Cancel correction"
              variant="ghost"
              onPress={() => {
                setOverrides({});
                setEditing(false);
              }}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}
