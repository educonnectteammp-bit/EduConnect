import {
  ApiClientError,
  type AttendanceOptions,
  type AttendanceSessionDetail,
  type AttendanceSheet,
  type AttendanceStatus,
  type EditRights,
  type RecordInput,
  type RollStudent,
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
  EmptyState,
  Modal,
  SelectField,
  Table,
  TableSkeleton,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
  fieldStyles,
  cx,
  ErrorState,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarX, CheckCheck, ClipboardCheck, History, BookOpen, Users } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AdminHeader, QueryBlock, PersonCell, AttendanceCounts } from '../../components/ListParts';
import { fieldErrorsOf, problemText } from '../../lib/admin';
import {
  ATTENDANCE_STATUSES,
  STATUS_LABEL,
  STATUS_SHORT,
  attendanceKeys,
  classChoices,
  policySentence,
  settleSelection,
  useAttendanceOptions,
  type ClassSelection,
} from '../../lib/attendance';

/**
 * Take attendance: academic year → semester → division → subject → date and period,
 * then mark each enrolled student Present, Absent or Approved leave. If attendance
 * was already taken for that lecture the saved sheet opens for correction instead
 * (the server decides who may still change it and whether a reason is needed).
 */
export function TakeAttendancePage() {
  const options = useAttendanceOptions();
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Attendance' }, { label: 'Take attendance' }]}
        title="Take attendance"
        description="Choose the class and lecture, then mark every student."
      />
      <QueryBlock query={options} label="list of your classes">
        {(data) =>
          data.classes.length === 0 ? (
            <Card>
              <EmptyState
                icon={<ClipboardCheck className="size-5" aria-hidden />}
                title="No classes to take attendance for"
                description="Attendance can be taken once a subject or class-teacher assignment is set up for you."
              />
            </Card>
          ) : (
            <AttendanceWorkspace options={data} />
          )
        }
      </QueryBlock>
    </>
  );
}

function AttendanceWorkspace({ options }: { options: AttendanceOptions }) {
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();
  const raw: ClassSelection = {
    year: params.get('year') ?? '',
    semester: params.get('semester') ?? '',
    division: params.get('division') ?? '',
    subject: params.get('subject') ?? '',
  };
  // A link may name only the division and subject: work out the levels above it.
  const linked = options.classes.find(
    (c) => c.division_id === raw.division && (!raw.subject || c.subject_id === raw.subject),
  );
  const seeded =
    linked && !raw.year
      ? { ...raw, year: linked.academic_year_id, semester: linked.semester_id }
      : raw;
  const sel = settleSelection(options.classes, seeded);
  const choices = classChoices(options.classes, sel);
  const date = params.get('date') || options.today;
  const period = Math.min(
    Math.max(1, Number(params.get('period')) || 1),
    Math.max(1, options.periods_per_day),
  );

  function update(changes: Partial<ClassSelection & { date: string; period: string }>) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        const merged = settleSelection(options.classes, { ...sel, ...changes });
        for (const key of ['year', 'semester', 'division', 'subject'] as const) {
          next.set(key, merged[key]);
        }
        if (changes.date !== undefined) next.set('date', changes.date);
        if (changes.period !== undefined) next.set('period', changes.period);
        return next;
      },
      { replace: true },
    );
  }

  const query = {
    division_id: sel.division,
    subject_id: sel.subject,
    date,
    period,
  };
  const ready = Boolean(sel.division && sel.subject && /^\d{4}-\d{2}-\d{2}$/.test(date));
  const sheet = useQuery({
    queryKey: attendanceKeys.sheet(query),
    queryFn: ({ signal }) => api.attendance.sheet(query, signal),
    enabled: ready,
  });

  const periods = Array.from({ length: options.periods_per_day }, (_, i) => ({
    value: String(i + 1),
    label: `Period ${i + 1}`,
  }));

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader
          icon={BookOpen}
          title="Class and lecture"
          description={options.policy ? policySentence(options.policy) : undefined}
        />
        <CardBody className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <SelectField
            label="Academic year"
            options={choices.years}
            value={sel.year}
            onChange={(e) => update({ year: e.target.value, semester: '', division: '' })}
          />
          <SelectField
            label="Semester"
            options={choices.semesters}
            value={sel.semester}
            onChange={(e) => update({ semester: e.target.value, division: '' })}
          />
          <SelectField
            label="Division"
            options={choices.divisions}
            value={sel.division}
            onChange={(e) => update({ division: e.target.value })}
          />
          <SelectField
            label="Subject"
            options={choices.subjects}
            value={sel.subject}
            onChange={(e) => update({ subject: e.target.value })}
          />
          <TextField
            label="Date"
            type="date"
            value={date}
            max={options.today}
            onChange={(e) => e.target.value && update({ date: e.target.value })}
          />
          <SelectField
            label="Lecture"
            options={periods}
            value={String(period)}
            onChange={(e) => update({ period: e.target.value })}
          />
        </CardBody>
      </Card>

      {!ready ? null : sheet.isPending ? (
        <Card>
          <TableSkeleton rows={8} columns={4} label="Loading students" />
        </Card>
      ) : sheet.isError ? (
        <ErrorState
          title="The class list could not be loaded"
          message={problemText(sheet.error)}
          onRetry={() => void sheet.refetch()}
        />
      ) : (
        <SheetEditor
          // A new lecture or a saved one starts from a clean form.
          key={`${sheet.data.exists ? sheet.data.session.id : 'new'}:${JSON.stringify(query)}`}
          sheet={sheet.data}
          today={options.today}
          lecture={{ ...query }}
        />
      )}
    </div>
  );
}

type Marks = Record<string, { status: AttendanceStatus; remarks: string }>;

function initialMarks(sheet: AttendanceSheet): Marks {
  const marks: Marks = {};
  if (sheet.exists) {
    for (const r of sheet.session.records) {
      marks[r.student_id] = { status: r.status, remarks: r.remarks ?? '' };
    }
    for (const s of sheet.session.unrecorded_students) {
      marks[s.student_id] = { status: 'present', remarks: '' };
    }
  } else {
    for (const s of sheet.students) marks[s.student_id] = { status: 'present', remarks: '' };
  }
  return marks;
}

function SheetEditor({
  sheet,
  today,
  lecture,
}: {
  sheet: AttendanceSheet;
  today: string;
  lecture: { division_id: string; subject_id: string; date: string; period: number };
}) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const session: AttendanceSessionDetail | null = sheet.exists ? sheet.session : null;
  const rights: EditRights = sheet.exists ? sheet.session.rights : sheet.rights;
  const students: RollStudent[] = sheet.exists
    ? [...sheet.session.records, ...sheet.session.unrecorded_students]
    : sheet.students;
  const original = useMemo(() => initialMarks(sheet), [sheet]);
  const [marks, setMarks] = useState<Marks>(original);
  const [topic, setTopic] = useState(session?.topic ?? '');
  const [reason, setReason] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => setMarks(original), [original]);

  const cancelled = session?.status === 'cancelled';
  const editable = rights.can_edit && !cancelled;
  const changed = students.filter((s) => {
    const before = original[s.student_id];
    const now = marks[s.student_id];
    return (
      !session ||
      !session.records.some((r) => r.student_id === s.student_id) ||
      before?.status !== now?.status ||
      (before?.remarks ?? '') !== (now?.remarks ?? '')
    );
  });
  const topicChanged = (session?.topic ?? '') !== topic.trim();
  const count = (status: AttendanceStatus) =>
    students.filter((s) => marks[s.student_id]?.status === status).length;
  const counts = {
    present: count('present'),
    absent: count('absent'),
    approved_leave: count('approved_leave'),
  };

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: attendanceKeys.all });
    void queryClient.invalidateQueries({ queryKey: attendanceKeys.teacherDashboard });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'dashboard'] });
  }

  function records(list: RollStudent[]): RecordInput[] {
    return list.map((s) => ({
      student_id: s.student_id,
      status: marks[s.student_id]?.status ?? 'present',
      remarks: marks[s.student_id]?.remarks.trim() || null,
    }));
  }

  function onError(title: string) {
    return (error: unknown) => {
      setErrors(fieldErrorsOf(error));
      if (error instanceof ApiClientError && error.code === 'attendance_exists') {
        toast.error(
          title,
          'Attendance was already taken for this lecture. Showing the saved sheet.',
        );
        refresh();
        return;
      }
      toast.error(title, problemText(error));
    };
  }

  const save = useMutation({
    mutationFn: () =>
      session
        ? api.attendance.updateSession(session.id, {
            records: records(changed),
            ...(topicChanged ? { topic: topic.trim() || null } : {}),
            reason: reason.trim() || null,
          })
        : api.attendance.createSession({
            division_id: lecture.division_id,
            subject_id: lecture.subject_id,
            session_date: lecture.date,
            period_no: lecture.period,
            topic: topic.trim() || null,
            records: records(students),
            reason: reason.trim() || null,
          }),
    onSuccess: (saved) => {
      setErrors({});
      setReason('');
      toast.success(
        session ? 'Attendance corrected' : 'Attendance saved',
        `${saved.counts.present} present, ${saved.counts.absent} absent, ${saved.counts.approved_leave} on approved leave.`,
      );
      refresh();
    },
    onError: onError('Attendance was not saved'),
  });

  const cancel = useMutation({
    mutationFn: (why: string) =>
      session
        ? api.attendance.cancelSession(session.id, why)
        : api.attendance.createSession({
            division_id: lecture.division_id,
            subject_id: lecture.subject_id,
            session_date: lecture.date,
            period_no: lecture.period,
            topic: topic.trim() || null,
            cancelled: true,
            cancel_reason: why,
            reason: reason.trim() || null,
          }),
    onSuccess: () => {
      setCancelOpen(false);
      toast.success('Lecture recorded as cancelled', 'It is left out of every percentage.');
      refresh();
    },
    onError: onError('The lecture was not cancelled'),
  });

  const title = sheet.exists
    ? `${sheet.session.subject.code} · ${sheet.session.division.code}`
    : `${sheet.subject.code} · ${sheet.division.code}`;
  const when = `${formatDate(lecture.date)} · Lecture ${lecture.period}${
    lecture.date === today ? ' · today' : ''
  }`;

  return (
    <Card>
      <CardHeader
        icon={Users}
        tone={cancelled ? 'warning' : session ? 'success' : 'accent'}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {title}
            {session ? (
              cancelled ? (
                <Badge tone="warning">Cancelled</Badge>
              ) : (
                <Badge tone="success">Saved</Badge>
              )
            ) : (
              <Badge>Not taken yet</Badge>
            )}
          </span>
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
        actions={
          session ? (
            <Link
              to={`/attendance/records/${session.id}`}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline"
            >
              <History className="size-4" aria-hidden />
              Change history
            </Link>
          ) : null
        }
      />

      <CardBody className="grid gap-4">
        {cancelled ? (
          <Alert tone="warning" title="This lecture was cancelled">
            {session?.cancel_reason} Its attendance is kept for the record but not counted.
          </Alert>
        ) : !rights.can_edit ? (
          <Alert tone="warning" title="Attendance cannot be changed">
            {rights.message}
          </Alert>
        ) : rights.reason_required ? (
          <Alert tone="info" title="A reason is needed">
            {rights.message} The change is recorded with your name.
          </Alert>
        ) : session && rights.deadline ? (
          <p className="text-sm text-ink-muted">
            You can correct this attendance until {formatDateTime(rights.deadline)}.
          </p>
        ) : null}

        {students.length === 0 ? (
          <EmptyState
            title="No students are enrolled in this division"
            description="Enrol students in the division before taking attendance."
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-live="polite">
                <AttendanceCounts counts={counts} />
                <span className="text-sm text-ink-muted">{students.length} enrolled</span>
              </div>
              {editable ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={<CheckCheck className="size-4" aria-hidden />}
                    onClick={() =>
                      setMarks((m) =>
                        Object.fromEntries(
                          Object.entries(m).map(([id, v]) => [id, { ...v, status: 'present' }]),
                        ),
                      )
                    }
                  >
                    Mark all present
                  </Button>
                </div>
              ) : null}
            </div>
            <Table
              className="border-y border-line/70 max-sm:-mx-5 max-sm:w-[calc(100%+2.5rem)] sm:rounded-control sm:border-x"
              caption={`Attendance for ${title}, ${when}`}
            >
              <thead>
                <tr>
                  <Th>Student</Th>
                  <Th className="w-16">Roll</Th>
                  <Th>Status and remarks</Th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <Tr
                    key={s.student_id}
                    className={cx(marks[s.student_id]?.status === 'absent' && 'bg-danger-soft/40')}
                  >
                    <Td className="@min-[36rem]/table:min-w-56">
                      <PersonCell
                        name={s.full_name}
                        detail={
                          <>
                            <span className="@min-[36rem]/table:hidden">
                              Roll {s.roll_no ?? '–'} ·{' '}
                            </span>
                            {s.enrollment_no}
                          </>
                        }
                      />
                    </Td>
                    <Td className="tabular-nums @max-[35.99rem]/table:hidden!">
                      {s.roll_no ?? '–'}
                    </Td>
                    <Td data-wide className="w-full">
                      <div className="flex items-center gap-2">
                        <StatusPicker
                          name={s.full_name}
                          value={marks[s.student_id]?.status ?? 'present'}
                          disabled={!editable}
                          onChange={(status) =>
                            setMarks((m) => ({
                              ...m,
                              [s.student_id]: { remarks: '', ...m[s.student_id], status },
                            }))
                          }
                        />
                        <input
                          aria-label={`Remarks for ${s.full_name}`}
                          placeholder="Remarks"
                          className={fieldStyles({
                            className: 'h-10 min-w-0 flex-1 px-3',
                          })}
                          maxLength={300}
                          disabled={!editable}
                          value={marks[s.student_id]?.remarks ?? ''}
                          onChange={(e) =>
                            setMarks((m) => ({
                              ...m,
                              [s.student_id]: {
                                status: m[s.student_id]?.status ?? 'present',
                                remarks: e.target.value,
                              },
                            }))
                          }
                        />
                      </div>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </>
        )}

        {editable && students.length > 0 ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <TextField
              label="Topic taught (optional)"
              value={topic}
              maxLength={300}
              onChange={(e) => setTopic(e.target.value)}
              error={errors.topic}
            />
            <TextAreaField
              label={rights.reason_required ? 'Reason for the change' : 'Reason (optional)'}
              hint={
                session
                  ? 'Kept in the change history with your name.'
                  : 'For a late entry, say why it is being entered now.'
              }
              rows={2}
              maxLength={500}
              required={rights.reason_required}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              error={errors.reason}
            />
          </div>
        ) : null}

        {errors.records ? <Alert tone="danger">{errors.records}</Alert> : null}

        {editable ? (
          <div className="flex flex-wrap justify-between gap-3 border-t border-line pt-4">
            <Button
              variant="ghost"
              leadingIcon={<CalendarX className="size-4" aria-hidden />}
              onClick={() => setCancelOpen(true)}
            >
              Lecture did not take place
            </Button>
            {students.length > 0 ? (
              <Button
                loading={save.isPending}
                disabled={
                  (session !== null && changed.length === 0 && !topicChanged) ||
                  (rights.reason_required && reason.trim() === '')
                }
                onClick={() => save.mutate()}
              >
                {session
                  ? `Save corrections${changed.length ? ` (${changed.length})` : ''}`
                  : 'Save attendance'}
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardBody>

      <CancelLectureModal
        open={cancelOpen}
        busy={cancel.isPending}
        error={errors.cancel_reason ?? errors.reason}
        hasRecords={session !== null}
        onClose={() => setCancelOpen(false)}
        onConfirm={(why) => cancel.mutate(why)}
      />
    </Card>
  );
}

/** Three-way choice per student, as a radio group (keyboard: arrow keys). */
function StatusPicker({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string;
  value: AttendanceStatus;
  disabled: boolean;
  onChange(status: AttendanceStatus): void;
}) {
  const group = useId();
  const tone: Record<AttendanceStatus, string> = {
    present:
      'peer-checked:bg-success-solid peer-checked:text-white peer-checked:border-success-solid',
    absent: 'peer-checked:bg-danger-solid peer-checked:text-white peer-checked:border-danger-solid',
    approved_leave:
      'peer-checked:bg-info-solid peer-checked:text-white peer-checked:border-info-solid',
  };
  return (
    <div
      role="radiogroup"
      aria-label={`Attendance for ${name}`}
      className="inline-flex shrink-0 gap-1.5"
    >
      {ATTENDANCE_STATUSES.map((status) => (
        <label key={status} className="relative">
          <input
            type="radio"
            name={group}
            value={status}
            checked={value === status}
            disabled={disabled}
            onChange={() => onChange(status)}
            aria-label={STATUS_LABEL[status]}
            className="peer sr-only"
          />
          <span
            title={STATUS_LABEL[status]}
            className={`flex h-10 min-w-11 cursor-pointer items-center justify-center rounded-control border border-line-strong bg-surface px-2 text-sm font-semibold text-ink-muted peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-600 peer-disabled:cursor-not-allowed peer-disabled:opacity-70 ${tone[status]}`}
          >
            <span aria-hidden>{STATUS_SHORT[status]}</span>
            <span className="sr-only">{STATUS_LABEL[status]}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function CancelLectureModal({
  open,
  busy,
  error,
  hasRecords,
  onClose,
  onConfirm,
}: {
  open: boolean;
  busy: boolean;
  error?: string;
  hasRecords: boolean;
  onClose(): void;
  onConfirm(reason: string): void;
}) {
  const [why, setWhy] = useState('');
  useEffect(() => {
    if (open) setWhy('');
  }, [open]);
  return (
    <Modal
      open={open}
      title="Record the lecture as cancelled"
      description={
        hasRecords
          ? 'The marks already saved are kept for the record, but this lecture stops counting towards any percentage.'
          : 'No attendance is taken; the lecture is not counted towards any percentage.'
      }
      size="sm"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep the lecture
          </Button>
          <Button loading={busy} disabled={why.trim() === ''} onClick={() => onConfirm(why.trim())}>
            Record as cancelled
          </Button>
        </>
      }
    >
      <TextAreaField
        label="Why did the lecture not take place?"
        rows={3}
        maxLength={500}
        required
        value={why}
        onChange={(e) => setWhy(e.target.value)}
        error={error}
      />
    </Modal>
  );
}
