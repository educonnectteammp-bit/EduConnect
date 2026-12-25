import type { ExaminationType, GradingBandInput, GradingScheme } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CheckboxField,
  ConfirmDialog,
  DialogPresence,
  fieldStyles,
  SelectField,
  Table,
  Td,
  TextField,
  Th,
  TickBox,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, NotebookPen, Award } from 'lucide-react';
import { useState } from 'react';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import { fieldErrorsOf, problemText } from '../../lib/admin';
import { examKeys, formatMarks, partText } from '../../lib/exams';

/** The college's examination types and grading schemes. */
export function ExamSetupPage() {
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Examinations', to: '/exams' }, { label: 'Types and grading' }]}
        title="Examination types and grading"
        description="Types give each new paper its default internal and external marks. Grading schemes turn a percentage into a grade."
      />
      <TypesCard />
      <SchemesCard />
    </>
  );
}

// ------------------------------------------------------------------ types

function TypesCard() {
  const { api } = useAuth();
  const types = useQuery({
    queryKey: examKeys.types,
    queryFn: ({ signal }) => api.exams.admin.types.list(signal),
  });
  const [editing, setEditing] = useState<ExaminationType | 'new' | null>(null);
  return (
    <Card className="mb-6">
      <CardHeader
        icon={NotebookPen}
        title="Examination types"
        description="Changing a type does not change papers already created."
        actions={
          <Button
            size="sm"
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() => setEditing('new')}
          >
            Add type
          </Button>
        }
      />
      <QueryBlock query={types} label="examination types">
        {(rows) => (
          <Table caption="Examination types">
            <thead>
              <tr>
                <Th>Type</Th>
                <Th>Internal</Th>
                <Th>External</Th>
                <Th>In progress reports</Th>
                <Th>Examinations</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <Tr key={t.id}>
                  <Td>
                    <span className="font-medium text-ink">{t.name}</span>
                    {!t.is_active ? <Badge className="ml-2">Inactive</Badge> : null}
                    <span className="block text-xs text-ink-muted">{t.code}</span>
                  </Td>
                  <Td>{partText(t.internal_max_marks, t.internal_passing_marks)}</Td>
                  <Td>{partText(t.external_max_marks, t.external_passing_marks)}</Td>
                  <Td>{t.counts_in_progress ? 'Yes' : 'No'}</Td>
                  <Td className="tabular-nums">{t.examination_count}</Td>
                  <Td>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit ${t.name}`}
                      leadingIcon={<Pencil className="size-4" aria-hidden />}
                      onClick={() => setEditing(t)}
                    >
                      Edit
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </QueryBlock>
      <DialogPresence>
        {editing ? (
          <TypeModal type={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
        ) : null}
      </DialogPresence>
    </Card>
  );
}

function TypeModal({ type, onClose }: { type: ExaminationType | null; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const text = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
  const [form, setForm] = useState({
    code: type?.code ?? '',
    name: type?.name ?? '',
    has_internal: type?.has_internal ?? true,
    internal_max_marks: text(type?.internal_max_marks),
    internal_passing_marks: text(type?.internal_passing_marks),
    has_external: type?.has_external ?? false,
    external_max_marks: text(type?.external_max_marks),
    external_passing_marks: text(type?.external_passing_marks),
    counts_in_progress: type?.counts_in_progress ?? true,
    is_active: type?.is_active ?? true,
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name,
        has_internal: form.has_internal,
        internal_max_marks: form.has_internal ? form.internal_max_marks : null,
        internal_passing_marks: form.has_internal ? form.internal_passing_marks : null,
        has_external: form.has_external,
        external_max_marks: form.has_external ? form.external_max_marks : null,
        external_passing_marks: form.has_external ? form.external_passing_marks : null,
        counts_in_progress: form.counts_in_progress,
        is_active: form.is_active,
      };
      return type
        ? api.exams.admin.types.update(type.id, body)
        : api.exams.admin.types.create({ ...body, code: form.code });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: examKeys.types });
      toast.success(type ? 'Type saved' : 'Type added');
      onClose();
    },
  });
  const errors = fieldErrorsOf(save.error);
  return (
    <FormModal
      open
      title={type ? `Edit ${type.name}` : 'Add examination type'}
      submitLabel={type ? 'Save type' : 'Add type'}
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Name"
          value={form.name}
          error={errors.name}
          onChange={(e) => set('name', e.target.value)}
        />
        <TextField
          label="Code"
          value={form.code}
          disabled={Boolean(type)}
          hint="Lowercase letters, digits and underscores; cannot change later."
          error={errors.code}
          onChange={(e) => set('code', e.target.value)}
        />
      </div>
      {(['internal', 'external'] as const).map((part) => (
        <fieldset key={part} className="rounded-card border border-line p-4">
          <legend className="px-1 text-sm font-medium text-ink">
            {part === 'internal' ? 'Internal part' : 'External part'}
          </legend>
          <CheckboxField
            label={`Papers of this type have an ${part} part`}
            checked={form[`has_${part}`]}
            onChange={(e) => set(`has_${part}`, e.target.checked)}
          />
          {form[`has_${part}`] ? (
            <div className="mt-3 grid grid-cols-2 gap-3">
              <TextField
                label="Maximum marks"
                inputMode="decimal"
                value={form[`${part}_max_marks`]}
                error={errors[`${part}_max_marks`]}
                onChange={(e) => set(`${part}_max_marks`, e.target.value)}
              />
              <TextField
                label="Passing marks"
                inputMode="decimal"
                value={form[`${part}_passing_marks`]}
                error={errors[`${part}_passing_marks`]}
                onChange={(e) => set(`${part}_passing_marks`, e.target.value)}
              />
            </div>
          ) : null}
        </fieldset>
      ))}
      <CheckboxField
        label="Include in student progress reports"
        checked={form.counts_in_progress}
        onChange={(e) => set('counts_in_progress', e.target.checked)}
      />
      <CheckboxField
        label="Active (can be used for new examinations)"
        checked={form.is_active}
        onChange={(e) => set('is_active', e.target.checked)}
      />
    </FormModal>
  );
}

// ------------------------------------------------------------------ grading

function SchemesCard() {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const schemes = useQuery({
    queryKey: examKeys.schemes,
    queryFn: ({ signal }) => api.exams.admin.grading.list(signal),
  });
  const [editing, setEditing] = useState<GradingScheme | 'new' | null>(null);
  const [removing, setRemoving] = useState<GradingScheme | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.exams.admin.grading.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: examKeys.schemes });
      setRemoving(null);
      toast.success('Grading scheme deleted');
    },
  });
  return (
    <Card>
      <CardHeader
        icon={Award}
        tone="accent"
        title="Grading schemes"
        description="A student passes when every subject is passed and the percentage reaches a pass band. Bands lock once a result using them is published."
        actions={
          <Button
            size="sm"
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() => setEditing('new')}
          >
            Add grading scheme
          </Button>
        }
      />
      <QueryBlock query={schemes} label="grading schemes">
        {(rows) => (
          <Table caption="Grading schemes">
            <thead>
              <tr>
                <Th>Scheme</Th>
                <Th>Bands</Th>
                <Th>Examinations</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <Tr key={s.id}>
                  <Td>
                    <span className="font-medium text-ink">{s.name}</span>
                    {s.is_default ? (
                      <Badge tone="info" className="ml-2">
                        Default
                      </Badge>
                    ) : null}
                    {s.locked ? <Badge className="ml-2">Locked</Badge> : null}
                  </Td>
                  <Td>
                    {s.bands
                      .map(
                        (b) =>
                          `${b.label} ${formatMarks(b.min_percentage)}%+${b.is_pass ? '' : ' (fail)'}`,
                      )
                      .join(' · ')}
                  </Td>
                  <Td className="tabular-nums">{s.examination_count}</Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Edit ${s.name}`}
                        leadingIcon={<Pencil className="size-4" aria-hidden />}
                        onClick={() => setEditing(s)}
                      >
                        Edit
                      </Button>
                      {!s.is_default && s.examination_count === 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete ${s.name}`}
                          leadingIcon={<Trash2 className="size-4" aria-hidden />}
                          onClick={() => setRemoving(s)}
                        >
                          Delete
                        </Button>
                      ) : null}
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </QueryBlock>
      <DialogPresence>
        {editing ? (
          <SchemeModal
            scheme={editing === 'new' ? null : editing}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </DialogPresence>
      <ConfirmDialog
        open={removing !== null}
        title={`Delete ${removing?.name ?? ''}?`}
        confirmLabel="Delete scheme"
        busy={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
        onCancel={() => setRemoving(null)}
      >
        No examination uses this scheme.
        {remove.isError ? (
          <span className="mt-2 block text-danger">{problemText(remove.error)}</span>
        ) : null}
      </ConfirmDialog>
    </Card>
  );
}

interface BandDraft {
  label: string;
  min_percentage: string;
  grade_point: string;
  is_pass: boolean;
}

function SchemeModal({ scheme, onClose }: { scheme: GradingScheme | null; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const presets = useQuery({
    queryKey: examKeys.presets,
    queryFn: ({ signal }) => api.exams.admin.grading.presets(signal),
  });
  const toDraft = (b: {
    label: string;
    min_percentage: number;
    grade_point: number | null;
    is_pass: boolean;
  }): BandDraft => ({
    label: b.label,
    min_percentage: String(b.min_percentage),
    grade_point: b.grade_point === null ? '' : String(b.grade_point),
    is_pass: b.is_pass,
  });
  const [name, setName] = useState(scheme?.name ?? '');
  const [isDefault, setIsDefault] = useState(scheme?.is_default ?? false);
  const [bands, setBands] = useState<BandDraft[]>(
    scheme
      ? scheme.bands.map(toDraft)
      : [
          { label: 'Pass', min_percentage: '40', grade_point: '', is_pass: true },
          { label: 'Fail', min_percentage: '0', grade_point: '', is_pass: false },
        ],
  );
  const locked = Boolean(scheme?.locked);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        is_default: isDefault,
        ...(locked
          ? {}
          : {
              bands: bands.map((b): GradingBandInput => ({
                label: b.label,
                min_percentage: b.min_percentage,
                grade_point: b.grade_point || null,
                is_pass: b.is_pass,
              })),
            }),
      };
      return scheme
        ? api.exams.admin.grading.update(scheme.id, body)
        : api.exams.admin.grading.create(body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: examKeys.schemes });
      toast.success(scheme ? 'Grading scheme saved' : 'Grading scheme added');
      onClose();
    },
  });
  const errors = fieldErrorsOf(save.error);
  const update = (index: number, patch: Partial<BandDraft>) =>
    setBands((list) => list.map((b, i) => (i === index ? { ...b, ...patch } : b)));
  const bandErrors = Object.entries(errors)
    .filter(([k]) => k.startsWith('bands'))
    .map(([, v]) => v);

  return (
    <FormModal
      open
      title={scheme ? `Edit ${scheme.name}` : 'Add grading scheme'}
      submitLabel={scheme ? 'Save scheme' : 'Add scheme'}
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      size="lg"
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <TextField
        label="Name"
        value={name}
        error={errors.name}
        onChange={(e) => setName(e.target.value)}
      />
      <CheckboxField
        label="Default for new examinations"
        checked={isDefault}
        disabled={Boolean(scheme?.is_default)}
        onChange={(e) => setIsDefault(e.target.checked)}
      />
      {locked ? (
        <p className="text-sm text-ink-muted">
          Published results use these bands, so they cannot change. Add a new scheme instead.
        </p>
      ) : (
        <>
          {!scheme ? (
            <SelectField
              label="Start from a preset"
              placeholder="Choose a preset"
              options={(presets.data ?? []).map((p) => ({ value: p.key, label: p.name }))}
              value=""
              onChange={(e) => {
                const preset = presets.data?.find((p) => p.key === e.target.value);
                if (preset) setBands(preset.bands.map(toDraft));
              }}
            />
          ) : null}
          <Table caption="Grade bands">
            <thead>
              <tr>
                <Th className="min-w-36">Grade</Th>
                <Th className="min-w-28">From %</Th>
                <Th className="min-w-28">Grade point</Th>
                <Th>Pass</Th>
                <Th>
                  <span className="sr-only">Remove</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {bands.map((b, i) => (
                <Tr key={i}>
                  <Td>
                    <input
                      aria-label={`Band ${i + 1} label`}
                      className={fieldStyles({ className: 'h-10 px-3' })}
                      value={b.label}
                      onChange={(e) => update(i, { label: e.target.value })}
                    />
                  </Td>
                  <Td>
                    <input
                      aria-label={`Band ${i + 1} minimum percentage`}
                      inputMode="decimal"
                      className={fieldStyles({ className: 'h-10 px-3 text-right' })}
                      value={b.min_percentage}
                      onChange={(e) => update(i, { min_percentage: e.target.value })}
                    />
                  </Td>
                  <Td>
                    <input
                      aria-label={`Band ${i + 1} grade point`}
                      inputMode="decimal"
                      className={fieldStyles({ className: 'h-10 px-3 text-right' })}
                      value={b.grade_point}
                      onChange={(e) => update(i, { grade_point: e.target.value })}
                    />
                  </Td>
                  <Td>
                    <TickBox
                      aria-label={`Band ${i + 1} is a pass`}
                      checked={b.is_pass}
                      onChange={(e) => update(i, { is_pass: e.target.checked })}
                    />
                  </Td>
                  <Td>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove band ${i + 1}`}
                      disabled={bands.length <= 2}
                      onClick={() => setBands((list) => list.filter((_, j) => j !== i))}
                    >
                      Remove
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          {bandErrors.length ? (
            <p role="alert" className="text-sm text-danger">
              {bandErrors.join(' ')}
            </p>
          ) : null}
          <div>
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Plus className="size-4" aria-hidden />}
              onClick={() =>
                setBands((list) => [
                  ...list,
                  { label: '', min_percentage: '', grade_point: '', is_pass: true },
                ])
              }
            >
              Add band
            </Button>
          </div>
        </>
      )}
    </FormModal>
  );
}
