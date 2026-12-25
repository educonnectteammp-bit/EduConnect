import type { AcademicOptions, AcademicRecord } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Badge,
  Button,
  Card,
  CheckboxField,
  ConfirmDialog,
  DialogPresence,
  EmptyState,
  SelectField,
  SortableTh,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useParams } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody } from '../../components/ListParts';
import { fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import { useAcademicOptions } from '../../lib/useAcademicOptions';
import {
  cellText,
  initialValues,
  resourceConfig,
  toBody,
  type FieldConfig,
  type ResourceConfig,
} from './academicConfig';

export function AcademicResourcePage() {
  const { resource } = useParams();
  const config = resourceConfig(resource);
  if (!config) return <Navigate to="/academics/departments" replace />;
  // key: a fresh page (state, URL filters) per resource.
  return <ResourceList key={config.resource} config={config} />;
}

type Editing = { mode: 'create' } | { mode: 'edit'; row: AcademicRecord } | null;

function ResourceList({ config }: { config: ResourceConfig }) {
  const { api, can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListState(
    config.defaultSort,
    config.filters.map((f) => f.name),
  );
  const options = useAcademicOptions();
  const canManage = can('academics.manage');
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<AcademicRecord | null>(null);

  const rows = useQuery({
    queryKey: ['admin', 'academics', config.resource, list.query],
    queryFn: ({ signal }) => api.admin.academics.list(config.resource, list.query, signal),
    placeholderData: keepPreviousData,
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin', 'academics'] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'dashboard'] }),
    ]);

  const remove = useMutation({
    mutationFn: (row: AcademicRecord) => api.admin.academics.remove(config.resource, row.id),
    onSuccess: async (_data, row) => {
      setDeleting(null);
      toast.success(`${capitalise(config.singular)} deleted`, config.recordName(row));
      await refresh();
    },
    onError: (error) => {
      setDeleting(null);
      toast.error(`The ${config.singular} was not deleted`, problemText(error));
    },
  });

  const singular = capitalise(config.singular);

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Academic structure' }, { label: config.title }]}
        title={config.title}
        description={config.description}
        actions={
          canManage ? (
            <Button
              leadingIcon={<Plus className="size-4" aria-hidden />}
              onClick={() => setEditing({ mode: 'create' })}
            >
              Add {config.singular}
            </Button>
          ) : null
        }
      />
      <Card>
        <ListToolbar
          label={`Search ${config.title.toLowerCase()}`}
          placeholder={config.searchPlaceholder}
          value={list.q}
          onSearch={list.setQuery}
        >
          {config.filters.map((filter) => (
            <SelectField
              key={filter.name}
              label={filter.label}
              className="min-w-44"
              placeholder="All"
              options={options.data ? filter.options(options.data) : []}
              value={list.filters[filter.name] ?? ''}
              onChange={(event) => list.setFilter(filter.name, event.target.value)}
            />
          ))}
        </ListToolbar>
        <PagedBody
          query={rows}
          label={config.title.toLowerCase()}
          columns={config.columns.length + 1}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<Layers className="size-5" aria-hidden />}
              title={`No ${config.title.toLowerCase()} yet`}
              description={config.description}
              action={
                canManage ? (
                  <Button onClick={() => setEditing({ mode: 'create' })}>
                    Add {config.singular}
                  </Button>
                ) : null
              }
            />
          }
        >
          {(items) => (
            <Table caption={config.title}>
              <thead>
                <tr>
                  {config.columns.map((column) =>
                    column.sort ? (
                      <SortableTh
                        key={column.key}
                        column={column.sort}
                        sort={list.sort}
                        onSort={list.setSort}
                        className={column.numeric ? 'text-right' : undefined}
                      >
                        {column.label}
                      </SortableTh>
                    ) : (
                      <Th key={column.key} className={column.numeric ? 'text-right' : undefined}>
                        {column.label}
                      </Th>
                    ),
                  )}
                  {canManage ? <Th className="text-right">Actions</Th> : null}
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <Tr key={row.id}>
                    {config.columns.map((column, index) => (
                      <Td
                        key={column.key}
                        className={
                          column.numeric
                            ? 'text-right tabular-nums'
                            : index === 0
                              ? 'font-medium text-ink'
                              : undefined
                        }
                      >
                        {column.key === 'is_current' && row.is_current ? (
                          <Badge tone="success">Current</Badge>
                        ) : (
                          cellText(row, column)
                        )}
                      </Td>
                    ))}
                    {canManage ? (
                      <Td className="text-right">
                        <div className="inline-flex">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Edit ${config.recordName(row)}`}
                            title="Edit"
                            onClick={() => setEditing({ mode: 'edit', row })}
                          >
                            <Pencil className="size-4" aria-hidden />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${config.recordName(row)}`}
                            title="Delete"
                            onClick={() => setDeleting(row)}
                          >
                            <Trash2 className="size-4 text-danger" aria-hidden />
                          </Button>
                        </div>
                      </Td>
                    ) : null}
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>

      <DialogPresence>
        {editing ? (
          <ResourceForm
            config={config}
            editing={editing}
            options={options.data}
            onClose={() => setEditing(null)}
            onSaved={async (row, created) => {
              setEditing(null);
              toast.success(
                created ? `${singular} created` : `${singular} updated`,
                config.recordName(row),
              );
              await refresh();
            }}
          />
        ) : null}
      </DialogPresence>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${config.singular}?`}
        confirmLabel={deleting ? `Delete ${config.recordName(deleting)}` : 'Delete'}
        busy={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onCancel={() => setDeleting(null)}
      >
        {deleting ? (
          <>
            <strong className="text-ink">{config.recordName(deleting)}</strong> will be removed. A{' '}
            {config.singular} that is still in use cannot be deleted; you will be told what uses it.
          </>
        ) : null}
      </ConfirmDialog>
    </>
  );
}

function ResourceForm({
  config,
  editing,
  options,
  onClose,
  onSaved,
}: {
  config: ResourceConfig;
  editing: NonNullable<Editing>;
  options: AcademicOptions | undefined;
  onClose(): void;
  onSaved(row: AcademicRecord, created: boolean): Promise<void>;
}) {
  const { api } = useAuth();
  const isEdit = editing.mode === 'edit';
  const [values, setValues] = useState(() =>
    initialValues(config, isEdit ? editing.row : undefined),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: () => {
      const body = toBody(config, values, isEdit);
      return isEdit
        ? api.admin.academics.update(config.resource, editing.row.id, body)
        : api.admin.academics.create(config.resource, body);
    },
    onSuccess: (row) => onSaved(row, !isEdit),
    onError: (error) => setErrors(fieldErrorsOf(error)),
  });

  function set(name: string, value: string) {
    setValues((previous) => ({ ...previous, [name]: value }));
    if (errors[name]) setErrors(({ [name]: _cleared, ...rest }) => rest);
  }

  const fieldNames = new Set(config.fields.map((f) => f.name));
  const generalError =
    save.isError && !Object.keys(fieldErrorsOf(save.error)).some((name) => fieldNames.has(name))
      ? problemText(save.error)
      : null;

  return (
    <FormModal
      open
      title={isEdit ? `Edit ${config.singular}` : `Add ${config.singular}`}
      description={isEdit ? config.recordName(editing.row) : config.description}
      submitLabel={isEdit ? 'Save changes' : `Create ${config.singular}`}
      busy={save.isPending}
      error={generalError}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      {config.fields.map((field) => (
        <Field
          key={field.name}
          field={field}
          value={values[field.name] ?? ''}
          error={errors[field.name]}
          locked={isEdit && field.editable === false}
          options={options}
          values={values}
          onChange={(value) => set(field.name, value)}
        />
      ))}
    </FormModal>
  );
}

function Field({
  field,
  value,
  error,
  locked,
  options,
  values,
  onChange,
}: {
  field: FieldConfig;
  value: string;
  error?: string;
  locked: boolean;
  options: AcademicOptions | undefined;
  values: Record<string, string>;
  onChange(value: string): void;
}) {
  const hint = locked ? 'Fixed after the record is created.' : field.hint;
  if (field.kind === 'bool') {
    return (
      <CheckboxField
        label={field.label}
        hint={hint}
        checked={value === 'true'}
        disabled={locked}
        onChange={(event) => onChange(event.target.checked ? 'true' : '')}
      />
    );
  }
  if (field.kind === 'ref' || field.kind === 'choice') {
    const list =
      field.kind === 'ref'
        ? options && field.options
          ? field.options(options, values)
          : []
        : (field.choices ?? []);
    return (
      <SelectField
        label={field.label}
        hint={hint}
        error={error}
        required={field.required}
        disabled={locked}
        placeholder={field.kind === 'ref' ? `Choose ${field.label.toLowerCase()}` : undefined}
        options={list}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  return (
    <TextField
      label={field.label}
      hint={hint}
      error={error}
      required={field.required}
      disabled={locked}
      placeholder={field.placeholder}
      type={field.kind === 'date' ? 'date' : 'text'}
      inputMode={
        field.kind === 'int' ? 'numeric' : field.kind === 'decimal' ? 'decimal' : undefined
      }
      autoCapitalize={field.kind === 'code' ? 'characters' : undefined}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function capitalise(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
