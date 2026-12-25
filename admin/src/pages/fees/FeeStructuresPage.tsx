import type { FeeCategory, FeeStructure, FeeStructureInput } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CheckboxField,
  DialogPresence,
  EmptyState,
  ErrorState,
  SelectField,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, ReceiptIndianRupee, UsersRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody } from '../../components/ListParts';
import { PAGE_SIZE, fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import { CATEGORY_LABEL, FEE_CATEGORIES, feeKeys, rupees } from '../../lib/fees';
import { useAcademicOptions } from '../../lib/useAcademicOptions';

const FILTERS = ['academic_year_id', 'course_id', 'active'] as const;

/** What each course charges per academic year, and assigning it to students. */
export function FeeStructuresPage() {
  const { api } = useAuth();
  const list = useListState('name', FILTERS);
  const options = useAcademicOptions();
  const f = list.filters;
  const query = {
    academic_year_id: f.academic_year_id || undefined,
    course_id: f.course_id || undefined,
    active: (f.active || undefined) as 'true' | 'false' | undefined,
    q: list.q || undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const structures = useQuery({
    queryKey: feeKeys.structures(query),
    queryFn: ({ signal }) => api.fees.structures.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const [editing, setEditing] = useState<FeeStructure | 'new' | null>(null);
  const [assigning, setAssigning] = useState<FeeStructure | null>(null);
  const years = options.data?.academic_years ?? [];
  const courses = options.data?.courses ?? [];

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Fees', to: '/fees' }, { label: 'Fee structures' }]}
        title="Fee structures"
        description="What each course charges in an academic year. Assign a structure to create a fee for every enrolled student."
        actions={
          <Button
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() => setEditing('new')}
          >
            Add fee structure
          </Button>
        }
      />
      <Card>
        <ListToolbar
          label="Search fee structures"
          placeholder="Fee name"
          value={list.q}
          onSearch={list.setQuery}
        >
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
            options={courses.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))}
            value={f.course_id}
            onChange={(e) => list.setFilter('course_id', e.target.value)}
          />
          <SelectField
            label="Status"
            placeholder="Any status"
            options={[
              { value: 'true', label: 'Active' },
              { value: 'false', label: 'Inactive' },
            ]}
            value={f.active}
            onChange={(e) => list.setFilter('active', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={structures}
          label="fee structures"
          columns={7}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<ReceiptIndianRupee className="size-5" aria-hidden />}
              title="No fee structures yet"
              description="Add the fees each course charges, then assign them to students."
              action={<Button onClick={() => setEditing('new')}>Add fee structure</Button>}
            />
          }
        >
          {(items) => (
            <Table caption="Fee structures">
              <thead>
                <tr>
                  <Th>Fee</Th>
                  <Th>Course and year</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Due</Th>
                  <Th>Students</Th>
                  <Th className="text-right">Outstanding</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <Tr key={s.id}>
                    <Td>
                      <span className="font-medium text-ink">{s.name}</span>
                      {!s.is_active ? <Badge className="ml-2">Inactive</Badge> : null}
                      <span className="block text-xs text-ink-muted">
                        {CATEGORY_LABEL[s.category]}
                        {s.late_fee_amount
                          ? ` · late fee ${rupees(s.late_fee_amount)} after ${s.late_fee_grace_days} day${s.late_fee_grace_days === 1 ? '' : 's'}`
                          : ''}
                      </span>
                    </Td>
                    <Td>
                      {s.course_code}
                      {s.semester_number ? ` Sem ${s.semester_number}` : ' (all semesters)'}
                      <span className="block text-xs text-ink-muted">{s.academic_year}</span>
                    </Td>
                    <Td className="text-right tabular-nums">{rupees(s.amount)}</Td>
                    <Td>{s.due_date ? formatDate(s.due_date) : 'No due date'}</Td>
                    <Td>
                      {s.assigned_count > 0 ? (
                        <Link
                          to={`/fees?structure_id=${s.id}`}
                          className="font-medium text-brand-700 hover:underline"
                        >
                          {s.assigned_count} assigned
                        </Link>
                      ) : (
                        <span className="text-ink-muted">Not assigned</span>
                      )}
                      {s.overdue_count > 0 ? (
                        <Badge tone="danger" className="ml-2">
                          {s.overdue_count} overdue
                        </Badge>
                      ) : null}
                    </Td>
                    <Td className="text-right tabular-nums">{rupees(s.outstanding)}</Td>
                    <Td>
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!s.is_active}
                          leadingIcon={<UsersRound className="size-4" aria-hidden />}
                          onClick={() => setAssigning(s)}
                        >
                          Assign
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Edit ${s.name}`}
                          leadingIcon={<Pencil className="size-4" aria-hidden />}
                          onClick={() => setEditing(s)}
                        >
                          Edit
                        </Button>
                      </div>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
      <DialogPresence>
        {editing ? (
          <StructureForm
            structure={editing === 'new' ? null : editing}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {assigning ? (
          <AssignModal structure={assigning} onClose={() => setAssigning(null)} />
        ) : null}
      </DialogPresence>
    </>
  );
}

interface FormState {
  academic_year_id: string;
  course_id: string;
  semester_number: string;
  name: string;
  category: FeeCategory;
  amount: string;
  due_date: string;
  description: string;
  late_fee_on: boolean;
  late_fee_amount: string;
  late_fee_grace_days: string;
  is_active: boolean;
  apply_to_assigned: boolean;
}

function StructureForm({
  structure,
  onClose,
}: {
  structure: FeeStructure | null;
  onClose(): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const options = useAcademicOptions();
  const currentYear = options.data?.academic_years.find((y) => y.is_current)?.id ?? '';
  const [form, setForm] = useState<FormState>(() => ({
    academic_year_id: structure?.academic_year_id ?? '',
    course_id: structure?.course_id ?? '',
    semester_number: structure?.semester_number ? String(structure.semester_number) : '',
    name: structure?.name ?? '',
    category: structure?.category ?? 'tuition',
    amount: structure ? String(structure.amount) : '',
    due_date: structure?.due_date ?? '',
    description: structure?.description ?? '',
    late_fee_on: Boolean(structure?.late_fee_amount),
    late_fee_amount: structure?.late_fee_amount ? String(structure.late_fee_amount) : '',
    late_fee_grace_days: String(structure?.late_fee_grace_days ?? 0),
    is_active: structure?.is_active ?? true,
    apply_to_assigned: false,
  }));
  useEffect(() => {
    if (!structure && !form.academic_year_id && currentYear) {
      setForm((f) => ({ ...f, academic_year_id: currentYear }));
    }
  }, [structure, currentYear, form.academic_year_id]);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const assigned = (structure?.assigned_count ?? 0) > 0;
  const semesters = (options.data?.semesters ?? []).filter(
    (s) => s.course_id === form.course_id && s.academic_year_id === form.academic_year_id,
  );
  const save = useMutation({
    mutationFn: () => {
      const late = form.late_fee_on
        ? {
            late_fee_amount: form.late_fee_amount,
            late_fee_grace_days: Number(form.late_fee_grace_days || 0),
          }
        : { late_fee_amount: null, late_fee_grace_days: 0 };
      const common: FeeStructureInput = {
        name: form.name,
        category: form.category,
        due_date: form.due_date || null,
        description: form.description || null,
        ...late,
      };
      if (!structure) {
        return api.fees.structures.create({
          ...common,
          academic_year_id: form.academic_year_id,
          course_id: form.course_id,
          semester_number: form.semester_number ? Number(form.semester_number) : null,
          amount: form.amount,
          is_active: form.is_active,
        });
      }
      const body: FeeStructureInput = { ...common, is_active: form.is_active };
      if (!assigned) body.amount = form.amount;
      if (assigned) body.apply_to_assigned = form.apply_to_assigned;
      return api.fees.structures.update(structure.id, body);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: feeKeys.all });
      toast.success(
        structure
          ? `Fee structure saved${saved.applied_to_assigned ? `; ${saved.applied_to_assigned} assigned fees updated` : ''}`
          : 'Fee structure added',
      );
      onClose();
    },
  });
  const errors = fieldErrorsOf(save.error);

  return (
    <FormModal
      open
      title={structure ? `Edit ${structure.name}` : 'Add fee structure'}
      submitLabel={structure ? 'Save fee structure' : 'Add fee structure'}
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      size="lg"
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2 sm:[&>:nth-child(2)]:col-span-2 sm:[&>:nth-child(2)]:row-start-1">
        <SelectField
          label="Academic year"
          placeholder="Choose a year"
          options={(options.data?.academic_years ?? []).map((y) => ({
            value: y.id,
            label: y.label,
          }))}
          value={form.academic_year_id}
          disabled={Boolean(structure)}
          error={errors.academic_year_id}
          onChange={(e) =>
            setForm((f) => ({ ...f, academic_year_id: e.target.value, semester_number: '' }))
          }
        />
        <SelectField
          label="Course"
          placeholder="Choose a course"
          options={(options.data?.courses ?? []).map((c) => ({
            value: c.id,
            label: `${c.code} · ${c.name}`,
          }))}
          value={form.course_id}
          disabled={Boolean(structure)}
          error={errors.course_id}
          onChange={(e) =>
            setForm((f) => ({ ...f, course_id: e.target.value, semester_number: '' }))
          }
        />
        <SelectField
          label="Semester"
          placeholder="All semesters"
          options={semesters.map((s) => ({
            value: String(s.number),
            label: `Semester ${s.number}`,
          }))}
          value={form.semester_number}
          disabled={Boolean(structure)}
          error={errors.semester_number}
          onChange={(e) => set('semester_number', e.target.value)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Fee name"
          placeholder="Semester 3 tuition fee"
          value={form.name}
          error={errors.name}
          onChange={(e) => set('name', e.target.value)}
        />
        <SelectField
          label="Category"
          options={FEE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
          value={form.category}
          error={errors.category}
          onChange={(e) => set('category', e.target.value as FeeCategory)}
        />
        <TextField
          label="Amount (Rs.)"
          inputMode="decimal"
          value={form.amount}
          disabled={assigned}
          hint={
            assigned
              ? 'Already assigned to students. Use a concession for one student, or a new structure.'
              : undefined
          }
          error={errors.amount}
          onChange={(e) => set('amount', e.target.value)}
        />
        <TextField
          label="Due date"
          type="date"
          value={form.due_date}
          error={errors.due_date}
          onChange={(e) => set('due_date', e.target.value)}
        />
      </div>
      <TextAreaField
        label="Description (optional)"
        rows={2}
        value={form.description}
        error={errors.description}
        onChange={(e) => set('description', e.target.value)}
      />
      <fieldset className="rounded-card border border-line p-4">
        <legend className="px-1 text-sm font-medium text-ink">Late fee</legend>
        <CheckboxField
          label="Add a flat late fee when this fee is not paid on time"
          checked={form.late_fee_on}
          onChange={(e) => set('late_fee_on', e.target.checked)}
        />
        {form.late_fee_on ? (
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <TextField
              label="Late fee (Rs.)"
              inputMode="decimal"
              value={form.late_fee_amount}
              error={errors.late_fee_amount}
              onChange={(e) => set('late_fee_amount', e.target.value)}
            />
            <TextField
              label="Days of grace after the due date"
              type="number"
              min={0}
              max={365}
              value={form.late_fee_grace_days}
              error={errors.late_fee_grace_days}
              onChange={(e) => set('late_fee_grace_days', e.target.value)}
            />
          </div>
        ) : null}
        <p className="mt-2 text-xs text-ink-muted">
          Added once per student by the daily fee run, and shown to parents with the reason.
        </p>
      </fieldset>
      {structure ? (
        <CheckboxField
          label="Active (can be assigned)"
          checked={form.is_active}
          onChange={(e) => set('is_active', e.target.checked)}
        />
      ) : null}
      {assigned ? (
        <CheckboxField
          label="Also apply the name, due date and late fee to fees already assigned that are not yet paid"
          checked={form.apply_to_assigned}
          onChange={(e) => set('apply_to_assigned', e.target.checked)}
        />
      ) : null}
    </FormModal>
  );
}

function AssignModal({ structure, onClose }: { structure: FeeStructure; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const options = useAcademicOptions();
  const [divisionIds, setDivisionIds] = useState<string[]>([]);
  const divisions = (options.data?.divisions ?? []).filter((d) => {
    const semester = options.data?.semesters.find((s) => s.id === d.semester_id);
    return (
      semester?.course_id === structure.course_id &&
      semester.academic_year_id === structure.academic_year_id &&
      (!structure.semester_number || semester.number === structure.semester_number)
    );
  });
  const target = divisionIds.length ? { division_ids: divisionIds } : {};
  const preview = useQuery({
    queryKey: ['fees', 'assignment-preview', structure.id, divisionIds],
    queryFn: () => api.fees.structures.preview(structure.id, target),
  });
  const assign = useMutation({
    mutationFn: () => api.fees.structures.assign(structure.id, target),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: feeKeys.all });
      toast.success(
        result.assigned
          ? `${structure.name} assigned to ${result.assigned} student${result.assigned === 1 ? '' : 's'}`
          : 'Everyone selected already has this fee',
      );
      onClose();
    },
  });
  const p = preview.data;
  const toAssign = p?.students.filter((s) => !s.already_assigned) ?? [];

  return (
    <FormModal
      open
      size="lg"
      title={`Assign ${structure.name}`}
      description={`${rupees(structure.amount)} to students with an active enrollment in ${structure.course_code}${structure.semester_number ? ` semester ${structure.semester_number}` : ''}, ${structure.academic_year}. Students who already have this fee are skipped.`}
      submitLabel={p ? `Assign to ${p.to_assign} student${p.to_assign === 1 ? '' : 's'}` : 'Assign'}
      busy={assign.isPending}
      error={assign.isError ? problemText(assign.error) : undefined}
      onSubmit={() => {
        if (p && p.to_assign > 0) assign.mutate();
      }}
      onClose={onClose}
    >
      {divisions.length > 1 ? (
        <fieldset>
          <legend className="text-sm font-medium text-ink">Divisions (none ticked = all)</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {divisions.map((d) => (
              <CheckboxField
                key={d.id}
                label={`${d.code} (Sem ${d.semester_number})`}
                checked={divisionIds.includes(d.id)}
                onChange={(e) =>
                  setDivisionIds((ids) =>
                    e.target.checked ? [...ids, d.id] : ids.filter((id) => id !== d.id),
                  )
                }
              />
            ))}
          </div>
        </fieldset>
      ) : null}
      {preview.isPending ? (
        <p className="text-sm text-ink-muted">Finding students…</p>
      ) : preview.isError ? (
        <ErrorState
          compact
          message={problemText(preview.error)}
          onRetry={() => void preview.refetch()}
        />
      ) : p ? (
        <>
          <Alert tone={p.to_assign > 0 ? 'info' : 'warning'} title="What will happen">
            {p.to_assign > 0
              ? `${p.to_assign} student${p.to_assign === 1 ? '' : 's'} will be charged ${rupees(structure.amount)} each (${rupees(p.total_amount)} in all).`
              : 'Nobody new to assign.'}
            {p.already_assigned > 0 ? ` ${p.already_assigned} already have this fee.` : ''}
          </Alert>
          {toAssign.length > 0 ? (
            <div className="max-h-64 overflow-y-auto rounded-card border border-line">
              <Table caption="Students to be assigned" fit>
                <thead>
                  <tr>
                    <Th>Student</Th>
                    <Th>Division</Th>
                  </tr>
                </thead>
                <tbody>
                  {toAssign.map((s) => (
                    <Tr key={s.student_id}>
                      <Td>
                        {s.full_name}
                        <span className="block text-xs text-ink-muted">{s.enrollment_no}</span>
                      </Td>
                      <Td>{s.division_code}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </div>
          ) : null}
        </>
      ) : null}
    </FormModal>
  );
}
