import type { ExamStatus, ExaminationInput } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate } from '@educonnect/screens';
import {
  Badge,
  Button,
  Card,
  DialogPresence,
  EmptyState,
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
import { NotebookPen, Plus, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody } from '../../components/ListParts';
import { PAGE_SIZE, fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import {
  EXAM_STATUS_FILTERS,
  EXAM_STATUS_LABEL,
  EXAM_STATUS_TONE,
  examKeys,
} from '../../lib/exams';
import { useAcademicOptions } from '../../lib/useAcademicOptions';

const FILTERS = ['status', 'course_id', 'academic_year_id'] as const;

/** Every examination of the college, newest first. */
export function ExamsPage() {
  const { api } = useAuth();
  const list = useListState('-starts_on', FILTERS);
  const options = useAcademicOptions();
  const f = list.filters;
  const query = {
    status: (f.status || undefined) as ExamStatus | undefined,
    course_id: f.course_id || undefined,
    academic_year_id: f.academic_year_id || undefined,
    q: list.q || undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const exams = useQuery({
    queryKey: examKeys.list(query),
    queryFn: ({ signal }) => api.exams.admin.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const [creating, setCreating] = useState(false);

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Examinations' }]}
        title="Examinations"
        description="Create an examination, set its timetable and papers, follow marks entry and publish the results."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/exams/setup"
              className="inline-flex items-center gap-2 rounded-control border border-line bg-surface px-3 py-2 text-sm font-medium text-ink hover:bg-subtle"
            >
              <Settings2 className="size-4" aria-hidden />
              Types and grading
            </Link>
            <Button
              leadingIcon={<Plus className="size-4" aria-hidden />}
              onClick={() => setCreating(true)}
            >
              Create examination
            </Button>
          </div>
        }
      />
      <Card>
        <ListToolbar
          label="Search examinations"
          placeholder="Name or course code"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Status"
            placeholder="Any status"
            options={EXAM_STATUS_FILTERS}
            value={f.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
          <SelectField
            label="Course"
            placeholder="All courses"
            options={(options.data?.courses ?? []).map((c) => ({
              value: c.id,
              label: `${c.code} · ${c.name}`,
            }))}
            value={f.course_id}
            onChange={(e) => list.setFilter('course_id', e.target.value)}
          />
          <SelectField
            label="Academic year"
            placeholder="All years"
            options={(options.data?.academic_years ?? []).map((y) => ({
              value: y.id,
              label: y.label,
            }))}
            value={f.academic_year_id}
            onChange={(e) => list.setFilter('academic_year_id', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={exams}
          label="examinations"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<NotebookPen className="size-5" aria-hidden />}
              title="No examinations yet"
              description="Create the first examination of the semester."
              action={<Button onClick={() => setCreating(true)}>Create examination</Button>}
            />
          }
        >
          {(items) => (
            <Table caption="Examinations">
              <thead>
                <tr>
                  <Th>Examination</Th>
                  <Th>Course and semester</Th>
                  <Th>Dates</Th>
                  <Th>Papers</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((exam) => (
                  <Tr key={exam.id}>
                    <Td>
                      <Link
                        to={`/exams/${exam.id}`}
                        className="font-medium text-ink hover:text-brand-700 hover:underline"
                      >
                        {exam.name}
                      </Link>
                      <span className="block text-xs text-ink-muted">{exam.exam_type_name}</span>
                    </Td>
                    <Td>
                      {exam.course_code} · Sem {exam.semester_number}
                      <span className="block text-xs text-ink-muted">{exam.academic_year}</span>
                    </Td>
                    <Td>
                      {exam.starts_on ? formatDate(exam.starts_on) : 'Not set'}
                      {exam.ends_on && exam.ends_on !== exam.starts_on
                        ? ` – ${formatDate(exam.ends_on)}`
                        : ''}
                    </Td>
                    <Td className="tabular-nums">{exam.paper_count}</Td>
                    <Td>
                      <Badge tone={EXAM_STATUS_TONE[exam.status]}>
                        {EXAM_STATUS_LABEL[exam.status]}
                      </Badge>
                      {exam.result_version > 1 ? (
                        <span className="block text-xs text-ink-muted">
                          Revised {exam.result_version - 1}×
                        </span>
                      ) : null}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
      <DialogPresence>
        {creating ? <CreateExamModal onClose={() => setCreating(false)} /> : null}
      </DialogPresence>
    </>
  );
}

function CreateExamModal({ onClose }: { onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const options = useAcademicOptions();
  const types = useQuery({
    queryKey: examKeys.types,
    queryFn: ({ signal }) => api.exams.admin.types.list(signal),
  });
  const schemes = useQuery({
    queryKey: examKeys.schemes,
    queryFn: ({ signal }) => api.exams.admin.grading.list(signal),
  });
  const [form, setForm] = useState({
    semester_id: '',
    name: '',
    examination_type_id: '',
    grading_scheme_id: '',
    starts_on: '',
    ends_on: '',
    description: '',
  });
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const create = useMutation({
    mutationFn: () => {
      const body: ExaminationInput = {
        semester_id: form.semester_id,
        name: form.name,
        examination_type_id: form.examination_type_id,
        grading_scheme_id: form.grading_scheme_id || null,
        starts_on: form.starts_on || null,
        ends_on: form.ends_on || null,
        description: form.description || null,
      };
      return api.exams.admin.create(body);
    },
    onSuccess: (exam) => {
      void queryClient.invalidateQueries({ queryKey: examKeys.all });
      toast.success('Examination created as a draft');
      navigate(`/exams/${exam.id}`);
    },
  });
  const errors = fieldErrorsOf(create.error);
  const semesters = [...(options.data?.semesters ?? [])].sort(
    (a, b) =>
      Number(b.is_current) - Number(a.is_current) ||
      a.course_code.localeCompare(b.course_code) ||
      a.number - b.number,
  );

  return (
    <FormModal
      open
      title="Create examination"
      description="It starts as a draft that only administrators see. Schedule it when the timetable is ready."
      submitLabel="Create examination"
      busy={create.isPending}
      error={
        create.isError && Object.keys(errors).length === 0 ? problemText(create.error) : undefined
      }
      size="lg"
      onSubmit={() => create.mutate()}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Semester"
          placeholder="Choose a semester"
          options={semesters.map((s) => ({
            value: s.id,
            label: `${s.course_code} · Semester ${s.number} (${s.academic_year})${s.is_current ? ' · current' : ''}`,
          }))}
          value={form.semester_id}
          error={errors.semester_id}
          onChange={(e) => set('semester_id', e.target.value)}
        />
        <TextField
          label="Name"
          placeholder="Unit Test 1"
          value={form.name}
          error={errors.name}
          onChange={(e) => set('name', e.target.value)}
        />
        <SelectField
          label="Examination type"
          placeholder="Choose a type"
          options={(types.data ?? [])
            .filter((t) => t.is_active)
            .map((t) => ({ value: t.id, label: t.name }))}
          value={form.examination_type_id}
          hint="The type sets the default internal and external marks of each paper."
          error={errors.examination_type_id}
          onChange={(e) => set('examination_type_id', e.target.value)}
        />
        <SelectField
          label="Grading scheme"
          placeholder="College default"
          options={(schemes.data ?? []).map((s) => ({
            value: s.id,
            label: `${s.name}${s.is_default ? ' (default)' : ''}`,
          }))}
          value={form.grading_scheme_id}
          error={errors.grading_scheme_id}
          onChange={(e) => set('grading_scheme_id', e.target.value)}
        />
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
