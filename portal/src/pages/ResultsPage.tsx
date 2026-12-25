import { ApiClientError, STRINGS, type PublishedResultBrief } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  RESULT_LABEL,
  RESULT_TONE,
  errorMessage,
  formatDate,
  formatDateTime,
  formatMarks,
  saveFile,
  timeRange,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  BarList,
  Button,
  Card,
  CardBody,
  CardHeader,
  ContentSkeleton,
  cx,
  EmptyState,
  FilterBar,
  PanelEmpty,
  SelectField,
  StatCard,
  StatGrid,
  Table,
  Td,
  Th,
  Tr,
} from '@educonnect/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Award,
  BookOpen,
  CalendarClock,
  CircleCheck,
  CircleX,
  FileDown,
  FileSpreadsheet,
  ListChecks,
  Medal,
  NotebookPen,
  Percent,
  Printer,
  Sigma,
  TrendingUp,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, Navigate, useParams, useNavigate } from 'react-router';
import { LoadError, PortalHeader, AddChildLink } from '../components/PortalHeader';
import { StudentLinkCard } from '../components/StudentLinkCard';
import { api } from '../lib/api';
import { StudentSwitcher } from '../components/StudentSwitcher';
import { useLinkedStudents } from '../lib/students';

const resultsKey = ['results', 'portal'] as const;

/** 403/404 mean "not yours" or "not published": do not retry those. */
const retry = (count: number, error: unknown) =>
  !(error instanceof ApiClientError && [403, 404].includes(error.status)) && count < 2;

function ResultBadge({ result }: { result: PublishedResultBrief['result'] }) {
  return (
    <Badge tone={RESULT_TONE[result]} dot>
      {RESULT_LABEL[result]}
    </Badge>
  );
}

/** Published results for every student the signed-in parent or student may see. */
export function ResultsPage() {
  const { user } = useAuth();
  const overview = useQuery({
    queryKey: resultsKey,
    queryFn: ({ signal }) => api.exams.portal.overview(signal),
  });
  const header = (
    <PortalHeader
      crumbs={[{ label: 'Results' }]}
      title="Results"
      description="Examination timetables, published results with subject-wise marks, and academic progress."
    />
  );
  if (overview.isPending) {
    return (
      <>
        {header}
        <ContentSkeleton label="Loading results" />
      </>
    );
  }
  if (overview.isError) {
    return (
      <>
        {header}
        <LoadError
          title="We couldn't load the results"
          error={overview.error}
          retry={() => void overview.refetch()}
        />
      </>
    );
  }
  const students = overview.data;
  const only = students.length === 1 ? students[0] : undefined;
  if (only) return <Navigate to={`/results/${only.student_id}`} replace />;
  return (
    <>
      {header}
      {students.length === 0 ? (
        <Card>
          <EmptyState
            icon={<NotebookPen className="size-5" aria-hidden />}
            title="No students linked"
            description={
              user?.role === 'STUDENT'
                ? 'Your account is not linked to a student record yet. Contact the college office.'
                : 'Students linked to your account appear here once the college office links them.'
            }
            action={user?.role === 'PARENT' ? <AddChildLink /> : undefined}
          />
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 fresh:stagger">
          {students.map((s) => (
            <li key={s.student_id}>
              <StudentLinkCard
                to={`/results/${s.student_id}`}
                name={s.full_name}
                enrollmentNo={s.enrollment_no}
              >
                {s.latest ? (
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink">
                    {s.latest.examination_name}: {formatMarks(s.latest.percentage)}%
                    <ResultBadge result={s.latest.result} />
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-ink-muted">No results published yet</p>
                )}
                {s.upcoming_count > 0 ? (
                  <p className="mt-1 text-xs text-ink-muted">
                    {s.upcoming_count} upcoming examination
                    {s.upcoming_count === 1 ? '' : 's'}
                  </p>
                ) : null}
              </StudentLinkCard>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** One student: upcoming timetables, every published result and the progress report. */
export function StudentResultsPage() {
  const { studentId = '' } = useParams();
  const navigate = useNavigate();
  const linked = useLinkedStudents();
  const t = STRINGS.results;
  const [year, setYear] = useState('');
  const [semester, setSemester] = useState('');
  const [exam, setExam] = useState('');
  const view = useQuery({
    queryKey: [...resultsKey, studentId],
    queryFn: ({ signal }) => api.exams.portal.student(studentId, signal),
    retry,
  });
  const all = useMemo(() => view.data?.results ?? [], [view.data]);
  const years = [...new Set(all.map((x) => x.academic_year))];
  const semesters = [...new Set(all.map((x) => x.semester_number))].sort((a, b) => a - b);
  const shown = all.filter(
    (x) =>
      (!year || x.academic_year === year) &&
      (!semester || String(x.semester_number) === semester) &&
      (!exam || x.examination_id === exam),
  );
  const name = view.data?.student.full_name;
  return (
    <>
      <PortalHeader
        crumbs={[{ label: 'Results', to: '/results' }, { label: name ?? 'Student' }]}
        title={name ? `Results · ${name}` : 'Results'}
        description={
          view.data
            ? `Enrollment no. ${view.data.student.enrollment_no} · ${view.data.student.course_code}`
            : undefined
        }
      />
      <StudentSwitcher
        students={linked.data ?? []}
        selected={studentId}
        onSelect={(id) => {
          setYear('');
          setSemester('');
          setExam('');
          void navigate(`/results/${id}`);
        }}
      />
      {view.isPending ? (
        <ContentSkeleton label="Loading results" />
      ) : view.isError ? (
        <LoadError
          title="We couldn't load the results"
          error={view.error}
          retry={() => void view.refetch()}
        />
      ) : (
        <div className="space-y-6 fresh:stagger">
          <ProgressFigures studentId={studentId} latest={all[0]} />
          {view.data.upcoming.length > 0 ? (
            <Card>
              <CardHeader
                title="Upcoming examinations"
                description="The timetable set by the college. Marks appear only after the results are published."
                icon={CalendarClock}
                tone="accent"
              />
              <div className="space-y-4">
                {view.data.upcoming.map((exam) => (
                  <section key={exam.id} aria-label={exam.name}>
                    <div className="px-5 pt-1 pb-3">
                      <h3 className="text-base font-semibold text-ink">{exam.name}</h3>
                      <p className="mt-0.5 text-sm text-ink-muted">
                        {exam.exam_type_name}
                        {exam.starts_on
                          ? ` · ${formatDate(exam.starts_on)}${
                              exam.ends_on && exam.ends_on !== exam.starts_on
                                ? ` to ${formatDate(exam.ends_on)}`
                                : ''
                            }`
                          : ''}
                      </p>
                      {exam.description ? (
                        <p className="mt-1 text-sm text-ink-muted">{exam.description}</p>
                      ) : null}
                    </div>
                    <Table caption={`Timetable for ${exam.name}`}>
                      <thead>
                        <tr>
                          <Th>Date</Th>
                          <Th>Time</Th>
                          <Th>Subject</Th>
                          <Th className="text-right">Maximum marks</Th>
                          <Th>Venue</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {exam.papers.map((p) => (
                          <Tr key={p.subject_code}>
                            <Td>{p.exam_date ? formatDate(p.exam_date) : 'To be announced'}</Td>
                            <Td>{timeRange(p.start_time, p.end_time) || '–'}</Td>
                            <Td>
                              <Subject code={p.subject_code} name={p.subject_name} />
                            </Td>
                            <Td className="text-right tabular-nums">{formatMarks(p.max_marks)}</Td>
                            <Td>{p.venue ?? '–'}</Td>
                          </Tr>
                        ))}
                      </tbody>
                    </Table>
                  </section>
                ))}
              </div>
            </Card>
          ) : null}
          <Card>
            <CardHeader title="Published results" icon={ListChecks} />
            {all.length > 1 ? (
              <FilterBar>
                <SelectField
                  label={t.academicYear}
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  options={[
                    { value: '', label: t.allYears },
                    ...years.map((y) => ({ value: y, label: y })),
                  ]}
                />
                <SelectField
                  label={t.semester}
                  value={semester}
                  onChange={(e) => setSemester(e.target.value)}
                  options={[
                    { value: '', label: t.allSemesters },
                    ...semesters.map((n) => ({ value: String(n), label: t.semesterN(n) })),
                  ]}
                />
                <SelectField
                  label={t.examination}
                  className="max-sm:col-span-full sm:max-w-72"
                  value={exam}
                  onChange={(e) => setExam(e.target.value)}
                  options={[
                    { value: '', label: t.allExams },
                    ...all.map((x) => ({ value: x.examination_id, label: x.examination_name })),
                  ]}
                />
              </FilterBar>
            ) : null}
            {all.length === 0 ? (
              <EmptyState
                icon={<Award className="size-5" aria-hidden />}
                title="No results published yet"
                description="Results appear here, with a notification, when the college publishes them."
              />
            ) : (
              <Table caption="Published results">
                <thead>
                  <tr>
                    <Th>Examination</Th>
                    <Th className="text-right">Marks</Th>
                    <Th className="text-right">Percentage</Th>
                    <Th>Grade</Th>
                    <Th>Result</Th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <Tr key={r.examination_id}>
                      <Td>
                        <Link
                          to={`/results/${studentId}/${r.examination_id}`}
                          className="font-medium text-brand-700 hover:underline"
                        >
                          {r.examination_name}
                        </Link>
                        <span className="block text-xs text-ink-muted">
                          {r.exam_type_name} · Semester {r.semester_number} · {r.academic_year} ·{' '}
                          {r.revised ? 'Revised' : 'Published'} {formatDate(r.published_at)}
                        </span>
                      </Td>
                      <Td className="text-right tabular-nums">
                        {formatMarks(r.total_obtained)} / {formatMarks(r.total_max)}
                      </Td>
                      <Td className="text-right tabular-nums">{formatMarks(r.percentage)}%</Td>
                      <Td>{r.grade ?? '–'}</Td>
                      <Td>
                        <ResultBadge result={r.result} />
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
            {all.length > 0 && shown.length === 0 ? <PanelEmpty>{t.noMatch}</PanelEmpty> : null}
          </Card>
          <ProgressSection studentId={studentId} />
        </div>
      )}
    </>
  );
}

function Subject({ code, name }: { code: string; name: string }) {
  return (
    <>
      <span className="font-medium">{code}</span> <span className="text-ink-muted">{name}</span>
    </>
  );
}

function useProgress(studentId: string) {
  return useQuery({
    queryKey: [...resultsKey, studentId, 'progress'],
    queryFn: ({ signal }) => api.exams.portal.progress(studentId, signal),
    retry,
  });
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
        icon={Award}
        tone="brand"
        to={`/results/${studentId}/${latest.examination_id}`}
      />
      <StatCard
        label="Average percentage"
        value={p.average_percentage === null ? '–' : `${formatMarks(p.average_percentage)}%`}
        icon={TrendingUp}
        tone="accent"
      />
      <StatCard
        label="Examinations passed"
        value={p.passed_count}
        icon={CircleCheck}
        tone="success"
      />
      <StatCard
        label="Examinations failed"
        value={p.failed_count}
        icon={CircleX}
        tone={p.failed_count ? 'danger' : 'info'}
      />
    </StatGrid>
  );
}

function ProgressSection({ studentId }: { studentId: string }) {
  const progress = useProgress(studentId);
  const [exportError, setExportError] = useState<string | null>(null);
  const download = useMutation({
    mutationFn: (format: 'csv' | 'pdf') => api.exams.portal.progressFile(studentId, format),
    onMutate: () => setExportError(null),
    onSuccess: ({ blob, fileName }, format) =>
      saveFile(blob, fileName ?? `progress-report.${format}`),
    onError: (error) => setExportError(errorMessage(error)),
  });
  if (progress.isPending) return <ContentSkeleton label="Loading progress" />;
  if (progress.isError) {
    return (
      <LoadError
        title="We couldn't load the progress report"
        error={progress.error}
        retry={() => void progress.refetch()}
      />
    );
  }
  const p = progress.data;
  if (p.examinations.length === 0) return null;
  // Examinations oldest first, so progress reads left to right.
  const exams = [...p.examinations].reverse();
  return (
    <Card>
      <CardHeader
        title="Academic progress"
        description="Published results of the examinations the college counts towards progress."
        icon={TrendingUp}
        tone="success"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<FileSpreadsheet className="size-4" aria-hidden />}
              loading={download.isPending && download.variables === 'csv'}
              disabled={download.isPending}
              onClick={() => download.mutate('csv')}
            >
              Download CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<FileDown className="size-4" aria-hidden />}
              loading={download.isPending && download.variables === 'pdf'}
              disabled={download.isPending}
              onClick={() => download.mutate('pdf')}
            >
              Download PDF
            </Button>
          </div>
        }
      />
      <CardBody className="space-y-4">
        {exportError ? (
          <Alert tone="danger" title="The report could not be downloaded">
            {exportError}
          </Alert>
        ) : null}
        <section aria-label="Percentage by examination" className="max-w-3xl">
          <h3 className="text-sm font-medium text-ink-muted">Percentage by examination</h3>
          <BarList
            name="Percentage by examination"
            note="Oldest first"
            max={100}
            labelHeader="Examination"
            valueHeader="Percentage"
            empty={{ title: 'No results yet', description: '' }}
            data={exams.map((e) => ({
              key: e.examination_id,
              label: e.examination_name,
              value: e.percentage,
              display: `${formatMarks(e.percentage)}% · ${RESULT_LABEL[e.result]}`,
            }))}
          />
        </section>
      </CardBody>
      <h3 className="px-5 pt-2 pb-3 text-sm font-medium text-ink-muted">Marks by subject</h3>
      <Table caption="Subject-wise progress">
        <thead>
          <tr>
            <Th>Subject</Th>
            {exams.map((e) => (
              <Th key={e.examination_id} className="text-right">
                {e.examination_name}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {p.subjects.map((s) => (
            <Tr key={s.subject_code}>
              <Td>
                <Subject code={s.subject_code} name={s.subject_name} />
              </Td>
              {exams.map((e) => {
                const point = s.points.find((x) => x.examination_id === e.examination_id);
                return (
                  <Td
                    key={e.examination_id}
                    className={cx(
                      'text-right tabular-nums',
                      point && !point.passed && 'text-danger',
                    )}
                  >
                    {point
                      ? `${formatMarks(point.total)} / ${formatMarks(point.max_marks)}${point.passed ? '' : ' (fail)'}`
                      : '–'}
                  </Td>
                );
              })}
            </Tr>
          ))}
          <Tr>
            <Td className="font-medium">Overall</Td>
            {exams.map((e) => (
              <Td key={e.examination_id} className="text-right font-medium tabular-nums">
                {formatMarks(e.percentage)}% {e.grade ? `· ${e.grade}` : ''}
              </Td>
            ))}
          </Tr>
        </tbody>
      </Table>
    </Card>
  );
}

/** One published result: subject-wise internal, external and total marks. */
export function ExamResultPage() {
  const { studentId = '', examId = '' } = useParams();
  const result = useQuery({
    queryKey: [...resultsKey, studentId, 'exam', examId],
    queryFn: ({ signal }) => api.exams.portal.exam(studentId, examId, signal),
    retry,
  });
  const r = result.data;
  return (
    <>
      <PortalHeader
        crumbs={[
          { label: 'Results', to: '/results' },
          { label: r?.student.full_name ?? 'Student', to: `/results/${studentId}` },
          { label: r?.examination_name ?? 'Result' },
        ]}
        hero
        title={r ? `${r.examination_name} · ${r.student.full_name}` : 'Result'}
        description={
          r
            ? `${r.detail.examination.exam_type_name} · ${r.detail.examination.course_code} semester ${r.detail.examination.semester_number} · ${r.detail.examination.academic_year}`
            : undefined
        }
        actions={
          r?.printable ? (
            <Button variant="secondary" className="no-print" onClick={() => window.print()}>
              <Printer className="size-4" aria-hidden />
              {STRINGS.results.print}
            </Button>
          ) : null
        }
      />
      {r?.printable ? (
        <p className="print-only mb-4 text-xs">
          {STRINGS.results.printedNote(
            formatDate(new Date().toISOString()),
            formatDate(r.published_at),
          )}
          {r.student.enrollment_no ? ` Enrollment no. ${r.student.enrollment_no}.` : ''}
        </p>
      ) : null}
      {result.isPending ? (
        <ContentSkeleton label="Loading result" />
      ) : result.isError ? (
        result.error instanceof ApiClientError && result.error.status === 404 ? (
          <Card>
            <EmptyState
              icon={<Award className="size-5" aria-hidden />}
              title="This result is not available"
              description="It may not be published yet. Results appear here when the college publishes them."
            />
          </Card>
        ) : (
          <LoadError
            title="We couldn't load the result"
            error={result.error}
            retry={() => void result.refetch()}
          />
        )
      ) : r ? (
        <div className="space-y-6 fresh:stagger">
          {r.revised ? (
            <Alert tone="info" title="Revised result">
              The college corrected this result on {formatDateTime(r.published_at)}. The marks below
              are the current ones.
            </Alert>
          ) : null}
          <StatGrid>
            <StatCard
              label="Total"
              value={`${formatMarks(r.detail.total_obtained)} / ${formatMarks(r.detail.total_max)}`}
              icon={Sigma}
              tone="brand"
            />
            <StatCard
              label="Percentage"
              value={`${formatMarks(r.detail.percentage)}%`}
              icon={Percent}
              tone="accent"
            />
            <StatCard label="Grade" value={r.detail.grade ?? '–'} icon={Medal} tone="info" />
            <StatCard
              label="Result"
              value={RESULT_LABEL[r.detail.result]}
              tone={RESULT_TONE[r.detail.result]}
              icon={Award}
              hint={`${r.detail.subjects_passed} of ${r.detail.subjects.length} subjects passed`}
            />
          </StatGrid>
          <Card>
            <CardHeader
              title="Subject-wise marks"
              description={`Graded with ${r.detail.examination.grading_scheme_name}. AB means absent. A subject is passed only when every part is passed.`}
              icon={BookOpen}
            />
            <Table caption="Subject-wise marks">
              <thead>
                <tr>
                  <Th>Subject</Th>
                  <Th className="text-right">Internal</Th>
                  <Th className="text-right">External</Th>
                  <Th className="text-right">Total</Th>
                  <Th>Grade</Th>
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody>
                {r.detail.subjects.map((s) => {
                  const part = (kind: 'internal' | 'external') => {
                    const max = s[`${kind}_max_marks`];
                    if (max === null) return '–';
                    if (s[`${kind}_absent`]) return `AB / ${formatMarks(max)}`;
                    return `${formatMarks(s[`${kind}_marks`])} / ${formatMarks(max)}`;
                  };
                  return (
                    <Tr key={s.examination_subject_id}>
                      <Td>
                        <Subject code={s.subject_code} name={s.subject_name} />
                      </Td>
                      <Td
                        className={cx(
                          'text-right tabular-nums',
                          s.failed_parts.includes('internal') && 'text-danger',
                        )}
                      >
                        {part('internal')}
                      </Td>
                      <Td
                        className={cx(
                          'text-right tabular-nums',
                          s.failed_parts.includes('external') && 'text-danger',
                        )}
                      >
                        {part('external')}
                      </Td>
                      <Td className="text-right tabular-nums">
                        <span className="font-medium">
                          {formatMarks(s.total)} / {formatMarks(s.max_marks)}
                        </span>
                        <span
                          aria-hidden
                          className="no-print mt-1.5 block h-1.5 w-24 rounded-full bg-subtle @min-[36rem]/table:ml-auto"
                        >
                          <span
                            className={cx(
                              'block h-full rounded-full',
                              s.passed ? 'bg-success' : 'bg-danger',
                            )}
                            style={{
                              width: `${Math.min(100, ((s.total ?? 0) / s.max_marks) * 100)}%`,
                            }}
                          />
                        </span>
                      </Td>
                      <Td>{s.grade ?? '–'}</Td>
                      <Td>
                        <ResultBadge result={s.passed ? 'pass' : 'fail'} />
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
        </div>
      ) : null}
    </>
  );
}
