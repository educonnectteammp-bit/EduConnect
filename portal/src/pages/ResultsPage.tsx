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
  Breadcrumbs,
  Button,
  Card,
  CardBody,
  CardHeader,
  ContentSkeleton,
  cx,
  EmptyState,
  PageHeader,
  SelectField,
  StatCard,
  Table,
  Td,
  Th,
  Tr,
} from '@educonnect/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Award,
  CalendarClock,
  ChevronRight,
  FileDown,
  FileSpreadsheet,
  Printer,
  NotebookPen,
  TrendingUp,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { api } from '../lib/api';

const resultsKey = ['results', 'portal'] as const;

/** 403/404 mean "not yours" or "not published": do not retry those. */
const retry = (count: number, error: unknown) =>
  !(error instanceof ApiClientError && [403, 404].includes(error.status)) && count < 2;

function Loading({ label }: { label: string }) {
  return <ContentSkeleton label={label} />;
}

function LoadError({ error, refetch, title }: { error: unknown; refetch(): void; title: string }) {
  return (
    <Alert
      tone="danger"
      title={title}
      action={
        <Button variant="secondary" size="sm" onClick={refetch}>
          Try again
        </Button>
      }
    >
      {errorMessage(error)}
    </Alert>
  );
}

function ResultBadge({ result }: { result: PublishedResultBrief['result'] }) {
  return <Badge tone={RESULT_TONE[result]}>{RESULT_LABEL[result]}</Badge>;
}

/** Published results for every student the signed-in parent or student may see. */
export function ResultsPage() {
  const { user } = useAuth();
  const overview = useQuery({
    queryKey: resultsKey,
    queryFn: ({ signal }) => api.exams.portal.overview(signal),
  });
  const header = (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Results' }]} />
      <PageHeader
        title="Results"
        description="Examination timetables, published results with subject-wise marks, and academic progress."
      />
    </>
  );
  if (overview.isPending) {
    return (
      <>
        {header}
        <Loading label="Loading results" />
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
          refetch={() => void overview.refetch()}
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
          />
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {students.map((s) => (
            <li key={s.student_id}>
              <Link
                to={`/results/${s.student_id}`}
                className="group block rounded-card focus-visible:outline-offset-4"
              >
                <Card className="h-full transition-colors group-hover:border-brand-200">
                  <CardBody className="flex items-center gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">{s.full_name}</p>
                      <p className="text-xs text-ink-muted">Enrollment no. {s.enrollment_no}</p>
                      {s.latest ? (
                        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink">
                          {s.latest.examination_name}: {formatMarks(s.latest.percentage)}%
                          <ResultBadge result={s.latest.result} />
                        </p>
                      ) : (
                        <p className="mt-2 text-sm text-ink-muted">No results published yet</p>
                      )}
                      {s.upcoming_count > 0 ? (
                        <p className="text-xs text-ink-muted">
                          {s.upcoming_count} upcoming examination
                          {s.upcoming_count === 1 ? '' : 's'}
                        </p>
                      ) : null}
                    </div>
                    <ChevronRight
                      className="size-5 text-ink-faint group-hover:text-brand-700"
                      aria-hidden
                    />
                  </CardBody>
                </Card>
              </Link>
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
      <Breadcrumbs
        items={[
          { label: 'Home', to: '/' },
          { label: 'Results', to: '/results' },
          { label: name ?? 'Student' },
        ]}
      />
      <PageHeader
        title={name ? `Results · ${name}` : 'Results'}
        description={
          view.data
            ? `Enrollment no. ${view.data.student.enrollment_no} · ${view.data.student.course_code}`
            : undefined
        }
      />
      {view.isPending ? (
        <Loading label="Loading results" />
      ) : view.isError ? (
        <LoadError
          title="We couldn't load the results"
          error={view.error}
          refetch={() => void view.refetch()}
        />
      ) : (
        <div className="grid gap-6">
          {view.data.upcoming.length > 0 ? (
            <Card>
              <CardHeader
                title="Upcoming examinations"
                description="The timetable set by the college. Marks appear only after the results are published."
              />
              <div className="grid gap-4 p-4 pt-0">
                {view.data.upcoming.map((exam) => (
                  <section key={exam.id} aria-label={exam.name}>
                    <h3 className="text-sm font-semibold text-ink">
                      {exam.name}{' '}
                      <span className="font-normal text-ink-muted">· {exam.exam_type_name}</span>
                    </h3>
                    {exam.description ? (
                      <p className="mb-2 text-sm text-ink-muted">{exam.description}</p>
                    ) : null}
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
                              {p.subject_code} · {p.subject_name}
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
            <CardHeader title="Published results" />
            {all.length > 1 ? (
              <CardBody className="grid gap-3 sm:grid-cols-3">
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
                  value={exam}
                  onChange={(e) => setExam(e.target.value)}
                  options={[
                    { value: '', label: t.allExams },
                    ...all.map((x) => ({ value: x.examination_id, label: x.examination_name })),
                  ]}
                />
              </CardBody>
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
            {all.length > 0 && shown.length === 0 ? (
              <CardBody>
                <p className="text-sm text-ink-muted">{t.noMatch}</p>
              </CardBody>
            ) : null}
          </Card>
          <ProgressSection studentId={studentId} />
        </div>
      )}
    </>
  );
}

function ProgressSection({ studentId }: { studentId: string }) {
  const progress = useQuery({
    queryKey: [...resultsKey, studentId, 'progress'],
    queryFn: ({ signal }) => api.exams.portal.progress(studentId, signal),
    retry,
  });
  const [exportError, setExportError] = useState<string | null>(null);
  const download = useMutation({
    mutationFn: (format: 'csv' | 'pdf') => api.exams.portal.progressFile(studentId, format),
    onMutate: () => setExportError(null),
    onSuccess: ({ blob, fileName }, format) =>
      saveFile(blob, fileName ?? `progress-report.${format}`),
    onError: (error) => setExportError(errorMessage(error)),
  });
  if (progress.isPending) return <Loading label="Loading progress" />;
  if (progress.isError) {
    return (
      <LoadError
        title="We couldn't load the progress report"
        error={progress.error}
        refetch={() => void progress.refetch()}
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
        actions={
          <div className="flex gap-2">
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
      <CardBody className="grid gap-4">
        {exportError ? (
          <Alert tone="danger" title="The report could not be downloaded">
            {exportError}
          </Alert>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard
            label="Average percentage"
            value={p.average_percentage === null ? '–' : `${formatMarks(p.average_percentage)}%`}
            icon={TrendingUp}
          />
          <StatCard
            label="Examinations passed"
            value={p.passed_count}
            icon={Award}
            tone="success"
          />
          <StatCard
            label="Examinations failed"
            value={p.failed_count}
            icon={CalendarClock}
            tone={p.failed_count ? 'danger' : 'neutral'}
          />
        </div>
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
                  {s.subject_code} · {s.subject_name}
                </Td>
                {exams.map((e) => {
                  const point = s.points.find((x) => x.examination_id === e.examination_id);
                  return (
                    <Td
                      key={e.examination_id}
                      className={cx(
                        'text-right tabular-nums',
                        point && !point.passed && 'text-danger-700',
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
      </CardBody>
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
      <Breadcrumbs
        items={[
          { label: 'Home', to: '/' },
          { label: 'Results', to: '/results' },
          { label: r?.student.full_name ?? 'Student', to: `/results/${studentId}` },
          { label: r?.examination_name ?? 'Result' },
        ]}
      />
      <PageHeader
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
        <Loading label="Loading result" />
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
            refetch={() => void result.refetch()}
          />
        )
      ) : r ? (
        <div className="grid gap-6">
          {r.revised ? (
            <Alert tone="info" title="Revised result">
              The college corrected this result on {formatDateTime(r.published_at)}. The marks below
              are the current ones.
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-4">
            <StatCard
              label="Total"
              value={`${formatMarks(r.detail.total_obtained)} / ${formatMarks(r.detail.total_max)}`}
            />
            <StatCard label="Percentage" value={`${formatMarks(r.detail.percentage)}%`} />
            <StatCard label="Grade" value={r.detail.grade ?? '–'} />
            <StatCard
              label="Result"
              value={RESULT_LABEL[r.detail.result]}
              tone={RESULT_TONE[r.detail.result]}
              icon={Award}
              hint={`${r.detail.subjects_passed} of ${r.detail.subjects.length} subjects passed`}
            />
          </div>
          <Card>
            <CardHeader
              title="Subject-wise marks"
              description={`Graded with ${r.detail.examination.grading_scheme_name}. AB means absent. A subject is passed only when every part is passed.`}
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
                        {s.subject_code} · {s.subject_name}
                      </Td>
                      <Td
                        className={cx(
                          'text-right tabular-nums',
                          s.failed_parts.includes('internal') && 'text-danger-700',
                        )}
                      >
                        {part('internal')}
                      </Td>
                      <Td
                        className={cx(
                          'text-right tabular-nums',
                          s.failed_parts.includes('external') && 'text-danger-700',
                        )}
                      >
                        {part('external')}
                      </Td>
                      <Td className="text-right tabular-nums">
                        {formatMarks(s.total)} / {formatMarks(s.max_marks)}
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
