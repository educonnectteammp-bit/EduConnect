import type {
  ExamPaper,
  ExamPaperInput,
  ExaminationDetail,
  ExaminationInput,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  ConfirmDialog,
  cx,
  DescriptionList,
  DialogPresence,
  EmptyState,
  SelectField,
  StatCard,
  StatGrid,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarCheck,
  ListPlus,
  Pencil,
  Plus,
  Send,
  Trash2,
  XCircle,
  CalendarDays,
  ClipboardPen,
  History,
  UsersRound,
  CircleCheck,
  CircleX,
  ChartColumn,
  Trophy,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, QueryBlock, LinkTabs, PersonCell } from '../../components/ListParts';
import { fieldErrorsOf, problemText } from '../../lib/admin';
import {
  EXAM_STATUS_LABEL,
  EXAM_STATUS_TONE,
  RESULT_LABEL,
  RESULT_TONE,
  SHEET_STATUS_LABEL,
  examKeys,
  formatMarks,
  partText,
  timeRange,
} from '../../lib/exams';
import { useAcademicOptions } from '../../lib/useAcademicOptions';

const TABS = [
  { id: 'papers', label: 'Timetable and papers' },
  { id: 'marks', label: 'Marks entry' },
  { id: 'results', label: 'Results' },
  { id: 'history', label: 'Publication history' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** One examination: timetable, papers, marks progress, results and publication. */
export function ExamDetailPage() {
  const { examId = '' } = useParams();
  const { api } = useAuth();
  const exam = useQuery({
    queryKey: examKeys.detail(examId),
    queryFn: ({ signal }) => api.exams.admin.get(examId, signal),
  });
  return (
    <QueryBlock
      query={exam}
      label="examination"
      page={{ title: 'Examination', crumbs: [{ label: 'Examinations', to: '/exams' }] }}
    >
      {(data) => <ExamView exam={data} />}
    </QueryBlock>
  );
}

function ExamView({ exam }: { exam: ExaminationDetail }) {
  const { api, user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const tab: TabId = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'papers';
  const [dialog, setDialog] = useState<'edit' | 'cancel' | 'delete' | 'schedule' | null>(null);
  const refresh = (data?: ExaminationDetail) => {
    if (data) queryClient.setQueryData(examKeys.detail(exam.id), data);
    void queryClient.invalidateQueries({ queryKey: examKeys.all });
  };
  const schedule = useMutation({
    mutationFn: () => api.exams.admin.schedule(exam.id),
    onSuccess: (data) => {
      refresh(data);
      setDialog(null);
      toast.success('Examination scheduled. Teachers can now enter marks.');
    },
  });
  const remove = useMutation({
    mutationFn: () => api.exams.admin.remove(exam.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: examKeys.all });
      toast.success('Draft deleted');
      navigate('/exams');
    },
  });
  const editable = exam.status === 'draft' || exam.status === 'scheduled';

  return (
    <>
      <AdminHeader
        hero
        crumbs={[{ label: 'Examinations', to: '/exams' }, { label: exam.name }]}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {exam.name}
            <Badge tone={EXAM_STATUS_TONE[exam.status]}>{EXAM_STATUS_LABEL[exam.status]}</Badge>
          </span>
        }
        description={`${exam.exam_type_name} · ${exam.course_code} semester ${exam.semester_number} · ${exam.academic_year}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {exam.status === 'draft' ? (
              <Button
                leadingIcon={<CalendarCheck className="size-4" aria-hidden />}
                onClick={() => setDialog('schedule')}
              >
                Schedule examination
              </Button>
            ) : null}
            {exam.status !== 'cancelled' ? (
              <Button
                variant="secondary"
                leadingIcon={<Pencil className="size-4" aria-hidden />}
                onClick={() => setDialog('edit')}
              >
                Edit details
              </Button>
            ) : null}
            {editable ? (
              <Button
                variant="ghost"
                leadingIcon={<XCircle className="size-4" aria-hidden />}
                onClick={() => setDialog('cancel')}
              >
                Cancel examination
              </Button>
            ) : null}
            {exam.status === 'draft' ? (
              <Button
                variant="ghost"
                leadingIcon={<Trash2 className="size-4" aria-hidden />}
                onClick={() => setDialog('delete')}
              >
                Delete draft
              </Button>
            ) : null}
          </div>
        }
      />
      {exam.status === 'draft' ? (
        <Alert tone="info" title="Draft" className="mb-4">
          Only administrators see this examination. Add the papers with their dates, then schedule
          it: teachers, students and parents then see the timetable and marks entry opens.
        </Alert>
      ) : null}
      {exam.status === 'cancelled' ? (
        <Alert tone="danger" title="Cancelled" className="mb-4">
          {exam.cancel_reason}
        </Alert>
      ) : null}
      <Card className="mb-4">
        <CardBody>
          <DescriptionList
            columns={3}
            items={[
              {
                label: 'Dates',
                value: exam.starts_on
                  ? `${formatDate(exam.starts_on)}${exam.ends_on ? ` – ${formatDate(exam.ends_on)}` : ''}`
                  : 'Not set',
              },
              {
                label: 'Grading',
                value: `${exam.grading_scheme_name}: ${exam.bands
                  .map((b) => `${b.label} ${formatMarks(b.min_percentage)}%+`)
                  .join(', ')}`,
              },
              {
                label: 'Results',
                value: exam.result_published_at
                  ? `Published ${formatDateTime(exam.result_published_at)}${exam.result_version > 1 ? ` · revised ${exam.result_version - 1}×` : ''}`
                  : 'Not published',
              },
              ...(exam.description ? [{ label: 'Notes', value: exam.description }] : []),
            ]}
          />
        </CardBody>
      </Card>
      <LinkTabs label="Examination sections" tabs={TABS} current={tab} />
      {tab === 'papers' ? <PapersSection exam={exam} onChange={refresh} /> : null}
      {tab === 'marks' ? <MarksSection exam={exam} /> : null}
      {tab === 'results' ? (
        <ResultsSection
          exam={exam}
          canPublish={Boolean(user?.permissions.includes('marks.publish'))}
          onChange={refresh}
        />
      ) : null}
      {tab === 'history' ? <HistorySection exam={exam} /> : null}

      <DialogPresence>
        {dialog === 'edit' ? <EditExamModal exam={exam} onClose={() => setDialog(null)} /> : null}
      </DialogPresence>
      <DialogPresence>
        {dialog === 'cancel' ? (
          <CancelExamModal exam={exam} onClose={() => setDialog(null)} onDone={refresh} />
        ) : null}
      </DialogPresence>
      <ConfirmDialog
        open={dialog === 'schedule'}
        title={`Schedule ${exam.name}?`}
        confirmLabel="Schedule examination"
        tone="primary"
        busy={schedule.isPending}
        onConfirm={() => schedule.mutate()}
        onCancel={() => setDialog(null)}
      >
        Teachers, students and parents will see the timetable, and subject teachers can enter marks.
        Every paper needs a date.
        {schedule.isError ? (
          <span className="mt-2 block text-danger">{problemText(schedule.error)}</span>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'delete'}
        title={`Delete the draft ${exam.name}?`}
        confirmLabel="Delete draft"
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setDialog(null)}
      >
        The draft and its papers are removed. Nobody else has seen it.
      </ConfirmDialog>
    </>
  );
}

// ------------------------------------------------------------------ papers

function PapersSection({
  exam,
  onChange,
}: {
  exam: ExaminationDetail;
  onChange(data?: ExaminationDetail): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const [editing, setEditing] = useState<ExamPaper | 'new' | null>(null);
  const [removing, setRemoving] = useState<ExamPaper | null>(null);
  const editable = exam.status === 'draft' || exam.status === 'scheduled';
  const addAll = useMutation({
    mutationFn: () => api.exams.admin.addAllPapers(exam.id),
    onSuccess: (data) => {
      onChange(data);
      toast.success(
        data.added
          ? `${data.added} paper${data.added === 1 ? '' : 's'} added`
          : 'Every subject is already a paper',
      );
    },
    onError: (error) => toast.error(problemText(error)),
  });
  const remove = useMutation({
    mutationFn: (paper: ExamPaper) => api.exams.admin.removePaper(paper.id),
    onSuccess: (data) => {
      onChange(data);
      setRemoving(null);
      toast.success('Paper removed');
    },
  });

  return (
    <Card>
      <CardHeader
        icon={CalendarDays}
        tone="accent"
        title="Timetable and papers"
        description="Each paper has an internal and/or external part. A student must pass every part included."
        actions={
          editable ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                loading={addAll.isPending}
                leadingIcon={<ListPlus className="size-4" aria-hidden />}
                onClick={() => addAll.mutate()}
              >
                Add all semester subjects
              </Button>
              <Button
                size="sm"
                leadingIcon={<Plus className="size-4" aria-hidden />}
                onClick={() => setEditing('new')}
              >
                Add paper
              </Button>
            </>
          ) : null
        }
      />
      {exam.papers.length === 0 ? (
        <EmptyState
          title="No papers yet"
          description="Add the subjects examined, with their dates and marks."
        />
      ) : (
        <Table caption="Papers">
          <thead>
            <tr>
              <Th>Subject</Th>
              <Th>Date and time</Th>
              <Th>Venue</Th>
              <Th>Internal</Th>
              <Th>External</Th>
              <Th>Total (pass)</Th>
              {editable ? (
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {exam.papers.map((p) => (
              <Tr key={p.id}>
                <Td>
                  <span className="font-medium text-ink">{p.subject_code}</span>
                  <span className="block text-xs text-ink-muted">{p.subject_name}</span>
                </Td>
                <Td>
                  {p.exam_date ? formatDate(p.exam_date) : <Badge tone="warning">No date</Badge>}
                  <span className="block text-xs text-ink-muted">
                    {timeRange(p.start_time, p.end_time)}
                  </span>
                </Td>
                <Td>{p.venue ?? '–'}</Td>
                <Td>{partText(p.internal_max_marks, p.internal_passing_marks)}</Td>
                <Td>{partText(p.external_max_marks, p.external_passing_marks)}</Td>
                <Td className="tabular-nums">
                  {formatMarks(p.max_marks)} ({formatMarks(p.passing_marks)})
                </Td>
                {editable ? (
                  <Td>
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Edit ${p.subject_code}`}
                        leadingIcon={<Pencil className="size-4" aria-hidden />}
                        onClick={() => setEditing(p)}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${p.subject_code}`}
                        leadingIcon={<Trash2 className="size-4" aria-hidden />}
                        onClick={() => setRemoving(p)}
                      >
                        Remove
                      </Button>
                    </div>
                  </Td>
                ) : null}
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <DialogPresence>
        {editing ? (
          <PaperModal
            exam={exam}
            paper={editing === 'new' ? null : editing}
            onClose={() => setEditing(null)}
            onSaved={onChange}
          />
        ) : null}
      </DialogPresence>
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.subject_code ?? ''} from this examination?`}
        confirmLabel="Remove paper"
        busy={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
        onCancel={() => setRemoving(null)}
      >
        Only a paper without marks can be removed.
        {remove.isError ? (
          <span className="mt-2 block text-danger">{problemText(remove.error)}</span>
        ) : null}
      </ConfirmDialog>
    </Card>
  );
}

function PaperModal({
  exam,
  paper,
  onClose,
  onSaved,
}: {
  exam: ExaminationDetail;
  paper: ExamPaper | null;
  onClose(): void;
  onSaved(data: ExaminationDetail): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const options = useAcademicOptions();
  const types = useQuery({
    queryKey: examKeys.types,
    queryFn: ({ signal }) => api.exams.admin.types.list(signal),
    enabled: paper === null,
  });
  const type = types.data?.find((t) => t.id === exam.examination_type_id);
  const source = paper ?? type;
  const text = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
  const [form, setForm] = useState(() => ({
    subject_id: paper?.subject_id ?? '',
    exam_date: paper?.exam_date ?? '',
    start_time: paper?.start_time?.slice(0, 5) ?? '',
    end_time: paper?.end_time?.slice(0, 5) ?? '',
    venue: paper?.venue ?? '',
    passing_marks: paper ? text(paper.passing_marks) : '',
    custom: paper !== null,
    internal_on: paper ? paper.internal_max_marks !== null : true,
    internal_max_marks: text(paper?.internal_max_marks),
    internal_passing_marks: text(paper?.internal_passing_marks),
    external_on: paper ? paper.external_max_marks !== null : true,
    external_max_marks: text(paper?.external_max_marks),
    external_passing_marks: text(paper?.external_passing_marks),
  }));
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const taken = new Set(exam.papers.map((p) => p.subject_id));
  const course = options.data?.semesters.find((s) => s.id === exam.semester_id)?.course_id;
  const subjects = (options.data?.subjects ?? []).filter(
    (s) => s.course_id === course && s.semester_number === exam.semester_number && !taken.has(s.id),
  );
  const save = useMutation({
    mutationFn: () => {
      const body: ExamPaperInput = {
        exam_date: form.exam_date || null,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        venue: form.venue || null,
      };
      if (form.custom) {
        body.internal_max_marks = form.internal_on ? form.internal_max_marks : null;
        body.internal_passing_marks = form.internal_on ? form.internal_passing_marks : null;
        body.external_max_marks = form.external_on ? form.external_max_marks : null;
        body.external_passing_marks = form.external_on ? form.external_passing_marks : null;
      }
      if (form.passing_marks) body.passing_marks = form.passing_marks;
      if (paper) return api.exams.admin.updatePaper(paper.id, body);
      return api.exams.admin.addPaper(exam.id, { ...body, subject_id: form.subject_id });
    },
    onSuccess: (data) => {
      onSaved(data);
      toast.success(paper ? 'Paper saved' : 'Paper added');
      onClose();
    },
  });
  const errors = fieldErrorsOf(save.error);

  return (
    <FormModal
      open
      title={paper ? `Edit ${paper.subject_code}` : 'Add paper'}
      submitLabel={paper ? 'Save paper' : 'Add paper'}
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      size="lg"
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      {paper ? null : (
        <SelectField
          label="Subject"
          placeholder={subjects.length ? 'Choose a subject' : 'Every subject is already added'}
          options={subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          value={form.subject_id}
          error={errors.subject_id}
          onChange={(e) => set('subject_id', e.target.value)}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-4">
        <TextField
          label="Date"
          type="date"
          value={form.exam_date}
          error={errors.exam_date}
          onChange={(e) => set('exam_date', e.target.value)}
        />
        <TextField
          label="Starts"
          type="time"
          value={form.start_time}
          error={errors.start_time}
          onChange={(e) => set('start_time', e.target.value)}
        />
        <TextField
          label="Ends"
          type="time"
          value={form.end_time}
          error={errors.end_time}
          onChange={(e) => set('end_time', e.target.value)}
        />
        <TextField
          label="Venue"
          value={form.venue}
          error={errors.venue}
          onChange={(e) => set('venue', e.target.value)}
        />
      </div>
      <fieldset className="rounded-card border border-line p-4">
        <legend className="px-1 text-sm font-medium text-ink">Marks</legend>
        {!paper ? (
          <CheckboxField
            label={
              source
                ? `Use the ${type?.name ?? 'type'} defaults: internal ${partText(
                    source.internal_max_marks,
                    source.internal_passing_marks,
                  )}, external ${partText(source.external_max_marks, source.external_passing_marks)}`
                : 'Use the examination type defaults'
            }
            checked={!form.custom}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                custom: !e.target.checked,
                internal_on: type ? type.has_internal : f.internal_on,
                internal_max_marks: text(type?.internal_max_marks),
                internal_passing_marks: text(type?.internal_passing_marks),
                external_on: type ? type.has_external : f.external_on,
                external_max_marks: text(type?.external_max_marks),
                external_passing_marks: text(type?.external_passing_marks),
              }))
            }
          />
        ) : null}
        {form.custom ? (
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {(['internal', 'external'] as const).map((part) => (
              <div key={part} className="flex flex-col gap-3">
                <CheckboxField
                  label={part === 'internal' ? 'Internal part' : 'External part'}
                  checked={form[`${part}_on`]}
                  onChange={(e) => set(`${part}_on`, e.target.checked)}
                />
                {form[`${part}_on`] ? (
                  <div className="grid grid-cols-2 gap-3">
                    <TextField
                      label="Maximum"
                      inputMode="decimal"
                      value={form[`${part}_max_marks`]}
                      error={errors[`${part}_max_marks`]}
                      onChange={(e) => set(`${part}_max_marks`, e.target.value)}
                    />
                    <TextField
                      label="Passing"
                      inputMode="decimal"
                      value={form[`${part}_passing_marks`]}
                      error={errors[`${part}_passing_marks`]}
                      onChange={(e) => set(`${part}_passing_marks`, e.target.value)}
                    />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        <TextField
          className="mt-3"
          label="Overall passing marks (optional)"
          inputMode="decimal"
          hint="Leave empty to use the sum of the parts' passing marks."
          value={form.passing_marks}
          error={errors.passing_marks}
          onChange={(e) => set('passing_marks', e.target.value)}
        />
      </fieldset>
    </FormModal>
  );
}

// ------------------------------------------------------------------ marks progress

function MarksSection({ exam }: { exam: ExaminationDetail }) {
  if (exam.status === 'draft') {
    return (
      <Alert tone="info" title="Marks entry has not opened">
        Schedule the examination to open marks entry for the subject teachers.
      </Alert>
    );
  }
  const sheets = exam.papers.flatMap((p) => (p.sheets ?? []).map((s) => ({ paper: p, sheet: s })));
  return (
    <Card>
      <CardHeader
        icon={ClipboardPen}
        title="Marks entry"
        description={`${exam.readiness.submitted} of ${exam.readiness.sheets} mark sheets submitted. Open a sheet to review, correct or reopen it.`}
      />
      {sheets.length === 0 ? (
        <EmptyState
          title="No mark sheets"
          description="Add papers, and enroll students in this semester."
        />
      ) : (
        <Table caption="Mark sheets">
          <thead>
            <tr>
              <Th>Subject</Th>
              <Th>Class</Th>
              <Th>Teacher</Th>
              <Th>Entered</Th>
              <Th>Status</Th>
              <Th>
                <span className="sr-only">Open</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {sheets.map(({ paper, sheet }) => (
              <Tr key={`${paper.id}-${sheet.division_id}`}>
                <Td>
                  <span className="font-medium text-ink">{paper.subject_code}</span>
                  <span className="block text-xs text-ink-muted">{paper.subject_name}</span>
                </Td>
                <Td>{sheet.division_name}</Td>
                <Td>{sheet.teachers ?? <span className="text-ink-muted">Not assigned</span>}</Td>
                <Td className="tabular-nums">
                  {sheet.entered} / {sheet.students}
                </Td>
                <Td>
                  <Badge tone={sheet.status === 'submitted' ? 'success' : 'warning'}>
                    {SHEET_STATUS_LABEL[sheet.status]}
                  </Badge>
                  {sheet.reopen_count ? (
                    <span className="block text-xs text-ink-muted">
                      Reopened {sheet.reopen_count}×
                    </span>
                  ) : null}
                </Td>
                <Td>
                  <Link
                    to={`/marks/${paper.id}/${sheet.division_id}`}
                    className="font-medium text-brand-700 hover:underline"
                    aria-label={`Open ${paper.subject_code} ${sheet.division_name} marks`}
                  >
                    Open
                  </Link>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ results

function ResultsSection({
  exam,
  canPublish,
  onChange,
}: {
  exam: ExaminationDetail;
  canPublish: boolean;
  onChange(data?: ExaminationDetail): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const preview = useQuery({
    queryKey: examKeys.results(exam.id),
    queryFn: ({ signal }) => api.exams.admin.results(exam.id, signal),
    enabled: exam.status === 'scheduled' || exam.status === 'published',
  });
  const publish = useMutation({
    mutationFn: () => api.exams.admin.publish(exam.id),
    onSuccess: (data) => {
      onChange(data);
      void queryClient.invalidateQueries({ queryKey: examKeys.results(exam.id) });
      setConfirming(false);
      toast.success(
        `Results published. ${data.publication?.notifications ?? 0} notifications queued for students and parents.`,
      );
    },
  });
  if (exam.status === 'draft' || exam.status === 'cancelled') {
    return (
      <Alert tone="info" title="No results">
        {exam.status === 'draft'
          ? 'Results are calculated once the examination is scheduled and marks are entered.'
          : 'This examination was cancelled.'}
      </Alert>
    );
  }
  return (
    <QueryBlock query={preview} label="results">
      {(data) => (
        <>
          {exam.status === 'scheduled' ? (
            data.readiness.ready ? (
              <Alert
                tone="success"
                title="Ready to publish"
                className="mb-4"
                action={
                  canPublish ? (
                    <Button
                      leadingIcon={<Send className="size-4" aria-hidden />}
                      onClick={() => setConfirming(true)}
                    >
                      Publish results
                    </Button>
                  ) : undefined
                }
              >
                Every mark sheet is submitted. Students and parents see nothing until you publish.
              </Alert>
            ) : (
              <Alert tone="warning" title="Not ready to publish" className="mb-4">
                <ul className="list-disc pl-5">
                  {data.readiness.issues.slice(0, 10).map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
                {data.readiness.issues.length > 10
                  ? `and ${data.readiness.issues.length - 10} more.`
                  : null}
              </Alert>
            )
          ) : null}
          <StatGrid columns={4} className="mb-6">
            <StatCard
              label="Students"
              value={data.statistics.students}
              icon={UsersRound}
              tone="brand"
            />
            <StatCard
              label="Passed"
              value={data.statistics.passed}
              icon={CircleCheck}
              tone="success"
            />
            <StatCard
              label="Failed"
              value={data.statistics.failed}
              icon={CircleX}
              tone={data.statistics.failed ? 'danger' : 'neutral'}
            />
            <StatCard
              label="Pass rate"
              value={
                data.statistics.pass_percentage === null
                  ? '–'
                  : `${formatMarks(data.statistics.pass_percentage)}%`
              }
              icon={ChartColumn}
              tone="accent"
            />
          </StatGrid>
          <Card>
            <CardHeader
              icon={Trophy}
              tone={exam.status === 'published' ? 'success' : 'warning'}
              title={exam.status === 'published' ? 'Published results' : 'Provisional results'}
              description="Calculated by the server from the marks and the grading scheme."
            />
            <Table caption="Results by student">
              <thead>
                <tr>
                  <Th>Student</Th>
                  <Th>Class</Th>
                  {data.papers.map((p) => (
                    <Th key={p.id} className="text-right">
                      {p.subject_code}
                    </Th>
                  ))}
                  <Th className="text-right">Total</Th>
                  <Th className="text-right">%</Th>
                  <Th>Grade</Th>
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody>
                {data.students.map((s) => (
                  <Tr key={s.student_id}>
                    <Td>
                      <PersonCell name={s.full_name} detail={s.enrollment_no} />
                    </Td>
                    <Td>
                      {s.division_code} · {s.roll_no}
                    </Td>
                    {s.subjects.map((sub) => (
                      <Td
                        key={sub.examination_subject_id}
                        className={cx('text-right tabular-nums', !sub.passed && 'text-danger')}
                      >
                        {sub.absent ? 'AB' : formatMarks(sub.total)}
                      </Td>
                    ))}
                    <Td className="text-right tabular-nums">
                      {formatMarks(s.total_obtained)} / {formatMarks(s.total_max)}
                    </Td>
                    <Td className="text-right tabular-nums">{formatMarks(s.percentage)}</Td>
                    <Td>{s.grade}</Td>
                    <Td>
                      {s.complete ? (
                        <Badge tone={RESULT_TONE[s.result]}>{RESULT_LABEL[s.result]}</Badge>
                      ) : (
                        <Badge tone="warning">Incomplete</Badge>
                      )}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </Card>
          <ConfirmDialog
            open={confirming}
            title={`Publish the results of ${exam.name}?`}
            confirmLabel="Publish results"
            tone="primary"
            busy={publish.isPending}
            onConfirm={() => publish.mutate()}
            onCancel={() => setConfirming(false)}
          >
            {data.statistics.students} students ({data.statistics.passed} passed,{' '}
            {data.statistics.failed} failed). Each student with an account and every linked parent
            who receives notifications gets a personal message. After publishing, marks can only be
            corrected with a reason, and families are told of the revision.
            {publish.isError ? (
              <span className="mt-2 block text-danger">{problemText(publish.error)}</span>
            ) : null}
          </ConfirmDialog>
        </>
      )}
    </QueryBlock>
  );
}

function HistorySection({ exam }: { exam: ExaminationDetail }) {
  const { api } = useAuth();
  const history = useQuery({
    queryKey: examKeys.publications(exam.id),
    queryFn: ({ signal }) => api.exams.admin.publications(exam.id, signal),
  });
  return (
    <Card>
      <CardHeader
        icon={History}
        tone="info"
        title="Publication history"
        description="Every publication and revision, kept permanently."
      />
      <QueryBlock query={history} label="publication history">
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState title="Not published yet" description="Publications will appear here." />
          ) : (
            <Table caption="Publication history">
              <thead>
                <tr>
                  <Th>Version</Th>
                  <Th>When and by</Th>
                  <Th>Students</Th>
                  <Th>Reason and students affected</Th>
                  <Th>Notifications</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Tr key={r.id}>
                    <Td>
                      v{r.version}{' '}
                      <Badge tone={r.action === 'published' ? 'success' : 'warning'}>
                        {r.action === 'published' ? 'Published' : 'Revised'}
                      </Badge>
                    </Td>
                    <Td>
                      {formatDateTime(r.published_at)}
                      <span className="block text-xs text-ink-muted">{r.published_by_name}</span>
                    </Td>
                    <Td className="tabular-nums">
                      {r.student_count} ({r.passed_count} passed, {r.failed_count} failed)
                    </Td>
                    <Td>
                      {r.reason ?? 'First publication'}
                      {r.action === 'revised' ? (
                        <span className="block text-xs text-ink-muted">
                          {r.affected.map((a) => a.full_name).join(', ')}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="tabular-nums">{r.notification_count}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )
        }
      </QueryBlock>
    </Card>
  );
}

// ------------------------------------------------------------------ dialogs

function EditExamModal({ exam, onClose }: { exam: ExaminationDetail; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const published = exam.status === 'published';
  const schemes = useQuery({
    queryKey: examKeys.schemes,
    queryFn: ({ signal }) => api.exams.admin.grading.list(signal),
    enabled: !published,
  });
  const [form, setForm] = useState({
    name: exam.name,
    starts_on: exam.starts_on ?? '',
    ends_on: exam.ends_on ?? '',
    grading_scheme_id: exam.grading_scheme_id,
    description: exam.description ?? '',
  });
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const save = useMutation({
    mutationFn: () => {
      const body: ExaminationInput = { name: form.name, description: form.description || null };
      if (!published) {
        body.starts_on = form.starts_on || null;
        body.ends_on = form.ends_on || null;
        if (form.grading_scheme_id !== exam.grading_scheme_id)
          body.grading_scheme_id = form.grading_scheme_id;
      }
      return api.exams.admin.update(exam.id, body);
    },
    onSuccess: (data) => {
      queryClient.setQueryData(examKeys.detail(exam.id), data);
      void queryClient.invalidateQueries({ queryKey: examKeys.all });
      toast.success('Examination saved');
      onClose();
    },
  });
  const errors = fieldErrorsOf(save.error);
  return (
    <FormModal
      open
      title={`Edit ${exam.name}`}
      submitLabel="Save examination"
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <TextField
        label="Name"
        value={form.name}
        error={errors.name}
        onChange={(e) => set('name', e.target.value)}
      />
      {published ? null : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="First day"
              type="date"
              value={form.starts_on}
              error={errors.starts_on}
              onChange={(e) => set('starts_on', e.target.value)}
            />
            <TextField
              label="Last day"
              type="date"
              value={form.ends_on}
              error={errors.ends_on}
              onChange={(e) => set('ends_on', e.target.value)}
            />
          </div>
          <SelectField
            label="Grading scheme"
            options={(schemes.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            value={form.grading_scheme_id}
            error={errors.grading_scheme_id}
            onChange={(e) => set('grading_scheme_id', e.target.value)}
          />
        </>
      )}
      <TextAreaField
        label="Notes for students and parents (optional)"
        rows={2}
        value={form.description}
        error={errors.description}
        onChange={(e) => set('description', e.target.value)}
      />
    </FormModal>
  );
}

function CancelExamModal({
  exam,
  onClose,
  onDone,
}: {
  exam: ExaminationDetail;
  onClose(): void;
  onDone(data: ExaminationDetail): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => api.exams.admin.cancel(exam.id, reason),
    onSuccess: (data) => {
      onDone(data);
      toast.success('Examination cancelled');
      onClose();
    },
  });
  const errors = fieldErrorsOf(cancel.error);
  return (
    <FormModal
      open
      title={`Cancel ${exam.name}?`}
      description="The examination stays on record as cancelled. Marks already entered are kept."
      submitLabel="Cancel examination"
      busy={cancel.isPending}
      error={
        cancel.isError && Object.keys(errors).length === 0 ? problemText(cancel.error) : undefined
      }
      onSubmit={() => cancel.mutate()}
      onClose={onClose}
    >
      <TextAreaField
        label="Reason"
        rows={3}
        value={reason}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormModal>
  );
}
