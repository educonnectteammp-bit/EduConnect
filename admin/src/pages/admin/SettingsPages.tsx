import type {
  InstitutionDetail,
  InstitutionSettings,
  SettingDefinition,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { roleLabel, titleCase } from '@educonnect/screens';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  DialogPresence,
  SelectField,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Minus, Plus, School, SlidersHorizontal, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import { blankToNull, fieldErrorsOf, permissionLabel, problemText } from '../../lib/admin';
import { setInstitutionScope } from '../../lib/institutionScope';

const institutionKey = ['admin', 'institution'] as const;
// ------------------------------------------------------------ college

export function InstitutionPage() {
  const { api, can } = useAuth();
  const institution = useQuery({
    queryKey: institutionKey,
    queryFn: ({ signal }) => api.admin.institution.get(signal),
  });
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'System' }, { label: 'College and settings' }]}
        title="College and settings"
        description="Your college's details and the rules EduConnect applies across it."
      />
      <QueryBlock query={institution} label="college details">
        {(data) => (
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <InstitutionForm
              key={`${data.id}-info`}
              institution={data}
              editable={can('academics.manage')}
            />
            <SettingsForm
              key={`${data.id}-settings`}
              institution={data}
              editable={can('academics.manage')}
            />
          </div>
        )}
      </QueryBlock>
    </>
  );
}

function InstitutionForm({
  institution,
  editable,
}: {
  institution: InstitutionDetail;
  editable: boolean;
}) {
  const { api, hasRole } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isSuper = hasRole('SUPER_ADMIN');
  const initial = {
    name: institution.name,
    code: institution.code,
    address: institution.address ?? '',
    city: institution.city ?? '',
    state: institution.state ?? '',
    phone: institution.phone ?? '',
    email: institution.email ?? '',
    website: institution.website ?? '',
    timezone: institution.timezone,
  };
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);

  const save = useMutation({
    mutationFn: () => {
      const body = blankToNull({ ...values }) as Partial<InstitutionDetail>;
      if (!isSuper) delete body.code;
      return api.admin.institution.update(body);
    },
    onSuccess: async () => {
      setErrors({});
      toast.success('College details saved');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
    },
    onError: (e) => {
      setErrors(fieldErrorsOf(e));
      toast.error('College details not saved', problemText(e));
    },
  });

  function field(name: keyof typeof values) {
    return {
      value: values[name],
      error: errors[name],
      disabled: !editable,
      onChange: (e: { target: { value: string } }) => {
        setValues((v) => ({ ...v, [name]: e.target.value }));
        setErrors(({ [name]: _cleared, ...rest }) => rest);
      },
    };
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <Card>
      <CardHeader
        icon={School}
        title="College information"
        description={`${institution.student_count} students · ${institution.teacher_count} teachers`}
      />
      <CardBody>
        <form noValidate onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <TextField label="College name" required className="sm:col-span-2" {...field('name')} />
          <TextField
            label="Code"
            {...field('code')}
            disabled={!editable || !isSuper}
            hint={
              isSuper
                ? 'Unique across EduConnect.'
                : 'Only a platform administrator can change the code.'
            }
          />
          <TextField
            label="Time zone"
            hint="IANA name, e.g. Asia/Kolkata."
            {...field('timezone')}
          />
          <TextField label="Address" className="sm:col-span-2" {...field('address')} />
          <TextField label="City" {...field('city')} />
          <TextField label="State" {...field('state')} />
          <TextField label="Phone" type="tel" {...field('phone')} />
          <TextField label="Email" type="email" {...field('email')} />
          <TextField
            label="Website"
            type="url"
            placeholder="https://"
            className="sm:col-span-2"
            {...field('website')}
          />
          {editable ? (
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                Save college details
              </Button>
              {dirty ? (
                <Button variant="ghost" onClick={() => setValues(initial)}>
                  Discard changes
                </Button>
              ) : null}
            </div>
          ) : null}
        </form>
      </CardBody>
    </Card>
  );
}

function SettingsForm({
  institution,
  editable,
}: {
  institution: InstitutionDetail;
  editable: boolean;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const schema = institution.settings_schema ?? [];
  const [values, setValues] = useState<InstitutionSettings>(institution.settings);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const dirty = JSON.stringify(values) !== JSON.stringify(institution.settings);

  const save = useMutation({
    mutationFn: () => {
      const changed: InstitutionSettings = {};
      for (const def of schema) {
        if (values[def.key] !== institution.settings[def.key])
          changed[def.key] = values[def.key] as never;
      }
      return api.admin.institution.updateSettings(changed);
    },
    onSuccess: async () => {
      setErrors({});
      toast.success('Settings saved');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => {
      setErrors(fieldErrorsOf(e));
      toast.error('Settings not saved', problemText(e));
    },
  });

  function control(def: SettingDefinition) {
    const value = values[def.key];
    const set = (next: number | boolean | string) => {
      setValues((v) => ({ ...v, [def.key]: next }));
      setErrors(({ [def.key]: _cleared, ...rest }) => rest);
    };
    if (def.kind === 'bool') {
      return (
        <CheckboxField
          key={def.key}
          label={def.label}
          disabled={!editable}
          checked={value === true}
          onChange={(e) => set(e.target.checked)}
        />
      );
    }
    if (def.kind === 'choice') {
      const chosen = def.choice_labels?.[String(value)] ?? '';
      return (
        <SelectField
          key={def.key}
          label={def.label}
          disabled={!editable}
          error={errors[def.key]}
          options={def.choices.map((c) => ({ value: c, label: def.choice_labels?.[c] ?? c }))}
          value={String(value)}
          onChange={(e) => set(e.target.value)}
          // A long choice does not fit the closed box on a phone, so it is repeated below.
          hint={chosen.length > 28 ? <span className="sm:hidden">{chosen}</span> : undefined}
        />
      );
    }
    return (
      <TextField
        key={def.key}
        label={def.label}
        type="number"
        disabled={!editable}
        min={def.minimum ?? undefined}
        max={def.maximum ?? undefined}
        hint={
          def.minimum !== null && def.maximum !== null
            ? `Between ${def.minimum} and ${def.maximum}.`
            : undefined
        }
        error={errors[def.key]}
        value={String(value)}
        onChange={(e) => set(e.target.value === '' ? '' : Number(e.target.value))}
      />
    );
  }

  const numbers = schema.filter((d) => d.kind !== 'bool' && d.kind !== 'choice');
  const choices = schema.filter((d) => d.kind === 'choice');
  const toggles = schema.filter((d) => d.kind === 'bool');

  return (
    <Card>
      <CardHeader
        icon={SlidersHorizontal}
        tone="accent"
        title="Institution-wide settings"
        description="Used by attendance alerts, fee reminders and notifications."
      />
      <CardBody>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
          className="flex flex-col gap-5"
        >
          <div className="grid gap-4 sm:grid-cols-2">{numbers.map(control)}</div>
          {/* Their choices are whole sentences, so they get the full width. */}
          {choices.map(control)}
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-sm font-medium text-ink">Notifications</legend>
            {toggles.map(control)}
          </fieldset>
          {editable ? (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                Save settings
              </Button>
              {dirty ? (
                <Button variant="ghost" onClick={() => setValues(institution.settings)}>
                  Discard changes
                </Button>
              ) : null}
            </div>
          ) : null}
        </form>
      </CardBody>
    </Card>
  );
}

// ------------------------------------------------- colleges (super admin)

export function InstitutionsPage() {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const institutions = useQuery({
    queryKey: ['admin', 'institutions'],
    queryFn: ({ signal }) => api.admin.institution.list(signal),
  });
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'System' }, { label: 'Colleges' }]}
        title="Colleges"
        description="Every college on this EduConnect platform. Choose one to manage it."
        actions={
          <Button
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() => setCreating(true)}
          >
            Add college
          </Button>
        }
      />
      <Card>
        <QueryBlock query={institutions} label="colleges">
          {(items) => (
            <Table caption="Colleges">
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Code</Th>
                  <Th className="text-right">Students</Th>
                  <Th className="text-right">Teachers</Th>
                  <Th>Administrators</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <Tr key={i.id}>
                    <Td className="font-medium text-ink">{i.name}</Td>
                    <Td>{i.code}</Td>
                    <Td className="text-right tabular-nums">{i.student_count}</Td>
                    <Td className="text-right tabular-nums">{i.teacher_count}</Td>
                    <Td>
                      <Link
                        to={`/administrators?institution_id=${i.id}`}
                        aria-label={`Administrators of ${i.name}: ${i.admin_count ?? 0}`}
                        className="font-medium text-brand-700 hover:underline"
                      >
                        {i.admin_count ? i.admin_count : 'None, add one'}
                      </Link>
                    </Td>
                    <Td>
                      <Badge tone={i.status === 'active' ? 'success' : 'neutral'}>
                        {titleCase(i.status)}
                      </Badge>
                    </Td>
                    <Td className="text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setInstitutionScope(i.id);
                          void queryClient.resetQueries({ queryKey: ['admin'] });
                          toast.success(`Now managing ${i.name}`);
                        }}
                      >
                        Manage
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </QueryBlock>
      </Card>
      <DialogPresence>
        {creating ? (
          <CreateInstitutionModal
            onClose={() => setCreating(false)}
            onSaved={async (created) => {
              setCreating(false);
              toast.success('College added', created.name);
              await queryClient.invalidateQueries({ queryKey: ['admin', 'institutions'] });
            }}
          />
        ) : null}
      </DialogPresence>
    </>
  );
}

function CreateInstitutionModal({
  onClose,
  onSaved,
}: {
  onClose(): void;
  onSaved(i: InstitutionDetail): Promise<void>;
}) {
  const { api } = useAuth();
  const [values, setValues] = useState({
    name: '',
    code: '',
    city: '',
    state: '',
    timezone: 'Asia/Kolkata',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      api.admin.institution.create(blankToNull({ ...values }) as Partial<InstitutionDetail>),
    onSuccess: onSaved,
    onError: (e) => setErrors(fieldErrorsOf(e)),
  });
  const field = (name: keyof typeof values) => ({
    value: values[name],
    error: errors[name],
    onChange: (e: { target: { value: string } }) =>
      setValues((v) => ({ ...v, [name]: e.target.value })),
  });
  return (
    <FormModal
      open
      title="Add college"
      submitLabel="Create college"
      busy={save.isPending}
      error={
        save.isError && Object.keys(fieldErrorsOf(save.error)).length === 0
          ? problemText(save.error)
          : null
      }
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <TextField label="Name" required {...field('name')} />
      <TextField label="Code" required hint="Letters, digits, - or _." {...field('code')} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="City" {...field('city')} />
        <TextField label="State" {...field('state')} />
      </div>
      <TextField label="Time zone" {...field('timezone')} />
    </FormModal>
  );
}

// ------------------------------------------------------- roles

export function RolesPage() {
  const { api } = useAuth();
  const roles = useQuery({
    queryKey: ['admin', 'roles'],
    queryFn: ({ signal }) => api.admin.roles(signal),
    staleTime: Infinity,
  });
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'System' }, { label: 'Roles and permissions' }]}
        title="Roles and permissions"
        description="What each role can do. The server enforces these on every request, whatever the screen shows."
      />
      <Card>
        <CardHeader
          icon={ShieldCheck}
          tone="success"
          title="Permission matrix"
          description={
            <>
              <Plus className="inline size-3.5" aria-hidden /> marks a permission that can be
              granted to an individual teacher from their page in{' '}
              <Link to="/teachers" className="font-medium text-brand-700 hover:underline">
                Teachers
              </Link>
              . Accounts are activated and deactivated in{' '}
              <Link to="/users" className="font-medium text-brand-700 hover:underline">
                Users
              </Link>
              .
            </>
          }
        />
        <QueryBlock query={roles} label="roles">
          {(data) => (
            <Table caption="Permissions by role">
              <thead>
                <tr>
                  <Th>Permission</Th>
                  {data.roles.map((r) => (
                    <Th key={r.role} className="text-center">
                      {roleLabel(r.role)}
                    </Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.permissions.map((p) => (
                  <Tr key={p.permission}>
                    <Td>
                      <span className="font-medium text-ink">{p.description}</span>
                      <p className="text-xs text-ink-muted">
                        <code>{p.permission}</code>
                      </p>
                    </Td>
                    {data.roles.map((r) => {
                      const has = r.permissions.includes(p.permission);
                      const grantable = r.grantable.includes(p.permission);
                      return (
                        <Td key={r.role} className="text-center">
                          {has ? (
                            <Check className="mx-auto size-4 text-success" aria-label="Allowed" />
                          ) : grantable ? (
                            <Plus
                              className="mx-auto size-4 text-info"
                              aria-label={`Can be granted: ${permissionLabel(p.permission)}`}
                            />
                          ) : (
                            <Minus
                              className="mx-auto size-4 text-ink-faint"
                              aria-label="Not allowed"
                            />
                          )}
                        </Td>
                      );
                    })}
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </QueryBlock>
      </Card>
    </>
  );
}
