/** Published results, upcoming examinations and progress, as on the website. */
import { STRINGS, type PublishedResultBrief } from '@educonnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { BarList } from '@/components/charts';
import {
  Badge,
  Callout,
  Card,
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingCards,
  Page,
  Pair,
  PanelEmpty,
  PanelList,
  RecordRow,
  SelectField,
  StatCard,
  StatGrid,
  T,
} from '@/components/ui';
import { api } from '@/lib/api';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import { RESULT, formatMarks, timeRange } from '@/lib/labels';
import { useStudent } from '@/lib/student';
import { useTheme } from '@/lib/theme';
import { Gate, StudentSwitcher, useStudentData } from './family';

const openResult = (student: string, exam: string) =>
  router.push({ pathname: '/result/[student]/[exam]', params: { student, exam } });

function Subject({ code, name }: { code: string; name: string }) {
  return (
    <T>
      <T variant="label">{code}</T> <T variant="muted">{name}</T>
    </T>
  );
}

function useProgress(studentId: string | null) {
  return useQuery({
    queryKey: ['portal', 'results', studentId, 'progress'],
    queryFn: ({ signal }) => api().exams.portal.progress(studentId!, signal),
    enabled: studentId !== null,
  });
}

export function FamilyResults() {
  const { selectedId } = useStudent();
  const data = useStudentData();
  const t = STRINGS.results;
  const results = useQuery({
    queryKey: ['portal', 'results', selectedId],
    queryFn: ({ signal }) => api().exams.portal.student(selectedId!, signal),
    enabled: selectedId !== null,
  });
  const progress = useProgress(selectedId);
  const refresh = () => {
    data.refresh();
    void results.refetch();
    void progress.refetch();
  };
  const [year, setYear] = useState('');
  const [semester, setSemester] = useState('');
  const [exam, setExam] = useState('');
  const all = results.data?.results ?? [];
  const years = [...new Set(all.map((x) => x.academic_year))];
  const semesters = [...new Set(all.map((x) => x.semester_number))].sort((a, b) => a - b);
  const shown = all.filter(
    (x) =>
      (!year || x.academic_year === year) &&
      (!semester || String(x.semester_number) === semester) &&
      (!exam || x.examination_id === exam),
  );
  const who = results.data?.student;
  return (
    <Page
      crumbs={[{ label: 'Results' }, ...(who ? [{ label: who.full_name }] : [])]}
      title={who ? `Results · ${who.full_name}` : 'Results'}
      description={
        who
          ? `Enrollment no. ${who.enrollment_no} · ${who.course_code}`
          : 'Examination timetables, published results with subject-wise marks, and academic progress.'
      }
      refreshing={results.isRefetching}
      onRefresh={refresh}
    >
      <StudentSwitcher />
      {data.state !== 'ready' ? (
        <Gate {...data} what="the results" />
      ) : results.isPending ? (
        <LoadingCards label="Loading results" />
      ) : results.error ? (
        <ErrorState
          title="We couldn't load the results"
          message={errorMessage(results.error)}
          onRetry={refresh}
        />
      ) : (
        <>
          <ProgressFigures studentId={selectedId!} latest={all[0]} />
          <View style={{ gap: 24 }}>
            {results.data.upcoming.length > 0 ? (
              <Card
                title="Upcoming examinations"
                description="The timetable set by the college. Marks appear only after the results are published."
                icon="calendar-clock"
                tone="accent"
                flush
              >
                {results.data.upcoming.map((u) => (
                  <View key={u.id}>
                    <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 }}>
                      <T variant="heading" style={{ fontSize: 16 }}>
                        {u.name}
                      </T>
                      <T variant="muted" style={{ marginTop: 2 }}>
                        {u.exam_type_name}
                        {u.starts_on
                          ? ` · ${formatDate(u.starts_on)}${
                              u.ends_on && u.ends_on !== u.starts_on
                                ? ` to ${formatDate(u.ends_on)}`
                                : ''
                            }`
                          : ''}
                      </T>
                      {u.description ? <T variant="muted">{u.description}</T> : null}
                    </View>
                    <PanelList label={`Timetable for ${u.name}`}>
                      {u.papers.map((p) => (
                        <RecordRow
                          key={p.subject_code}
                          title={p.exam_date ? formatDate(p.exam_date) : 'To be announced'}
                          rows={[
                            { label: 'Time', value: timeRange(p.start_time, p.end_time) || '–' },
                            {
                              label: 'Subject',
                              value: <Subject code={p.subject_code} name={p.subject_name} />,
                            },
                            { label: 'Maximum marks', value: formatMarks(p.max_marks) },
                            { label: 'Venue', value: p.venue ?? '–' },
                          ]}
                        />
                      ))}
                    </PanelList>
                  </View>
                ))}
              </Card>
            ) : null}
            <Card title="Published results" icon="list-checks" flush>
              {all.length > 1 ? (
                <FilterBar>
                  <Pair>
                    <SelectField
                      label={t.academicYear}
                      value={year}
                      onChange={setYear}
                      options={[
                        { value: '', label: t.allYears },
                        ...years.map((y) => ({ value: y, label: y })),
                      ]}
                    />
                    <SelectField
                      label={t.semester}
                      value={semester}
                      onChange={setSemester}
                      options={[
                        { value: '', label: t.allSemesters },
                        ...semesters.map((n) => ({ value: String(n), label: t.semesterN(n) })),
                      ]}
                    />
                  </Pair>
                  <SelectField
                    label={t.examination}
                    value={exam}
                    onChange={setExam}
                    options={[
                      { value: '', label: t.allExams },
                      ...all.map((x) => ({ value: x.examination_id, label: x.examination_name })),
                    ]}
                  />
                </FilterBar>
              ) : null}
              {all.length === 0 ? (
                <EmptyState
                  icon="award"
                  title="No results published yet"
                  detail="Results appear here, with a notification, when the college publishes them."
                />
              ) : shown.length === 0 ? (
                <PanelEmpty>{t.noMatch}</PanelEmpty>
              ) : (
                <PanelList label="Published results">
                  {shown.map((r) => (
                    <ResultRow key={r.examination_id} result={r} studentId={selectedId!} />
                  ))}
                </PanelList>
              )}
            </Card>
            <ProgressCard studentId={selectedId!} />
          </View>
        </>
      )}
    </Page>
  );
}

function ResultRow({ result: r, studentId }: { result: PublishedResultBrief; studentId: string }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${r.examination_name}, ${formatMarks(r.percentage)}%, ${RESULT[r.result].label}. Open the marks`}
      onPress={() => openResult(studentId, r.examination_id)}
      style={({ pressed }) => ({
        gap: 8,
        paddingHorizontal: 20,
        paddingVertical: 16,
        backgroundColor: pressed ? c.subtle : 'transparent',
      })}
    >
      <View>
        <T variant="label" color={c.brand[700]}>
          {r.examination_name}
        </T>
        <T variant="small">
          {r.exam_type_name} · Semester {r.semester_number} · {r.academic_year} ·{' '}
          {r.revised ? 'Revised' : 'Published'} {formatDate(r.published_at)}
        </T>
      </View>
      <Facts
        rows={[
          {
            label: 'Marks',
            value: `${formatMarks(r.total_obtained)} / ${formatMarks(r.total_max)}`,
          },
          { label: 'Percentage', value: `${formatMarks(r.percentage)}%` },
          { label: 'Grade', value: r.grade ?? '–' },
        ]}
      />
      <Badge dot {...RESULT[r.result]} />
    </Pressable>
  );
}

function Facts({ rows }: { rows: { label: string; value: string; bad?: boolean }[] }) {
  const { c } = useTheme();
  return (
    <>
      {rows.map((row) => (
        <View key={row.label} style={{ flexDirection: 'row', gap: 12 }}>
          <T variant="small" style={{ width: 118, lineHeight: 20 }}>
            {row.label}
          </T>
          <T color={row.bad ? c.danger : undefined}>{row.value}</T>
        </View>
      ))}
    </>
  );
}

/** The latest result and the progress so far, at the top of the page. */
function ProgressFigures({
  studentId,
  latest,
}: {
  studentId: string;
  latest?: PublishedResultBrief;
}) {
  const p = useProgress(studentId).data;
  if (!latest || !p || p.examinations.length === 0) return null;
  return (
    <StatGrid>
      <StatCard
        label="Latest result"
        value={`${formatMarks(latest.percentage)}%`}
        hint={`${latest.examination_name}${latest.grade ? ` · ${latest.grade}` : ''}`}
        icon="award"
        tone="brand"
        onPress={() => openResult(studentId, latest.examination_id)}
      />
      <StatCard
        label="Average percentage"
        value={p.average_percentage === null ? '–' : `${formatMarks(p.average_percentage)}%`}
        icon="trending-up"
        tone="accent"
      />
      <StatCard
        label="Examinations passed"
        value={String(p.passed_count)}
        icon="circle-check"
        tone="success"
      />
      <StatCard
        label="Examinations failed"
        value={String(p.failed_count)}
        icon="circle-x"
        tone={p.failed_count ? 'danger' : 'info'}
      />
    </StatGrid>
  );
}

function ProgressCard({ studentId }: { studentId: string }) {
  const { c } = useTheme();
  const progress = useProgress(studentId);
  if (progress.isPending) return <LoadingCards label="Loading progress" count={1} />;
  if (progress.error) {
    return (
      <ErrorState
        title="We couldn't load the progress report"
        message={errorMessage(progress.error)}
        onRetry={() => void progress.refetch()}
      />
    );
  }
  const p = progress.data;
  if (p.examinations.length === 0) return null;
  // Examinations oldest first, so progress reads from the start.
  const exams = [...p.examinations].reverse();
  return (
    <Card
      title="Academic progress"
      description="Published results of the examinations the college counts towards progress."
      icon="trending-up"
      tone="success"
      flush
    >
      <View style={{ paddingHorizontal: 20, paddingVertical: 12, gap: 10 }}>
        <T variant="label" color={c['ink-muted']}>
          Percentage by examination
        </T>
        <BarList
          label="Percentage by examination"
          data={exams.map((e) => ({
            key: e.examination_id,
            label: e.examination_name,
            value: e.percentage,
            display: `${formatMarks(e.percentage)}% · ${RESULT[e.result].label}`,
          }))}
        />
      </View>
      <T
        variant="label"
        color={c['ink-muted']}
        style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 }}
      >
        Marks by subject
      </T>
      <PanelList label="Subject-wise progress">
        {p.subjects.map((s) => (
          <View key={s.subject_code} style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 8 }}>
            <Subject code={s.subject_code} name={s.subject_name} />
            <Facts
              rows={exams.map((e) => {
                const point = s.points.find((x) => x.examination_id === e.examination_id);
                return {
                  label: e.examination_name,
                  bad: Boolean(point && !point.passed),
                  value: point
                    ? `${formatMarks(point.total)} / ${formatMarks(point.max_marks)}${point.passed ? '' : ' (fail)'}`
                    : '–',
                };
              })}
            />
          </View>
        ))}
      </PanelList>
    </Card>
  );
}

/** One published result: subject-wise internal, external and total marks. */
export function ResultDetail({ studentId, examId }: { studentId: string; examId: string }) {
  const { c } = useTheme();
  const q = useQuery({
    queryKey: ['portal', 'result', studentId, examId],
    queryFn: ({ signal }) => api().exams.portal.exam(studentId, examId, signal),
  });
  const r = q.data;
  return (
    <Page
      crumbs={[
        { label: 'Results', href: '/results' },
        ...(r ? [{ label: r.student.full_name, href: '/results' as const }] : []),
        { label: r?.examination_name ?? 'Result' },
      ]}
      hero
      title={r ? `${r.examination_name} · ${r.student.full_name}` : 'Result'}
      description={
        r
          ? `${r.detail.examination.exam_type_name} · ${r.detail.examination.course_code} semester ${r.detail.examination.semester_number} · ${r.detail.examination.academic_year}`
          : undefined
      }
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
    >
      {q.isPending ? (
        <LoadingCards label="Loading result" />
      ) : q.error || !r ? (
        <ErrorState
          title="We couldn't load the result"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <>
          {r.revised ? (
            <Callout
              title="Revised result"
              detail={`The college corrected this result on ${formatDateTime(r.published_at)}. The marks below are the current ones.`}
            />
          ) : null}
          <StatGrid>
            <StatCard
              label="Total"
              value={`${formatMarks(r.detail.total_obtained)} / ${formatMarks(r.detail.total_max)}`}
              icon="sigma"
              tone="brand"
            />
            <StatCard
              label="Percentage"
              value={`${formatMarks(r.detail.percentage)}%`}
              icon="percent"
              tone="accent"
            />
            <StatCard label="Grade" value={r.detail.grade ?? '–'} icon="medal" tone="info" />
            <StatCard
              label="Result"
              value={RESULT[r.detail.result].label}
              tone={RESULT[r.detail.result].tone}
              icon="award"
              hint={`${r.detail.subjects_passed} of ${r.detail.subjects.length} subjects passed`}
            />
          </StatGrid>
          <Card
            title="Subject-wise marks"
            description={`Graded with ${r.detail.examination.grading_scheme_name}. AB means absent. A subject is passed only when every part is passed.`}
            icon="book-open"
            flush
          >
            <PanelList label="Subject-wise marks">
              {r.detail.subjects.map((s) => {
                const part = (kind: 'internal' | 'external') => {
                  const max = s[`${kind}_max_marks`];
                  if (max === null) return '–';
                  if (s[`${kind}_absent`]) return `AB / ${formatMarks(max)}`;
                  return `${formatMarks(s[`${kind}_marks`])} / ${formatMarks(max)}`;
                };
                const share = Math.min(100, ((s.total ?? 0) / s.max_marks) * 100);
                return (
                  <View
                    key={s.examination_subject_id}
                    style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 8 }}
                  >
                    <Subject code={s.subject_code} name={s.subject_name} />
                    <Facts
                      rows={[
                        {
                          label: 'Internal',
                          value: part('internal'),
                          bad: s.failed_parts.includes('internal'),
                        },
                        {
                          label: 'External',
                          value: part('external'),
                          bad: s.failed_parts.includes('external'),
                        },
                        {
                          label: 'Total',
                          value: `${formatMarks(s.total)} / ${formatMarks(s.max_marks)}`,
                        },
                      ]}
                    />
                    <View
                      style={{
                        height: 6,
                        width: 96,
                        marginLeft: 130,
                        borderRadius: 3,
                        overflow: 'hidden',
                        backgroundColor: c.subtle,
                      }}
                    >
                      <View
                        style={{
                          width: `${share}%`,
                          height: '100%',
                          backgroundColor: s.passed ? c.success : c.danger,
                        }}
                      />
                    </View>
                    <Facts rows={[{ label: 'Grade', value: s.grade ?? '–' }]} />
                    <Badge dot {...RESULT[s.passed ? 'pass' : 'fail']} />
                  </View>
                );
              })}
            </PanelList>
          </Card>
        </>
      )}
    </Page>
  );
}
