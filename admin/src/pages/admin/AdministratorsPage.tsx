import type { AdministratorInput, CollegeAdministrator } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Button,
  Card,
  DescriptionList,
  DialogPresence,
  EmptyState,
  Modal,
  SelectField,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, UserRoundCog } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody, PersonCell } from '../../components/ListParts';
import { blankToNull, fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import { AccountBadge } from './TeachersPages';

/**
 * College administrators, for the super admin only (A-214): who runs each college, and
 * everything that can change about them. The server checks the role on every request.
 */

type Action = 'edit' | 'replace' | 'deactivate' | 'activate' | 'remove' | 'restore';
type Dialog = { kind: 'add' } | { kind: 'manage' | Action; admin: CollegeAdministrator } | null;

const canResend = (a: CollegeAdministrator) =>
  !a.removed_at && a.status !== 'disabled' && a.last_login_at === null;

function StatusBadge({ admin }: { admin: CollegeAdministrator }) {
  return <AccountBadge status={admin.removed_at ? 'removed' : admin.status} />;
}

export function AdministratorsPage() {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListState('college', ['institution_id', 'status']);
  const [dialog, setDialog] = useState<Dialog>(null);

  const colleges = useQuery({
    queryKey: ['admin', 'institutions'],
    queryFn: ({ signal }) => api.admin.institution.list(signal),
  });
  const { sort: _fixed, ...query } = list.query;
  const admins = useQuery({
    queryKey: ['admin', 'administrators', query],
    queryFn: ({ signal }) => api.admin.administrators.list(query, signal),
    placeholderData: keepPreviousData,
  });

  const close = () => setDialog(null);
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin'] }),
      queryClient.invalidateQueries({ queryKey: ['users'] }),
    ]);
  };
  /** After a save that may have emailed a set-password link. */
  async function saved(title: string, admin: CollegeAdministrator) {
    close();
    if (admin.invite_sent === false) {
      toast.error(
        `${title}, but the email could not be sent`,
        'Open Manage and choose Resend email.',
      );
    } else if (admin.invite_sent) {
      toast.success(title, `A link to choose a password was emailed to ${admin.email}.`);
    } else {
      toast.success(title);
    }
    await refresh();
  }

  const resend = useMutation({
    mutationFn: (admin: CollegeAdministrator) => api.admin.administrators.resendInvite(admin.id),
    onSuccess: (r, admin) => {
      close();
      if (r.invite_sent) toast.success('Email sent', `Sent to ${admin.email}.`);
      else toast.error('The email could not be sent', 'Try again in a few minutes.');
    },
    onError: (e) => {
      close();
      toast.error('Email not sent', problemText(e));
    },
  });

  const without = (colleges.data ?? []).filter((c) => c.status === 'active' && !c.admin_count);
  const options = (colleges.data ?? []).map((c) => ({
    value: c.id,
    label: `${c.name} (${c.code})`,
  }));

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'System' }, { label: 'College administrators' }]}
        title="College administrators"
        description="The people who run each college on EduConnect. Only super administrators see this page."
        actions={
          <Button
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() => setDialog({ kind: 'add' })}
          >
            Add administrator
          </Button>
        }
      />

      {without.length ? (
        <Alert tone="warning" className="mb-4" title="Colleges without an administrator">
          {without.map((c) => c.name).join(', ')}
        </Alert>
      ) : null}

      <Card>
        <ListToolbar
          label="Search administrators"
          placeholder="Name, email or college"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="College"
            className="min-w-52"
            placeholder="All"
            options={options}
            value={list.filters.institution_id}
            onChange={(e) => list.setFilter('institution_id', e.target.value)}
          />
          <SelectField
            label="Status"
            className="min-w-36"
            placeholder="All current"
            options={[
              { value: 'active', label: 'Active' },
              { value: 'invited', label: 'Invited' },
              { value: 'disabled', label: 'Deactivated' },
              { value: 'removed', label: 'Removed' },
            ]}
            value={list.filters.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={admins}
          label="administrators"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<UserRoundCog className="size-5" aria-hidden />}
              title="No administrators yet"
              description="Add the person who will run a college."
              action={<Button onClick={() => setDialog({ kind: 'add' })}>Add administrator</Button>}
            />
          }
        >
          {(items) => (
            <Table caption="College administrators">
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>College</Th>
                  <Th>Status</Th>
                  <Th>Last sign-in</Th>
                  <Th className="text-right">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <Tr key={a.id}>
                    <Td>
                      <PersonCell name={a.full_name} detail={a.email} />
                    </Td>
                    <Td>
                      {a.institution_name}
                      {a.designation ? (
                        <p className="text-xs text-ink-muted">{a.designation}</p>
                      ) : null}
                    </Td>
                    <Td>
                      <StatusBadge admin={a} />
                      {a.disabled_reason ? (
                        <p className="mt-1 text-xs text-ink-muted">{a.disabled_reason}</p>
                      ) : null}
                    </Td>
                    <Td className="whitespace-nowrap">{formatDateTime(a.last_login_at)}</Td>
                    <Td className="text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={`Manage ${a.full_name}`}
                        onClick={() => setDialog({ kind: 'manage', admin: a })}
                      >
                        Manage
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>

      <DialogPresence>
        {dialog?.kind === 'manage' ? (
          <ManageModal
            admin={dialog.admin}
            resending={resend.isPending}
            onResend={() => resend.mutate(dialog.admin)}
            onChoose={(kind) => setDialog({ kind, admin: dialog.admin })}
            onClose={close}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {dialog?.kind === 'add' ? (
          <PersonModal
            title="Add administrator"
            description="They get a login for this college and an email with a link to choose their own password."
            submitLabel="Add and send email"
            colleges={(colleges.data ?? []).filter((c) => c.status === 'active')}
            initialCollege={list.filters.institution_id}
            save={(values) => api.admin.administrators.create(values)}
            onSaved={(a) => saved('Administrator added', a)}
            onClose={close}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {dialog?.kind === 'edit' ? (
          <PersonModal
            title="Edit administrator"
            description={dialog.admin.institution_name}
            submitLabel="Save changes"
            person={dialog.admin}
            save={({ email, ...values }) =>
              // The email goes only when it changed: it is their login.
              api.admin.administrators.update(
                dialog.admin.id,
                email && email !== dialog.admin.email ? { ...values, email } : values,
              )
            }
            onSaved={(a) => saved('Changes saved', a)}
            onClose={close}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {dialog?.kind === 'replace' ? (
          <PersonModal
            title={`Replace ${dialog.admin.full_name}`}
            description={`Enter the new administrator of ${dialog.admin.institution_name}.`}
            submitLabel="Replace administrator"
            note={
              <>
                {dialog.admin.full_name} is signed out and loses access at once. The new person gets
                an email to choose their own password
                {dialog.admin.open_queries
                  ? ` and takes over ${queries(dialog.admin.open_queries)}`
                  : ''}
                .
              </>
            }
            save={(values) => api.admin.administrators.replace(dialog.admin.id, values)}
            onSaved={(a) => saved('Administrator replaced', a)}
            onClose={close}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {dialog?.kind === 'deactivate' ||
        dialog?.kind === 'activate' ||
        dialog?.kind === 'remove' ||
        dialog?.kind === 'restore' ? (
          <StatusModal
            key={dialog.kind}
            kind={dialog.kind}
            admin={dialog.admin}
            onDone={(text) => {
              close();
              toast.success(text);
              void refresh();
            }}
            onClose={close}
          />
        ) : null}
      </DialogPresence>
    </>
  );
}

const queries = (n: number) => (n === 1 ? '1 open query' : `${n} open queries`);

// ---------------------------------------------------------------- manage

function ManageModal({
  admin: a,
  resending,
  onResend,
  onChoose,
  onClose,
}: {
  admin: CollegeAdministrator;
  resending: boolean;
  onResend(): void;
  onChoose(kind: Action): void;
  onClose(): void;
}) {
  const rows: { label: string; text: string; danger?: boolean; run(): void }[] = [];
  if (a.removed_at) {
    rows.push({
      label: 'Restore',
      text: 'Give them back their login for this college, with their old password.',
      run: () => onChoose('restore'),
    });
  } else {
    rows.push({
      label: 'Edit',
      text: 'Correct their name, email, phone or designation.',
      run: () => onChoose('edit'),
    });
    if (canResend(a)) {
      rows.push({
        label: 'Resend email',
        text: 'They have not signed in yet. Send the link to choose a password again.',
        run: onResend,
      });
    }
    rows.push({
      label: 'Replace',
      text: 'Someone else takes over this college. This person loses access.',
      run: () => onChoose('replace'),
    });
    rows.push(
      a.status === 'disabled'
        ? {
            label: 'Activate',
            text: 'Let them sign in again.',
            run: () => onChoose('activate'),
          }
        : {
            label: 'Deactivate',
            text: 'Block their login for now. They stay in the list.',
            run: () => onChoose('deactivate'),
          },
    );
    rows.push({
      label: 'Remove',
      text: 'End their access and take them off the list. Their past work is kept.',
      danger: true,
      run: () => onChoose('remove'),
    });
  }
  return (
    <Modal
      open
      title={a.full_name}
      description={a.institution_name}
      busy={resending}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose} disabled={resending}>
          Close
        </Button>
      }
    >
      <DescriptionList
        items={[
          { label: 'Email', value: a.email },
          { label: 'Phone', value: a.phone ?? '–' },
          { label: 'Designation', value: a.designation ?? '–' },
          { label: 'Status', value: <StatusBadge admin={a} /> },
        ]}
      />
      <ul className="mt-4 divide-y divide-line/70 border-t border-line/70">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center justify-between gap-4 py-3">
            <p className="text-sm text-ink-muted">{row.text}</p>
            <Button
              variant={row.danger ? 'danger' : 'secondary'}
              size="sm"
              className="shrink-0"
              loading={row.label === 'Resend email' && resending}
              disabled={resending}
              onClick={row.run}
            >
              {row.label}
            </Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

// ------------------------------------------------------ add, edit, replace

function PersonModal({
  title,
  description,
  submitLabel,
  note,
  person,
  colleges,
  initialCollege = '',
  save,
  onSaved,
  onClose,
}: {
  title: string;
  description: string;
  submitLabel: string;
  note?: ReactNode;
  person?: CollegeAdministrator;
  /** Only when adding: the college is fixed afterwards. */
  colleges?: { id: string; name: string; code: string }[];
  initialCollege?: string;
  save(values: AdministratorInput): Promise<CollegeAdministrator>;
  onSaved(admin: CollegeAdministrator): Promise<void>;
  onClose(): void;
}) {
  const [values, setValues] = useState({
    institution_id: initialCollege || (colleges?.length === 1 ? (colleges[0]?.id ?? '') : ''),
    full_name: person?.full_name ?? '',
    email: person?.email ?? '',
    phone: person?.phone ?? '',
    designation: person?.designation ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: () => {
      const { institution_id, ...rest } = blankToNull({ ...values });
      return save(colleges ? { ...rest, institution_id } : rest);
    },
    onSuccess: onSaved,
    onError: (e) => setErrors(fieldErrorsOf(e)),
  });
  const field = (name: keyof typeof values) => ({
    value: values[name],
    error: errors[name],
    onChange: (e: { target: { value: string } }) => {
      setValues((v) => ({ ...v, [name]: e.target.value }));
      setErrors(({ [name]: _cleared, ...rest }) => rest);
    },
  });
  return (
    <FormModal
      open
      title={title}
      description={description}
      submitLabel={submitLabel}
      busy={mutation.isPending}
      error={
        mutation.isError && !Object.keys(fieldErrorsOf(mutation.error)).some((k) => k in values)
          ? problemText(mutation.error)
          : null
      }
      onSubmit={() => mutation.mutate()}
      onClose={onClose}
    >
      {note ? <Alert tone="warning">{note}</Alert> : null}
      {colleges ? (
        <SelectField
          label="College"
          required
          placeholder="Choose a college"
          options={colleges.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }))}
          {...field('institution_id')}
        />
      ) : null}
      <TextField label="Full name" required autoComplete="off" {...field('full_name')} />
      <TextField
        label="Email"
        type="email"
        required
        autoComplete="off"
        hint={
          person
            ? 'Changing it changes the email they log in with.'
            : 'Use a real address they can open: the link to choose a password goes there.'
        }
        {...field('email')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Phone"
          type="tel"
          autoComplete="off"
          hint="10-digit mobile or +country code."
          {...field('phone')}
        />
        <TextField label="Designation" placeholder="Principal" {...field('designation')} />
      </div>
    </FormModal>
  );
}

// --------------------------------- deactivate, activate, remove, restore

const STATUS_TEXT = {
  deactivate: {
    verb: 'Deactivate',
    done: 'was deactivated and signed out everywhere.',
    body: 'They are signed out on every device and cannot sign in until you activate them again.',
  },
  activate: {
    verb: 'Activate',
    done: 'can sign in again.',
    body: 'They can sign in again with their existing password.',
  },
  remove: {
    verb: 'Remove',
    done: 'was removed.',
    body: 'They are signed out on every device, lose access and leave this list. Their past work and the audit log are kept. You can bring them back from the Removed filter.',
  },
  restore: {
    verb: 'Restore',
    done: 'is an administrator again.',
    body: 'They can sign in again with their existing password.',
  },
} as const;

function StatusModal({
  kind,
  admin,
  onDone,
  onClose,
}: {
  kind: keyof typeof STATUS_TEXT;
  admin: CollegeAdministrator;
  onDone(text: string): void;
  onClose(): void;
}) {
  const { api } = useAuth();
  const [reason, setReason] = useState('');
  const text = STATUS_TEXT[kind];
  const ending = kind === 'deactivate' || kind === 'remove';
  const change = useMutation({
    mutationFn: async () => {
      const why = reason.trim() || undefined;
      if (kind === 'deactivate') await api.users.deactivate(admin.id, why);
      else if (kind === 'activate') await api.users.activate(admin.id);
      else if (kind === 'remove') await api.admin.administrators.remove(admin.id, why);
      else await api.admin.administrators.restore(admin.id);
    },
    onSuccess: () => onDone(`${admin.full_name} ${text.done}`),
  });
  return (
    <Modal
      open
      title={`${text.verb} ${admin.full_name}?`}
      description={admin.institution_name}
      busy={change.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={change.isPending}>
            Cancel
          </Button>
          <Button
            variant={ending ? 'danger' : 'primary'}
            loading={change.isPending}
            onClick={() => change.mutate()}
          >
            {text.verb}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {change.isError ? (
          <Alert tone="danger" title="That did not work">
            {problemText(change.error)}
          </Alert>
        ) : null}
        {ending && admin.status !== 'disabled' && admin.other_admins === 0 ? (
          <Alert tone="warning" title={`${admin.institution_name} will have no administrator`}>
            Use Replace instead if someone else is taking over.
          </Alert>
        ) : null}
        <p>{text.body}</p>
        {kind === 'remove' && admin.open_queries ? (
          <p>
            {queries(admin.open_queries)} assigned to them{' '}
            {admin.open_queries === 1 ? 'goes' : 'go'} back to unassigned.
          </p>
        ) : null}
        {ending ? (
          <TextField
            label="Reason (optional)"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        ) : null}
      </div>
    </Modal>
  );
}
