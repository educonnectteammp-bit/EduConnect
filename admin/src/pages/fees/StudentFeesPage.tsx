import type {
  FeeCategory,
  FeeListSummary,
  FeeStatusFilter,
  StudentFee,
  StudentFeeQuery,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardBody,
  ConfirmDialog,
  DialogPresence,
  EmptyState,
  ErrorState,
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
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellRing,
  CircleAlert,
  Clock,
  IndianRupee,
  Plus,
  ReceiptIndianRupee,
  Search,
  Wallet,
  FileText,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody, PersonCell } from '../../components/ListParts';
import { PAGE_SIZE, fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import {
  CATEGORY_LABEL,
  FEE_CATEGORIES,
  FEE_STATUS_LABEL,
  FEE_STATUS_TONE,
  STATUS_FILTERS,
  feeKeys,
  rupees,
} from '../../lib/fees';
import { useAcademicOptions } from '../../lib/useAcademicOptions';

const FILTERS = [
  'status',
  'academic_year_id',
  'course_id',
  'category',
  'structure_id',
  'student_id',
] as const;

/** Every fee assigned to a student, with the college-wide position at the top. */
export function StudentFeesPage() {
  const { api } = useAuth();
  const list = useListState('due_date', FILTERS);
  const options = useAcademicOptions();
  const f = list.filters;
  const query: StudentFeeQuery = {
    status: (f.status || undefined) as FeeStatusFilter | undefined,
    academic_year_id: f.academic_year_id || undefined,
    course_id: f.course_id || undefined,
    category: (f.category || undefined) as FeeCategory | undefined,
    structure_id: f.structure_id || undefined,
    student_id: f.student_id || undefined,
    q: list.q || undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const fees = useQuery({
    queryKey: feeKeys.studentFees(query),
    queryFn: ({ signal }) => api.fees.studentFees.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const [adding, setAdding] = useState(false);
  const [running, setRunning] = useState(false);
  const years = options.data?.academic_years ?? [];
  const courses = options.data?.courses ?? [];
  const summary = fees.data?.summary;

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Fees' }]}
        title="Student fees"
        description="Fees assigned to students, what has been paid at the college office and what is still due."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              leadingIcon={<BellRing className="size-4" aria-hidden />}
              onClick={() => setRunning(true)}
            >
              Send due reminders
            </Button>
            <Button
              leadingIcon={<Plus className="size-4" aria-hidden />}
              onClick={() => setAdding(true)}
            >
              Add individual fee
            </Button>
          </div>
        }
      />
      <nav aria-label="Fee screens" className="mb-5 flex flex-wrap gap-2">
        <Link to="/fees/structures" className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
          <ReceiptIndianRupee className="size-4" aria-hidden />
          Fee structures
        </Link>
        <Link to="/fees/payments" className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
          <Wallet className="size-4" aria-hidden />
          Payments
        </Link>
        <Link to="/fees/reports" className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
          <FileText className="size-4" aria-hidden />
          Reports and defaulters
        </Link>
      </nav>
      {summary ? <SummaryCards summary={summary} /> : null}
      {f.student_id || f.structure_id ? (
        <Alert tone="info" className="mb-4" title="Showing a filtered list">
          {f.student_id ? 'Fees of one student. ' : 'Fees from one fee structure. '}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => list.setFilters({ student_id: '', structure_id: '' })}
          >
            Show all fees
          </button>
        </Alert>
      ) : null}
      <Card>
        <ListToolbar
          label="Search students"
          placeholder="Name or enrollment number"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Status"
            placeholder="Any status"
            options={STATUS_FILTERS}
            value={f.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
          <SelectField
            label="Academic year"
            placeholder="All years"
            options={years.map((y) => ({ value: y.id, label: y.label }))}
            value={f.academic_year_id}
            onChange={(e) => list.setFilter('academic_year_id', e.target.value)}
          />
          <SelectField
            label="Course"
            placeholder="All courses"
            options={courses.map((c) => ({ value: c.id, label: c.code }))}
            value={f.course_id}
            onChange={(e) => list.setFilter('course_id', e.target.value)}
          />
          <SelectField
            label="Category"
            placeholder="All categories"
            options={FEE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
            value={f.category}
            onChange={(e) => list.setFilter('category', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={fees}
          label="student fees"
          columns={7}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<ReceiptIndianRupee className="size-5" aria-hidden />}
              title="No fees assigned yet"
              description="Assign a fee structure to a course, or add a fee for one student."
              action={
                <Link to="/fees/structures" className={buttonStyles()}>
                  Open fee structures
                </Link>
              }
            />
          }
        >
          {(items) => <FeeTable items={items} />}
        </PagedBody>
      </Card>
      <DialogPresence>
        {adding ? <ObligationModal onClose={() => setAdding(false)} /> : null}
      </DialogPresence>
      <RunRemindersDialog open={running} onClose={() => setRunning(false)} />
    </>
  );
}

function SummaryCards({ summary }: { summary: FeeListSummary }) {
  return (
    <StatGrid columns={4} className="mb-6">
      <StatCard
        label="Total assigned"
        value={rupees(summary.total_assigned)}
        hint={`${summary.count} fees · ${summary.students} students${summary.adjustments ? ` · ${rupees(summary.adjustments)} concessions and waivers` : ''}`}
        icon={IndianRupee}
        tone="brand"
      />
      <StatCard
        label="Received"
        value={rupees(summary.collected)}
        hint={
          summary.pending_clearance
            ? `${rupees(summary.pending_clearance)} in cheques awaiting clearance`
            : 'Verified payments only'
        }
        icon={Wallet}
        tone="success"
      />
      <StatCard
        label="Outstanding"
        value={rupees(summary.outstanding)}
        hint="Assigned − received − approved adjustments"
        icon={Clock}
        tone="accent"
      />
      <StatCard
        label="Overdue"
        value={rupees(summary.overdue_amount)}
        hint={`${summary.overdue_count} fee${summary.overdue_count === 1 ? '' : 's'} past the due date`}
        icon={CircleAlert}
        tone={summary.overdue_count ? 'danger' : 'neutral'}
      />
    </StatGrid>
  );
}

export function FeeTable({
  items,
  showStudent = true,
}: {
  items: StudentFee[];
  showStudent?: boolean;
}) {
  return (
    <Table caption="Student fees">
      <thead>
        <tr>
          {showStudent ? <Th>Student</Th> : null}
          <Th>Fee</Th>
          <Th>Due</Th>
          <Th className="text-right">Assigned</Th>
          <Th className="text-right">Received</Th>
          <Th className="text-right">Balance</Th>
          <Th>Status</Th>
        </tr>
      </thead>
      <tbody>
        {items.map((fee) => (
          <Tr key={fee.id}>
            {showStudent ? (
              <Td>
                <PersonCell
                  name={fee.full_name}
                  to={`/fees/${fee.id}`}
                  detail={`${fee.enrollment_no} · ${fee.course_code}${fee.division_code ? ` ${fee.division_code}` : ''}`}
                />
              </Td>
            ) : null}
            <Td>
              {showStudent ? (
                fee.name
              ) : (
                <Link to={`/fees/${fee.id}`} className="font-medium text-brand-700 hover:underline">
                  {fee.name}
                </Link>
              )}
              <span className="block text-xs text-ink-muted">
                {CATEGORY_LABEL[fee.category]} · {fee.academic_year}
                {fee.semester_number ? ` · Sem ${fee.semester_number}` : ''}
              </span>
            </Td>
            <Td>
              {fee.due_date ? formatDate(fee.due_date) : 'No due date'}
              {fee.is_overdue ? (
                <span className="block text-xs text-danger">
                  {fee.days_overdue} day{fee.days_overdue === 1 ? '' : 's'} overdue
                </span>
              ) : null}
            </Td>
            <Td className="text-right tabular-nums">{rupees(fee.total_assigned)}</Td>
            <Td className="text-right tabular-nums">
              {rupees(fee.amount_paid)}
              {fee.pending_clearance ? (
                <span className="block text-xs text-ink-muted">
                  +{rupees(fee.pending_clearance)} uncleared
                </span>
              ) : null}
            </Td>
            <Td className="text-right font-medium tabular-nums">{rupees(fee.balance)}</Td>
            <Td>
              <Badge tone={FEE_STATUS_TONE[fee.display_status]}>
                {FEE_STATUS_LABEL[fee.display_status]}
              </Badge>
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

function RunRemindersDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const run = useMutation({
    mutationFn: () => api.fees.runDaily(),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: feeKeys.all });
      const r = result.reminders;
      toast.success(
        result.reminders_enabled ? 'Fee run finished' : 'Late fees applied; reminders are off',
        `${result.late_fees_applied} late fee${result.late_fees_applied === 1 ? '' : 's'} applied · ` +
          `${r.upcoming + r.due_today + r.overdue} reminder${r.upcoming + r.due_today + r.overdue === 1 ? '' : 's'} ` +
          `(${result.notifications} parent notification${result.notifications === 1 ? '' : 's'})`,
      );
      onClose();
    },
    onError: (e) => toast.error('The fee run did not finish', problemText(e)),
  });
  return (
    <ConfirmDialog
      open={open}
      tone="primary"
      title="Send due reminders now?"
      confirmLabel="Run today's fee check"
      busy={run.isPending}
      onConfirm={() => run.mutate()}
      onCancel={onClose}
    >
      <p>
        This runs the same check the college runs every morning: it applies late fees that have
        fallen due and tells parents about fees that are due soon, due today or overdue.
      </p>
      <p className="mt-2">
        Nobody is told twice about the same thing, so running it again today sends nothing new.
      </p>
    </ConfirmDialog>
  );
}

interface PickedStudent {
  id: string;
  full_name: string;
  enrollment_no: string;
}

/** A fee for one student that is not part of a structure (fine, hostel deposit…). */
export function ObligationModal({
  student: fixedStudent,
  onClose,
}: {
  student?: PickedStudent;
  onClose(): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const options = useAcademicOptions();
  const [student, setStudent] = useState<PickedStudent | null>(fixedStudent ?? null);
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const results = useQuery({
    queryKey: ['students', 'picker', search],
    queryFn: ({ signal }) => api.students.list({ q: search, page_size: 8 }, signal),
    enabled: !student && search.length >= 2,
  });
  const [form, setForm] = useState({
    name: '',
    category: 'other' as FeeCategory,
    amount: '',
    due_date: '',
    academic_year_id: '',
    remarks: '',
    late_fee_amount: '',
    late_fee_grace_days: '0',
  });
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const save = useMutation({
    mutationFn: () =>
      api.fees.studentFees.create({
        student_id: student?.id ?? '',
        name: form.name,
        category: form.category,
        amount: form.amount,
        due_date: form.due_date || null,
        academic_year_id: form.academic_year_id || undefined,
        remarks: form.remarks || null,
        late_fee_amount: form.late_fee_amount || null,
        late_fee_grace_days: form.late_fee_amount ? Number(form.late_fee_grace_days || 0) : 0,
      }),
    onSuccess: (fee) => {
      void queryClient.invalidateQueries({ queryKey: feeKeys.all });
      toast.success(`${fee.name} added for ${fee.full_name}`);
      onClose();
      void navigate(`/fees/${fee.id}`);
    },
  });
  const errors = fieldErrorsOf(save.error);

  function find(event: FormEvent) {
    event.preventDefault();
    setSearch(draft.trim());
  }

  return (
    <FormModal
      open
      size="lg"
      title="Add a fee for one student"
      description="For charges that are not part of a course fee structure, such as a library fine or a hostel deposit."
      submitLabel="Add fee"
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      onSubmit={() => {
        if (student) save.mutate();
      }}
      onClose={onClose}
    >
      {student ? (
        <div className="flex items-center justify-between rounded-card border border-line px-4 py-3">
          <p className="text-sm">
            <span className="font-medium text-ink">{student.full_name}</span>
            <span className="block text-xs text-ink-muted">{student.enrollment_no}</span>
          </p>
          {fixedStudent ? null : (
            <Button variant="ghost" size="sm" onClick={() => setStudent(null)}>
              Change student
            </Button>
          )}
        </div>
      ) : (
        <Card>
          <CardBody className="grid gap-3">
            {/* A nested form is not allowed; this search runs on Enter via onKeyDown. */}
            <div className="flex flex-wrap items-end gap-2">
              <TextField
                label="Student"
                type="search"
                placeholder="Name or enrollment number"
                className="min-w-60 flex-1"
                value={draft}
                error={errors.student_id}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') find(e);
                }}
              />
              <Button
                variant="secondary"
                leadingIcon={<Search className="size-4" aria-hidden />}
                onClick={() => setSearch(draft.trim())}
              >
                Find
              </Button>
            </div>
            {search.length >= 2 ? (
              results.isPending ? (
                <p className="text-sm text-ink-muted">Searching…</p>
              ) : results.isError ? (
                <ErrorState
                  compact
                  message={problemText(results.error)}
                  onRetry={() => void results.refetch()}
                />
              ) : results.data.items.length === 0 ? (
                <p className="text-sm text-ink-muted">No student matches “{search}”.</p>
              ) : (
                <ul className="divide-y divide-line rounded-card border border-line">
                  {results.data.items.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="w-full px-4 py-2 text-left text-sm hover:bg-subtle focus-visible:bg-subtle"
                        onClick={() =>
                          setStudent({
                            id: s.id,
                            full_name: s.full_name,
                            enrollment_no: s.enrollment_no,
                          })
                        }
                      >
                        <span className="font-medium text-ink">{s.full_name}</span>
                        <span className="ml-2 text-ink-muted">{s.enrollment_no}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <p className="text-xs text-ink-muted">Type at least two letters.</p>
            )}
          </CardBody>
        </Card>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Fee name"
          placeholder="Library fine"
          value={form.name}
          error={errors.name}
          onChange={(e) => set('name', e.target.value)}
        />
        <SelectField
          label="Category"
          options={FEE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
          value={form.category}
          error={errors.category}
          onChange={(e) => set('category', e.target.value)}
        />
        <TextField
          label="Amount (Rs.)"
          inputMode="decimal"
          value={form.amount}
          error={errors.amount}
          onChange={(e) => set('amount', e.target.value)}
        />
        <TextField
          label="Due date (optional)"
          type="date"
          value={form.due_date}
          error={errors.due_date}
          onChange={(e) => set('due_date', e.target.value)}
        />
        <SelectField
          label="Academic year"
          placeholder="Current year"
          options={(options.data?.academic_years ?? []).map((y) => ({
            value: y.id,
            label: y.label,
          }))}
          value={form.academic_year_id}
          error={errors.academic_year_id}
          onChange={(e) => set('academic_year_id', e.target.value)}
        />
        <TextField
          label="Late fee (Rs., optional)"
          inputMode="decimal"
          value={form.late_fee_amount}
          error={errors.late_fee_amount}
          hint="Leave empty for no late fee."
          onChange={(e) => set('late_fee_amount', e.target.value)}
        />
        {form.late_fee_amount ? (
          <TextField
            label="Days of grace after the due date"
            type="number"
            min={0}
            max={365}
            value={form.late_fee_grace_days}
            error={errors.late_fee_grace_days}
            onChange={(e) => set('late_fee_grace_days', e.target.value)}
          />
        ) : null}
      </div>
      <TextAreaField
        label="Note (optional)"
        rows={2}
        value={form.remarks}
        error={errors.remarks}
        onChange={(e) => set('remarks', e.target.value)}
      />
    </FormModal>
  );
}
