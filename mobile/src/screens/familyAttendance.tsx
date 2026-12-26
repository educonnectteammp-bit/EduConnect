/** A student's attendance: the figures, subjects, calendar and history of the website. */
import { STRINGS, type StudentAttendanceEntry } from '@educonnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { AttendanceBadge, AttendanceRing } from '@/components/charts';
import { Icon } from '@/components/Icon';
import {
  Badge,
  Button,
  Callout,
  Card,
  Cards,
  DateField,
  ErrorState,
  FilterBar,
  IconTile,
  LoadingCards,
  MiniStats,
  MonthStepper,
  Page,
  Pair,
  PanelEmpty,
  PanelList,
  PanelRow,
  RecordRow,
  Row,
  SelectField,
  ShowMore,
  StatCard,
  StatGrid,
  T,
  WEEKDAYS,
  monthLabel,
  monthWeeks,
  toneColors,
  type IconName,
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage, formatDate, formatDateTime, sentence } from '@/lib/format';
import { useStudent } from '@/lib/student';
import { useTheme } from '@/lib/theme';
import { Gate, StudentSwitcher, useStudentData } from './family';
import { SubjectLine } from './familyHome';

const STATUS: Record<string, { label: string; tone: Tone }> = {
  present: { label: 'Present', tone: 'success' },
  absent: { label: 'Absent', tone: 'danger' },
  approved_leave: { label: 'Approved leave', tone: 'info' },
};

const EVENT_LABEL: Record<string, string> = {
  crossed_below: 'Fell below the required attendance',
  reminder: 'Still below the required attendance',
  recovered: 'Back above the required attendance',
};

/** Lectures shown at first, and added by each "Show more". */
const STEP = 20;

/** "2026-12", `offset` months before the given day. */
function monthBefore(today: string, offset: number): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 - offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function FamilyAttendance() {
  const { user } = useAuth();
  const { selectedId } = useStudent();
  const data = useStudentData();
  const t = STRINGS.attendance;
  const own = user?.role === 'STUDENT';
  const [semester, setSemester] = useState('');
  const [month, setMonth] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [status, setStatus] = useState('');
  const [shown, setShown] = useState(STEP);
  const badRange = Boolean(from && to && from > to);
  const range = badRange ? {} : { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const report = useQuery({
    queryKey: ['portal', 'attendance', selectedId, semester, range.from, range.to],
    queryFn: ({ signal }) =>
      api().attendance.reports.student(
        selectedId!,
        { ...(semester ? { semester_id: semester } : {}), ...range },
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
  const name = r?.student.full_name ?? data.student?.profile.full_name;
  const threshold = r?.policy.threshold ?? 75;
  const current = r?.semesters.find((s) => s.id === r.semester_id);
  const overall = r?.overall;
  const short = (r?.subjects ?? []).filter((s) => s.is_short);
  const today = r?.today ?? new Date().toISOString().slice(0, 10);
  const history = (r?.history ?? []).filter(
    (h) => (!subject || h.subject_code === subject) && (!status || h.status === status),
  );
  const pickMonth = (value: string) => {
    setMonth(value);
    if (!value) {
      setFrom('');
      setTo('');
      return;
    }
    const [y, m] = value.split('-').map(Number) as [number, number];
    setFrom(`${value}-01`);
    setTo(`${value}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`);
  };
  return (
    <Page
      crumbs={[{ label: 'Attendance' }, ...(name ? [{ label: name }] : [])]}
      title={own ? t.title : name ? t.titleFor(name) : 'Attendance'}
      description={
        !r
          ? undefined
          : current
            ? `${current.course_code} semester ${current.number} (${current.academic_year}), division ${current.division_code}. Required attendance: ${threshold}%.`
            : 'No enrollment found.'
      }
      refreshing={report.isRefetching}
      onRefresh={refresh}
    >
      {r && r.semesters.length > 1 ? (
        <SelectField
          label="Semester"
          value={r.semester_id ?? ''}
          onChange={setSemester}
          options={r.semesters.map((s) => ({
            value: s.id,
            label: `Semester ${s.number} · ${s.academic_year}`,
          }))}
        />
      ) : null}
      <StudentSwitcher />
      {data.state !== 'ready' ? (
        <Gate {...data} what="attendance" />
      ) : report.isPending ? (
        <LoadingCards label="Loading attendance" />
      ) : report.error || !r ? (
        <ErrorState
          title="We couldn't load attendance"
          message={errorMessage(report.error)}
          onRetry={refresh}
        />
      ) : (
        <>
          {short.length || overall?.is_short ? (
            <Callout
              tone="danger"
              title={own ? t.belowLimit : t.belowLimitFor(r.student.full_name)}
              detail={[
                t.currentAndRequired(overall?.percentage ?? null, threshold),
                short.length
                  ? t.subjectsBelow(short.map((s) => `${s.code} (${s.percentage}%)`).join(', '))
                  : '',
                t.guidance,
              ]
                .filter(Boolean)
                .join('\n')}
            />
          ) : null}
          {r.days?.working ? (
            <StatGrid>
              <StatCard
                label={t.workingDays}
                value={String(r.days.working)}
                icon="calendar-days"
                tone="brand"
              />
              <StatCard
                label={t.presentDays}
                value={String(r.days.present)}
                icon="calendar-check"
                tone="success"
              />
              <StatCard
                label={t.absentDays}
                value={String(r.days.absent)}
                icon="calendar-x"
                tone="danger"
              />
              <StatCard
                label={t.leaveDays}
                value={String(r.days.leave)}
                icon="calendar-clock"
                tone="info"
              />
            </StatGrid>
          ) : null}
          <Cards>
            <Card title="Overall" icon="gauge" tone="success">
              {overall && overall.counted > 0 ? (
                <>
                  <View style={{ alignItems: 'center', gap: 12 }}>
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
                    <T variant="muted">
                      {overall.attended} of {overall.counted} lectures attended
                    </T>
                  </View>
                  <MiniStats
                    items={[
                      { label: 'Present', value: overall.present, tone: 'success' },
                      { label: 'Absent', value: overall.absent, tone: 'danger' },
                      { label: 'Leave', value: overall.approved_leave, tone: 'info' },
                    ]}
                  />
                </>
              ) : (
                <T variant="muted">No lectures marked yet.</T>
              )}
            </Card>
            <Card title="Subject-wise attendance" icon="book-open" flush>
              {r.subjects.length === 0 ? (
                <PanelEmpty>No subjects for this semester.</PanelEmpty>
              ) : (
                <PanelList label="Subject-wise attendance">
                  {r.subjects.map((s) => (
                    <View key={s.id} style={{ paddingHorizontal: 20, paddingVertical: 14 }}>
                      <SubjectLine
                        code={s.code}
                        name={s.name}
                        detail={
                          s.counted === 0
                            ? 'No lectures counted yet'
                            : `${s.attended}/${s.counted} · ${t.missed(s.absent)}`
                        }
                        problem={s.is_short ? `Below the required ${threshold}%` : undefined}
                        percentage={s.percentage}
                        threshold={threshold}
                        short={s.is_short}
                      />
                    </View>
                  ))}
                </PanelList>
              )}
            </Card>
            <AttendanceCalendar
              // A new semester or month starts at its own latest month.
              key={`${r.semester_id}-${range.from ?? ''}-${range.to ?? ''}`}
              history={r.history}
            />
            {r.alert_events.length ? (
              <Card
                title="Attendance alerts"
                description="Messages the college sent about this student's attendance."
                icon="bell-ring"
                tone="warning"
                flush
              >
                <PanelList>
                  {r.alert_events.map((e) => (
                    <PanelRow
                      key={e.id}
                      leading={
                        <IconTile
                          icon={e.event_type === 'recovered' ? 'trending-up' : 'trending-down'}
                          tone={e.event_type === 'recovered' ? 'success' : 'danger'}
                        />
                      }
                      title={EVENT_LABEL[e.event_type] ?? sentence(e.event_type)}
                      detail={`${e.subject_code ? e.subject_code : 'Overall'}${
                        e.condition.percentage != null ? ` · ${e.condition.percentage}%` : ''
                      } · ${formatDateTime(e.created_at)}`}
                    />
                  ))}
                </PanelList>
              </Card>
            ) : null}
            <Card title={t.howTitle} icon="calculator" tone="info">
              <View style={{ gap: 6 }}>
                {t.how(r.policy.leave_policy, threshold, r.policy.min_sessions).map((line) => (
                  <Bullet key={line}>{line}</Bullet>
                ))}
              </View>
            </Card>
            <Card
              title="Attendance history"
              description="Every lecture marked this semester."
              icon="list-checks"
              flush
            >
              <FilterBar>
                <SelectField
                  label={t.month}
                  value={month}
                  placeholder="Whole semester"
                  onChange={pickMonth}
                  options={[
                    { value: '', label: 'Whole semester' },
                    ...[0, 1, 2, 3, 4, 5].map((n) => {
                      const value = monthBefore(today, n);
                      return { value, label: monthLabel(value) };
                    }),
                  ]}
                />
                <Pair>
                  <DateField
                    label={t.from}
                    value={from}
                    max={today}
                    clearable
                    error={badRange ? t.badRange : null}
                    onChange={(value) => {
                      setMonth('');
                      setFrom(value);
                    }}
                  />
                  <DateField
                    label={t.to}
                    value={to}
                    clearable
                    onChange={(value) => {
                      setMonth('');
                      setTo(value);
                    }}
                  />
                </Pair>
                <Pair>
                  <SelectField
                    label="Subject"
                    value={subject}
                    onChange={setSubject}
                    options={[
                      { value: '', label: 'All subjects' },
                      ...r.subjects.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` })),
                    ]}
                  />
                  <SelectField
                    label="Status"
                    value={status}
                    onChange={setStatus}
                    options={[
                      { value: '', label: 'Any status' },
                      { value: 'absent', label: 'Absent' },
                      { value: 'present', label: 'Present' },
                      { value: 'approved_leave', label: 'Approved leave' },
                    ]}
                  />
                </Pair>
                {from || to ? (
                  <Button
                    label={t.clearDates}
                    variant="ghost"
                    block
                    onPress={() => pickMonth('')}
                  />
                ) : null}
              </FilterBar>
              {history.length === 0 ? (
                <View style={{ paddingTop: 12 }}>
                  <PanelEmpty>{t.noMatch}</PanelEmpty>
                </View>
              ) : (
                <>
                  <PanelList label="Attendance history">
                    {history.slice(0, shown).map((h) => (
                      <RecordRow
                        key={h.session_id}
                        title={formatDate(h.session_date)}
                        rows={[
                          { label: 'Period', value: String(h.period_no) },
                          {
                            label: 'Subject',
                            value: (
                              <T>
                                <T variant="label">{h.subject_code}</T>{' '}
                                <T variant="muted">{h.subject_name}</T>
                              </T>
                            ),
                          },
                          { label: 'Status', value: <HistoryStatus entry={h} /> },
                        ]}
                      />
                    ))}
                  </PanelList>
                  {history.length > shown ? (
                    <ShowMore
                      shown={shown}
                      total={history.length}
                      what="lectures"
                      onPress={() => setShown((n) => n + STEP)}
                    />
                  ) : null}
                </>
              )}
            </Card>
          </Cards>
        </>
      )}
    </Page>
  );
}

function HistoryStatus({ entry }: { entry: StudentAttendanceEntry }) {
  const status = STATUS[entry.status];
  return (
    <Row style={{ gap: 8 }}>
      {entry.session_status === 'cancelled' ? (
        <Badge label="Lecture cancelled" />
      ) : (
        <Badge
          dot
          label={status?.label ?? sentence(entry.status)}
          tone={status?.tone ?? 'neutral'}
        />
      )}
      {entry.corrections ? <T variant="small">corrected</T> : null}
    </Row>
  );
}

function Bullet({ children }: { children: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 10, paddingLeft: 6 }}>
      <View
        style={{
          width: 5,
          height: 5,
          borderRadius: 3,
          marginTop: 8,
          backgroundColor: c['ink-muted'],
        }}
      />
      <T variant="muted" style={{ flex: 1 }}>
        {children}
      </T>
    </View>
  );
}

// ------------------------------------------------------------------ calendar

type DayState = 'present' | 'absent' | 'leave';
interface Day {
  state: DayState;
  attended: number;
  lectures: number;
}

const DAY: Record<DayState, { label: string; icon: IconName; tone: Tone }> = {
  present: { label: 'Present', icon: 'check', tone: 'success' },
  absent: { label: 'Absent', icon: 'x', tone: 'danger' },
  leave: { label: 'On leave', icon: 'minus', tone: 'info' },
};

/**
 * The server's day rule (A-198): only lectures that took place count; a day with one
 * attended lecture is a present day, a day with only approved leave is a leave day.
 */
function byDay(history: StudentAttendanceEntry[]) {
  const days = new Map<string, Day>();
  for (const h of history) {
    if (!['submitted', 'locked'].includes(h.session_status)) continue;
    const day = days.get(h.session_date) ?? { state: 'leave', attended: 0, lectures: 0 };
    day.lectures += 1;
    if (h.status === 'present') day.attended += 1;
    if (day.attended > 0) day.state = 'present';
    else if (h.status === 'absent') day.state = 'absent';
    days.set(h.session_date, day);
  }
  return days;
}

/** Day-by-day attendance of one month, from the lectures in the history below it. */
function AttendanceCalendar({ history }: { history: StudentAttendanceEntry[] }) {
  const { c, radius } = useTheme();
  const days = useMemo(() => byDay(history), [history]);
  const months = useMemo(
    () => [...new Set([...days.keys()].map((d) => d.slice(0, 7)))].sort(),
    [days],
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const at = chosen && months.includes(chosen) ? months.indexOf(chosen) : months.length - 1;
  const month = months[at];
  if (!month) {
    return (
      <Card title="Day by day" icon="calendar-days" tone="accent" flush>
        <PanelEmpty>Days appear here once lectures are marked.</PanelEmpty>
      </Card>
    );
  }
  const inMonth = [...days].filter(([d]) => d.startsWith(month)).map(([, day]) => day.state);
  const earlier = months[at - 1];
  const later = months[at + 1];
  return (
    <Card title="Day by day" icon="calendar-days" tone="accent">
      <MonthStepper
        month={month}
        onEarlier={earlier ? () => setChosen(earlier) : undefined}
        onLater={later ? () => setChosen(later) : undefined}
      />
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', gap: 4 }}>
          {WEEKDAYS.map((day) => (
            <T
              key={day}
              variant="small"
              maxFontSizeMultiplier={1.2}
              style={{ flex: 1, textAlign: 'center', fontWeight: '500' }}
            >
              {day}
            </T>
          ))}
        </View>
        {monthWeeks(month).map((week, w) => (
          <View key={w} style={{ flexDirection: 'row', gap: 4 }}>
            {week.map((d, i) => {
              if (d === null) return <View key={i} style={{ flex: 1, height: 48 }} />;
              const date = `${month}-${String(d).padStart(2, '0')}`;
              const day = days.get(date);
              const look = day ? DAY[day.state] : null;
              const colours = look ? toneColors(c, look.tone) : null;
              return (
                <View
                  key={i}
                  accessible={Boolean(day)}
                  accessibilityLabel={
                    day && look
                      ? `${formatDate(date)}: ${look.label.toLowerCase()}, ${day.attended} of ${day.lectures} lecture${day.lectures === 1 ? '' : 's'} attended`
                      : undefined
                  }
                  style={{
                    flex: 1,
                    height: 48,
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 2,
                    borderRadius: radius.control,
                    backgroundColor: colours?.bg,
                  }}
                >
                  <T
                    maxFontSizeMultiplier={1.2}
                    color={colours?.fg ?? c['ink-faint']}
                    style={{ lineHeight: 18, fontWeight: look ? '600' : '400' }}
                  >
                    {d}
                  </T>
                  {look && colours ? <Icon name={look.icon} size={14} color={colours.fg} /> : null}
                </View>
              );
            })}
          </View>
        ))}
      </View>
      <Row style={{ columnGap: 20, rowGap: 8, marginTop: 4 }}>
        {(Object.keys(DAY) as DayState[]).map((state) => {
          const { label, icon, tone } = DAY[state];
          const colours = toneColors(c, tone);
          const count = inMonth.filter((s) => s === state).length;
          return (
            <View
              key={state}
              accessible
              accessibilityLabel={`${label}: ${count}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colours.bg,
                }}
              >
                <Icon name={icon} size={14} color={colours.fg} />
              </View>
              <T variant="muted">
                {label}: <T variant="strong">{String(count)}</T>
              </T>
            </View>
          );
        })}
      </Row>
    </Card>
  );
}
