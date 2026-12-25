import type { MarkEntryInput, MarkRow, MarkSheet, SheetStatus } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  cx,
  DialogPresence,
  EmptyState,
  fieldStyles,
  FilterBar,
  SelectField,
  Table,
  Td,
  TextAreaField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardPen, History, RotateCcw, Save, Send } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, QueryBlock, PersonCell } from '../../components/ListParts';
import { fieldErrorsOf, problemText } from '../../lib/admin';
import {
  EXAM_STATUS_LABEL,
  RESULT_LABEL,
  SHEET_STATUS_LABEL,
  examKeys,
  formatMarks,
  partText,
} from '../../lib/exams';

// ------------------------------------------------------------------ list

/** The mark sheets the signed-in person can open: their subjects for a teacher. */
export function MarkSheetsPage() {
  const { api, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') ?? '') as SheetStatus | '';
  const query = { status };
  const sheets = useQuery({
    queryKey: examKeys.sheets(query),
    queryFn: ({ signal }) => api.exams.sheets.list(query, signal),
  });
  const isTeacher = user?.role === 'TEACHER';
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Examinations' }, { label: 'Marks entry' }]}
        title="Marks entry"
        description={
          isTeacher
            ? 'Enter internal and external marks for the subjects you teach, then submit each sheet.'
            : 'Every mark sheet of scheduled and published examinations.'
        }
      />
      <Card>
        <FilterBar>
          <SelectField
            label="Status"
            placeholder="All sheets"
            options={[
              { value: 'draft', label: 'Not submitted' },
              { value: 'submitted', label: 'Submitted' },
            ]}
            value={status}
            onChange={(e) => setParams(e.target.value ? { status: e.target.value } : {})}
          />
        </FilterBar>
        <QueryBlock query={sheets} label="mark sheets">
          {(rows) =>
            rows.length === 0 ? (
              <EmptyState
                icon={<ClipboardPen className="size-5" aria-hidden />}
                title="No mark sheets"
                description={
                  isTeacher
                    ? 'Sheets appear here when an examination of a subject you teach is scheduled.'
                    : 'Schedule an examination to open marks entry.'
                }
              />
            ) : (
              <Table caption="Mark sheets">
                <thead>
                  <tr>
                    <Th>Examination</Th>
                    <Th>Subject</Th>
                    <Th>Class</Th>
                    <Th>Date</Th>
                    <Th>Entered</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <Tr key={`${r.examination_subject_id}-${r.division_id}`}>
                      <Td>
                        <span className="font-medium text-ink">{r.examination_name}</span>
                        <span className="block text-xs text-ink-muted">
                          {r.exam_type_name} · {r.course_code} Sem {r.semester_number}
                        </span>
                      </Td>
                      <Td>
                        <Link
                          to={`/marks/${r.examination_subject_id}/${r.division_id}`}
                          className="font-medium text-ink hover:text-brand-700 hover:underline"
                        >
                          {r.subject_code} · {r.subject_name}
                        </Link>
                      </Td>
                      <Td>{r.division_name}</Td>
                      <Td>{r.exam_date ? formatDate(r.exam_date) : '–'}</Td>
                      <Td className="tabular-nums">
                        {r.entered} / {r.students}
                      </Td>
                      <Td>
                        {r.examination_status === 'published' ? (
                          <Badge tone="success">Results published</Badge>
                        ) : (
                          <Badge tone={r.status === 'submitted' ? 'success' : 'warning'}>
                            {SHEET_STATUS_LABEL[r.status]}
                          </Badge>
                        )}
                        {r.status === 'draft' && r.reopen_count ? (
                          <span className="block text-xs text-ink-muted">
                            Reopened: {r.reopen_reason}
                          </span>
                        ) : null}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )
          }
        </QueryBlock>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ one sheet

interface Draft {
  internal: string;
  external: string;
  internal_absent: boolean;
  external_absent: boolean;
  remarks: string;
}

const text = (v: number | null) => (v === null ? '' : String(v));

function draftOf(row: MarkRow): Draft {
  return {
    internal: text(row.internal_marks),
    external: text(row.external_marks),
    internal_absent: Boolean(row.internal_absent),
    external_absent: Boolean(row.external_absent),
    remarks: row.remarks ?? '',
  };
}

function same(a: Draft, b: Draft): boolean {
  const n = (v: string) => (v.trim() === '' ? '' : String(Number(v)));
  return (
    n(a.internal) === n(b.internal) &&
    n(a.external) === n(b.external) &&
    a.internal_absent === b.internal_absent &&
    a.external_absent === b.external_absent &&
    a.remarks.trim() === b.remarks.trim()
  );
}

/** Enter, review, submit, reopen or correct one paper's marks for one class. */
export function MarkEntryPage() {
  const { paperId = '', divisionId = '' } = useParams();
  const { api } = useAuth();
  const sheet = useQuery({
    queryKey: examKeys.sheet(paperId, divisionId),
    queryFn: ({ signal }) => api.exams.sheets.get(paperId, divisionId, signal),
  });
  return (
    <QueryBlock
      query={sheet}
      label="mark sheet"
      page={{ title: 'Mark sheet', crumbs: [{ label: 'Marks entry', to: '/marks' }] }}
    >
      {(data) => <SheetView sheet={data} />}
    </QueryBlock>
  );
}

function SheetView({ sheet }: { sheet: MarkSheet }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const paper = sheet.paper;
  const key = examKeys.sheet(paper.id, sheet.division.id);
  const original = useMemo(
    () => Object.fromEntries(sheet.students.map((s) => [s.student_id, draftOf(s)])),
    [sheet],
  );
  const [drafts, setDrafts] = useState<Record<string, Draft>>(original);
  useEffect(() => setDrafts(original), [original]);
  const [reason, setReason] = useState('');
  const [dialog, setDialog] = useState<'submit' | 'reopen' | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const editable = sheet.mode !== 'read';
  const draftFor = (row: MarkRow): Draft => drafts[row.student_id] ?? draftOf(row);
  const changed = sheet.students.filter((s) => !same(draftFor(s), draftOf(s)));
  const parts = (['internal', 'external'] as const).filter((p) => paper[`${p}_max_marks`] !== null);

  const update = (row: MarkRow, patch: Partial<Draft>) =>
    setDrafts((d) => ({
      ...d,
      [row.student_id]: { ...(d[row.student_id] ?? draftOf(row)), ...patch },
    }));

  const save = useMutation({
    mutationFn: () => {
      const entries: MarkEntryInput[] = changed.map((s) => {
        const d = draftFor(s);
        return {
          student_id: s.student_id,
          internal_marks: d.internal_absent || d.internal.trim() === '' ? null : d.internal.trim(),
          external_marks: d.external_absent || d.external.trim() === '' ? null : d.external.trim(),
          internal_absent: d.internal_absent,
          external_absent: d.external_absent,
          remarks: d.remarks.trim() || null,
        };
      });
      return api.exams.sheets.save(
        paper.id,
        sheet.division.id,
        entries,
        sheet.reason_required ? reason : undefined,
      );
    },
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      void queryClient.invalidateQueries({ queryKey: examKeys.all });
      setReason('');
      toast.success(
        data.revision
          ? `Marks corrected. Result revised (version ${data.revision.version}); ${data.revision.notifications} notifications queued.`
          : `${data.saved ?? 0} student${data.saved === 1 ? '' : 's'} saved`,
      );
    },
  });
  const submit = useMutation({
    mutationFn: () => api.exams.sheets.submit(paper.id, sheet.division.id),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      void queryClient.invalidateQueries({ queryKey: examKeys.all });
      setDialog(null);
      toast.success('Marks submitted to the college office');
    },
  });

  // Server errors are keyed entries.<index>.<field>; map them back to students.
  const fieldErrors = fieldErrorsOf(save.error);
  const rowErrors: Record<string, string[]> = {};
  Object.entries(fieldErrors).forEach(([field, message]) => {
    const match = /^entries\.(\d+)\.(\w+)$/.exec(field);
    const student = match ? changed[Number(match[1])] : undefined;
    if (student) (rowErrors[student.student_id] ??= []).push(message);
  });
  const generalError =
    save.isError && Object.keys(rowErrors).length === 0 && !fieldErrors.reason
      ? problemText(save.error)
      : null;

  return (
    <>
      <AdminHeader
        crumbs={[
          { label: 'Marks entry', to: '/marks' },
          { label: `${paper.subject_code} · ${sheet.division.name}` },
        ]}
        hero
        title={`${paper.subject_code} ${paper.subject_name} · ${sheet.division.name}`}
        description={`${sheet.exam.name} (${sheet.exam.exam_type_name}) · ${EXAM_STATUS_LABEL[sheet.exam.status]}${
          paper.exam_date ? ` · ${formatDate(paper.exam_date)}` : ''
        }`}
        actions={
          <div className="flex flex-wrap gap-2">
            {sheet.can_reopen ? (
              <Button
                variant="secondary"
                leadingIcon={<RotateCcw className="size-4" aria-hidden />}
                onClick={() => setDialog('reopen')}
              >
                Reopen for the teacher
              </Button>
            ) : null}
            {sheet.can_submit ? (
              <Button
                variant="secondary"
                disabled={changed.length > 0}
                title={changed.length > 0 ? 'Save your changes first' : undefined}
                leadingIcon={<Send className="size-4" aria-hidden />}
                onClick={() => setDialog('submit')}
              >
                Submit marks
              </Button>
            ) : null}
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2 text-sm text-ink-muted">
        <Badge tone={sheet.sheet.status === 'submitted' ? 'success' : 'warning'}>
          {SHEET_STATUS_LABEL[sheet.sheet.status]}
        </Badge>
        <span>
          Internal {partText(paper.internal_max_marks, paper.internal_passing_marks)} · External{' '}
          {partText(paper.external_max_marks, paper.external_passing_marks)} · Total{' '}
          {formatMarks(paper.max_marks)} (pass {formatMarks(paper.passing_marks)})
        </span>
      </div>
      {sheet.read_only_reason ? (
        <Alert tone="info" title="Read only" className="mb-4">
          {sheet.read_only_reason}
        </Alert>
      ) : null}
      {sheet.mode === 'correction' ? (
        <Alert tone="warning" title="Correcting submitted marks" className="mb-4">
          The teacher has submitted these marks. A correction needs a reason and is kept in the
          history. To let the teacher change them instead, reopen the sheet.
        </Alert>
      ) : null}
      {sheet.mode === 'post_publication' ? (
        <Alert tone="warning" title="Correcting published results" className="mb-4">
          These results are published. Saving a correction revises the result of the students
          changed, and they and their parents are told of the revision.
        </Alert>
      ) : null}
      {sheet.sheet.status === 'draft' && sheet.sheet.reopen_count > 0 ? (
        <Alert tone="info" title="Reopened by the college office" className="mb-4">
          {sheet.sheet.reopen_reason}
          {sheet.sheet.reopened_by_name ? ` (${sheet.sheet.reopened_by_name})` : ''}
        </Alert>
      ) : null}

      <Card className="mb-4">
        <CardHeader
          icon={ClipboardPen}
          title="Marks"
          description={`${sheet.summary.students - sheet.summary.incomplete} of ${sheet.summary.students} entered · ${sheet.summary.passed} passing${
            sheet.summary.average !== null
              ? ` · average ${formatMarks(sheet.summary.average)}, highest ${formatMarks(sheet.summary.highest)}`
              : ''
          }`}
        />
        {sheet.students.length === 0 ? (
          <EmptyState title="No students" description="Nobody is enrolled in this class." />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (changed.length) save.mutate();
            }}
          >
            {generalError ? (
              <div className="p-4">
                <Alert tone="danger" title="Not saved">
                  {generalError}
                </Alert>
              </div>
            ) : null}
            <Table caption={`Marks for ${paper.subject_code} ${sheet.division.name}`}>
              <thead>
                <tr>
                  <Th>Student</Th>
                  <Th className="@max-[55.99rem]/table:hidden">Roll</Th>
                  {parts.map((p) => (
                    <Th key={p}>
                      {p === 'internal' ? 'Internal' : 'External'} (of{' '}
                      {formatMarks(paper[`${p}_max_marks`])})
                    </Th>
                  ))}
                  <Th>Remarks</Th>
                  <Th className="text-right">Total</Th>
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody>
                {sheet.students.map((s) => {
                  const d = draftFor(s);
                  const dirty = !same(d, original[s.student_id] ?? draftOf(s));
                  const errs = rowErrors[s.student_id];
                  return (
                    <Tr key={s.student_id} className={cx(dirty && 'bg-warning-soft')}>
                      <Td className="@min-[36rem]/table:min-w-44 @min-[56rem]/table:min-w-60">
                        <PersonCell
                          name={s.full_name}
                          detail={
                            <>
                              <span className="@min-[56rem]/table:hidden">Roll {s.roll_no} · </span>
                              {s.enrollment_no}
                            </>
                          }
                        />
                        {errs ? (
                          <span role="alert" className="block text-xs text-danger">
                            {errs.join(' ')}
                          </span>
                        ) : null}
                      </Td>
                      <Td className="tabular-nums @max-[55.99rem]/table:hidden!">{s.roll_no}</Td>
                      {parts.map((p) => {
                        const absentKey = `${p}_absent` as const;
                        return (
                          <Td key={p}>
                            <div className="flex items-center gap-2 @min-[36rem]/table:@max-[55.99rem]/table:flex-col @min-[36rem]/table:@max-[55.99rem]/table:items-start @min-[36rem]/table:@max-[55.99rem]/table:gap-1">
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`${p === 'internal' ? 'Internal' : 'External'} marks for ${s.full_name}`}
                                className={fieldStyles({
                                  className: 'h-10 max-w-20 min-w-16 px-3 text-right tabular-nums',
                                })}
                                value={d[absentKey] ? '' : d[p]}
                                disabled={!editable || d[absentKey]}
                                onChange={(e) => update(s, { [p]: e.target.value })}
                              />
                              <label className="flex min-h-10 cursor-pointer items-center gap-1.5 px-1 text-xs text-ink-muted">
                                <input
                                  type="checkbox"
                                  checked={d[absentKey]}
                                  disabled={!editable}
                                  aria-label={`${s.full_name} absent from the ${p} part`}
                                  onChange={(e) =>
                                    update(s, {
                                      [absentKey]: e.target.checked,
                                      ...(e.target.checked ? { [p]: '' } : {}),
                                    })
                                  }
                                />
                                AB
                              </label>
                            </div>
                          </Td>
                        );
                      })}
                      <Td>
                        <input
                          type="text"
                          aria-label={`Remarks for ${s.full_name}`}
                          className={fieldStyles({ className: 'h-10 min-w-28 px-3' })}
                          value={d.remarks}
                          maxLength={500}
                          disabled={!editable}
                          onChange={(e) => update(s, { remarks: e.target.value })}
                        />
                      </Td>
                      <Td className="text-right tabular-nums">
                        {dirty ? '…' : s.total === null ? '' : formatMarks(s.total)}
                      </Td>
                      <Td>
                        {dirty || !s.complete ? (
                          <span className="text-xs text-ink-muted">
                            {dirty ? 'Unsaved' : 'Not entered'}
                          </span>
                        ) : (
                          <Badge tone={s.passed ? 'success' : 'danger'}>
                            {RESULT_LABEL[s.passed ? 'pass' : 'fail']}
                            {s.grade ? ` · ${s.grade}` : ''}
                          </Badge>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
            {editable ? (
              <div className="flex flex-wrap items-end gap-3 border-t border-line p-4">
                {sheet.reason_required ? (
                  <TextAreaField
                    className="min-w-60 flex-1"
                    label="Reason for the correction"
                    rows={2}
                    value={reason}
                    error={fieldErrors.reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                ) : (
                  <p className="min-w-60 flex-1 text-sm text-ink-muted">
                    Saved marks stay editable until you submit the sheet. AB = absent from that part
                    (counts as 0).
                  </p>
                )}
                <Button
                  type="submit"
                  loading={save.isPending}
                  disabled={changed.length === 0}
                  leadingIcon={<Save className="size-4" aria-hidden />}
                >
                  {changed.length
                    ? `Save ${changed.length} student${changed.length === 1 ? '' : 's'}`
                    : 'Save marks'}
                </Button>
              </div>
            ) : null}
          </form>
        )}
      </Card>

      <Card>
        <CardHeader
          icon={History}
          tone="accent"
          title="Change history"
          description="Every entry and correction, with who made it and why."
          actions={
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<History className="size-4" aria-hidden />}
              onClick={() => setShowHistory((v) => !v)}
            >
              {showHistory ? 'Hide history' : 'Show history'}
            </Button>
          }
        />
        {showHistory ? <HistoryTable paperId={paper.id} divisionId={sheet.division.id} /> : null}
      </Card>

      <ConfirmDialog
        open={dialog === 'submit'}
        title="Submit these marks?"
        confirmLabel="Submit marks"
        tone="primary"
        busy={submit.isPending}
        onConfirm={() => submit.mutate()}
        onCancel={() => setDialog(null)}
      >
        After submitting, only the college office can change these marks (with a reason) or reopen
        the sheet for you.
        {submit.isError ? (
          <span className="mt-2 block text-danger">{problemText(submit.error)}</span>
        ) : null}
      </ConfirmDialog>
      <DialogPresence>
        {dialog === 'reopen' ? <ReopenModal sheet={sheet} onClose={() => setDialog(null)} /> : null}
      </DialogPresence>
    </>
  );
}

function ReopenModal({ sheet, onClose }: { sheet: MarkSheet; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const reopen = useMutation({
    mutationFn: () => api.exams.sheets.reopen(sheet.paper.id, sheet.division.id, reason),
    onSuccess: (data) => {
      queryClient.setQueryData(examKeys.sheet(sheet.paper.id, sheet.division.id), data);
      void queryClient.invalidateQueries({ queryKey: examKeys.all });
      toast.success('Sheet reopened for the teacher');
      onClose();
    },
  });
  const errors = fieldErrorsOf(reopen.error);
  return (
    <FormModal
      open
      title="Reopen this mark sheet?"
      description="The subject teacher can change the marks again and must submit them again."
      submitLabel="Reopen sheet"
      busy={reopen.isPending}
      error={
        reopen.isError && Object.keys(errors).length === 0 ? problemText(reopen.error) : undefined
      }
      onSubmit={() => reopen.mutate()}
      onClose={onClose}
    >
      <TextAreaField
        label="Reason (shown to the teacher)"
        rows={3}
        value={reason}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormModal>
  );
}

const STAGE_LABEL = {
  entry: 'Entry',
  correction: 'Correction',
  post_publication: 'After publication',
} as const;

function partChange(
  oldValue: number | null,
  newValue: number | null,
  oldAbsent: boolean | null,
  newAbsent: boolean,
): string {
  const show = (v: number | null, absent: boolean | null) =>
    absent ? 'AB' : v === null ? '–' : formatMarks(v);
  const before = show(oldValue, oldAbsent);
  const after = show(newValue, newAbsent);
  return before === after ? after : `${before} → ${after}`;
}

function HistoryTable({ paperId, divisionId }: { paperId: string; divisionId: string }) {
  const { api } = useAuth();
  const history = useQuery({
    queryKey: examKeys.history(paperId, divisionId),
    queryFn: ({ signal }) => api.exams.sheets.history(paperId, divisionId, signal),
  });
  return (
    <QueryBlock query={history} label="change history">
      {(rows) =>
        rows.length === 0 ? (
          <EmptyState title="No changes yet" description="Saved marks will appear here." />
        ) : (
          <Table caption="Change history">
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Student</Th>
                <Th>Internal</Th>
                <Th>External</Th>
                <Th>Stage and reason</Th>
                <Th>By</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((h) => (
                <Tr key={h.id}>
                  <Td>{formatDateTime(h.changed_at)}</Td>
                  <Td>{h.full_name}</Td>
                  <Td className="tabular-nums">
                    {partChange(
                      h.old_internal_marks,
                      h.new_internal_marks,
                      h.old_internal_absent,
                      h.new_internal_absent,
                    )}
                  </Td>
                  <Td className="tabular-nums">
                    {partChange(
                      h.old_external_marks,
                      h.new_external_marks,
                      h.old_external_absent,
                      h.new_external_absent,
                    )}
                  </Td>
                  <Td>
                    {STAGE_LABEL[h.stage]}
                    {h.reason ? (
                      <span className="block text-xs text-ink-muted">{h.reason}</span>
                    ) : null}
                  </Td>
                  <Td>{h.changed_by_name}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )
      }
    </QueryBlock>
  );
}
