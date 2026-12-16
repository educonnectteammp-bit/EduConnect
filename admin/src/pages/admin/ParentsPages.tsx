import {
  ApiClientError,
  type DuplicateMatch,
  type ParentDetail,
  type ParentInput,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime, statusTone, titleCase } from '@educonnect/screens';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  ConfirmDialog,
  DescriptionList,
  EmptyState,
  SelectField,
  SortableTh,
  StatusPage,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Pencil, Plus, Trash2, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { DuplicateWarning } from '../../components/DuplicateWarning';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody, QueryBlock } from '../../components/ListParts';
import {
  blankToNull,
  duplicateMatches,
  fieldErrorsOf,
  isPossibleDuplicate,
  problemText,
  useListState,
} from '../../lib/admin';
import { AccountBadge } from './TeachersPages';
import { MessageHistoryCard, ParentConsentCard } from '../../components/NotificationCards';

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'mr', label: 'Marathi' },
  { value: 'hi', label: 'Hindi' },
];

export function ParentsPage() {
  const { api, can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListState('name', ['has_login']);
  const [creating, setCreating] = useState(false);

  const parents = useQuery({
    queryKey: ['admin', 'parents', list.query],
    queryFn: ({ signal }) => api.admin.parents.list(list.query, signal),
    placeholderData: keepPreviousData,
  });
  const canManage = can('parents.manage');

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'People' }, { label: 'Parents' }]}
        title="Parents and guardians"
        description="Parent records, their portal sign-ins and the students they are linked to."
        actions={
          canManage ? (
            <Button
              leadingIcon={<Plus className="size-4" aria-hidden />}
              onClick={() => setCreating(true)}
            >
              Add parent
            </Button>
          ) : null
        }
      />
      <Card>
        <ListToolbar
          label="Search parents"
          placeholder="Name, phone or email"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Portal sign-in"
            className="min-w-40"
            placeholder="All"
            options={[
              { value: 'true', label: 'Has a sign-in' },
              { value: 'false', label: 'No sign-in' },
            ]}
            value={list.filters.has_login}
            onChange={(e) => list.setFilter('has_login', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={parents}
          label="parents"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<UsersRound className="size-5" aria-hidden />}
              title="No parents yet"
              description="Add parents here, from a student's page, or through a student import."
              action={
                canManage ? <Button onClick={() => setCreating(true)}>Add parent</Button> : null
              }
            />
          }
        >
          {(items) => (
            <Table caption="Parents">
              <thead>
                <tr>
                  <SortableTh column="name" sort={list.sort} onSort={list.setSort}>
                    Name
                  </SortableTh>
                  <SortableTh column="phone" sort={list.sort} onSort={list.setSort}>
                    Phone
                  </SortableTh>
                  <Th className="text-right">Children</Th>
                  <Th>Portal</Th>
                  <SortableTh column="created_at" sort={list.sort} onSort={list.setSort}>
                    Added
                  </SortableTh>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <Tr key={p.id}>
                    <Td>
                      <Link
                        to={`/parents/${p.id}`}
                        className="font-medium text-ink hover:text-brand-700 hover:underline"
                      >
                        {p.full_name}
                      </Link>
                      {p.email ? <p className="text-xs text-ink-muted">{p.email}</p> : null}
                    </Td>
                    <Td className="tabular-nums">{p.phone}</Td>
                    <Td className="text-right tabular-nums">{p.child_count}</Td>
                    <Td>
                      <AccountBadge status={p.account_status} />
                    </Td>
                    <Td>{formatDateTime(p.created_at)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
      {creating ? (
        <ParentFormModal
          onClose={() => setCreating(false)}
          onSaved={async (parent) => {
            setCreating(false);
            toast.success(
              'Parent added',
              parent.invite_sent ? 'A portal invitation was emailed.' : undefined,
            );
            await queryClient.invalidateQueries({ queryKey: ['admin'] });
            void navigate(`/parents/${parent.id}`);
          }}
        />
      ) : null}
    </>
  );
}

function ParentFormModal({
  parent,
  onClose,
  onSaved,
}: {
  parent?: ParentDetail;
  onClose(): void;
  onSaved(parent: ParentDetail): Promise<void>;
}) {
  const { api } = useAuth();
  const [values, setValues] = useState({
    full_name: parent?.full_name ?? '',
    phone: parent?.phone ?? '',
    email: parent?.email ?? '',
    whatsapp_phone: parent?.whatsapp_phone ?? '',
    occupation: parent?.occupation ?? '',
    preferred_language: parent?.preferred_language ?? 'en',
  });
  const [createLogin, setCreateLogin] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicates, setDuplicates] = useState<{
    message: string;
    matches: DuplicateMatch[];
  } | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const body = blankToNull({ ...values }) as ParentInput;
      if (parent) {
        // A login email goes only when it changed (A-196); it cannot be emptied.
        if (parent.profile_id && (!body.email || body.email === parent.email)) delete body.email;
        return api.admin.parents.update(parent.id, body);
      }
      return api.admin.parents.create({
        ...body,
        create_login: createLogin,
        confirm_duplicate: duplicates !== null,
      });
    },
    onSuccess: onSaved,
    onError: (e) => {
      if (isPossibleDuplicate(e)) {
        setDuplicates({ message: e.message, matches: duplicateMatches<DuplicateMatch>(e) });
        return;
      }
      setErrors(fieldErrorsOf(e));
    },
  });

  function field(name: keyof typeof values) {
    return {
      value: values[name],
      error: errors[name],
      onChange: (e: { target: { value: string } }) => {
        setValues((v) => ({ ...v, [name]: e.target.value }));
        setErrors(({ [name]: _cleared, ...rest }) => rest);
      },
    };
  }
  const general =
    save.isError && !duplicates && !Object.keys(fieldErrorsOf(save.error)).some((k) => k in values)
      ? problemText(save.error)
      : null;

  return (
    <FormModal
      open
      size="lg"
      title={parent ? 'Edit parent' : 'Add parent'}
      description={parent?.full_name}
      submitLabel={duplicates ? 'Add anyway' : parent ? 'Save changes' : 'Add parent'}
      busy={save.isPending}
      error={general}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      {duplicates ? (
        <DuplicateWarning
          message={duplicates.message}
          matches={duplicates.matches}
          linkTo={(m) => `/parents/${m.id}`}
        />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Full name" required {...field('full_name')} />
        <TextField
          label="Phone"
          type="tel"
          required
          hint="10-digit mobile or +country code."
          {...field('phone')}
        />
        <TextField
          label="Email"
          type="email"
          hint={
            parent?.profile_id
              ? 'Changing it changes the email they log in with; they verify the new address in Settings.'
              : 'Needed for a portal sign-in.'
          }
          {...field('email')}
        />
        <TextField
          label="WhatsApp number"
          type="tel"
          hint="Leave empty to use the phone number."
          {...field('whatsapp_phone')}
        />
        <TextField label="Occupation" {...field('occupation')} />
        <SelectField
          label="Preferred language"
          options={LANGUAGES}
          {...field('preferred_language')}
        />
      </div>
      {parent ? null : (
        <CheckboxField
          label="Create a portal sign-in and email an invitation"
          hint="Requires an email address."
          checked={createLogin}
          onChange={(e) => setCreateLogin(e.target.checked)}
        />
      )}
    </FormModal>
  );
}

export function ParentDetailPage() {
  const { parentId = '' } = useParams();
  const { api, can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'edit' | 'delete' | 'portal' | null>(null);

  const parent = useQuery({
    queryKey: ['admin', 'parents', 'detail', parentId],
    queryFn: ({ signal }) => api.admin.parents.get(parentId, signal),
    retry: (count, error) => !(error instanceof ApiClientError && error.status < 500) && count < 1,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin'] });

  const remove = useMutation({
    mutationFn: () => api.admin.parents.remove(parentId),
    onSuccess: async () => {
      setDialog(null);
      toast.success('Parent deleted');
      await refresh();
      void navigate('/parents');
    },
    onError: (e) => {
      setDialog(null);
      toast.error('The parent was not deleted', problemText(e));
    },
  });
  const portal = useMutation({
    mutationFn: () => api.admin.parents.grantPortalAccess(parentId),
    onSuccess: async (r) => {
      setDialog(null);
      if (r.invite_sent) toast.success('Portal sign-in created', 'An invitation was emailed.');
      else toast.error('Sign-in created, but the invitation email failed');
      await refresh();
    },
    onError: (e) => {
      setDialog(null);
      toast.error('Portal access not granted', problemText(e));
    },
  });

  if (parent.isError && parent.error instanceof ApiClientError && parent.error.status === 404) {
    return (
      <StatusPage
        code="404"
        title="Parent not found"
        description="This parent does not exist or belongs to another college."
        action={
          <Link to="/parents" className={buttonStyles()}>
            Parents
          </Link>
        }
      />
    );
  }
  const p = parent.data;
  const canManage = can('parents.manage');

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Parents', to: '/parents' }, { label: p?.full_name ?? 'Parent' }]}
        title={p?.full_name ?? 'Parent'}
        description={p ? `${p.phone}${p.email ? ` · ${p.email}` : ''}` : undefined}
        actions={
          p && canManage ? (
            <div className="flex flex-wrap gap-2">
              {!p.profile_id && p.email && can('users.manage') ? (
                <Button
                  variant="secondary"
                  leadingIcon={<KeyRound className="size-4" aria-hidden />}
                  onClick={() => setDialog('portal')}
                >
                  Give portal access
                </Button>
              ) : null}
              <Button
                variant="secondary"
                leadingIcon={<Trash2 className="size-4" aria-hidden />}
                onClick={() => setDialog('delete')}
              >
                Delete
              </Button>
              <Button
                leadingIcon={<Pencil className="size-4" aria-hidden />}
                onClick={() => setDialog('edit')}
              >
                Edit
              </Button>
            </div>
          ) : null
        }
      />
      <QueryBlock query={parent} label="parent">
        {(data) => (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Details" actions={<AccountBadge status={data.account_status} />} />
              <CardBody className="py-1">
                <DescriptionList
                  items={[
                    { label: 'Phone', value: data.phone },
                    { label: 'WhatsApp', value: data.whatsapp_phone ?? 'Same as phone' },
                    { label: 'Email', value: data.email ?? '–' },
                    { label: 'Occupation', value: data.occupation ?? '–' },
                    {
                      label: 'Language',
                      value:
                        LANGUAGES.find((l) => l.value === data.preferred_language)?.label ?? '–',
                    },
                    {
                      label: 'Last sign-in',
                      value: data.profile_id ? formatDateTime(data.last_login_at) : 'No sign-in',
                    },
                  ]}
                />
              </CardBody>
            </Card>
            <Card>
              <CardHeader
                title="Linked students"
                description="Link or unlink guardians from the student's page."
              />
              {data.children.length === 0 ? (
                <EmptyState title="No students linked" />
              ) : (
                <Table caption="Linked students">
                  <thead>
                    <tr>
                      <Th>Student</Th>
                      <Th>Relationship</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.children.map((c) => (
                      <Tr key={c.id}>
                        <Td>
                          <Link
                            to={`/students/${c.id}`}
                            className="font-medium text-ink hover:underline"
                          >
                            {c.full_name}
                          </Link>
                          <p className="text-xs text-ink-muted">
                            {c.enrollment_no} · {c.course_name}
                            {c.division_name ? ` · ${c.division_name}` : ''}
                          </p>
                        </Td>
                        <Td>
                          {titleCase(c.relationship)}
                          {c.is_primary ? (
                            <Badge tone="info" className="ml-2">
                              Primary
                            </Badge>
                          ) : null}
                        </Td>
                        <Td>
                          <Badge tone={statusTone(c.status)}>{titleCase(c.status)}</Badge>
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
            {can('notifications.manage') ? (
              <>
                <ParentConsentCard parentId={data.id} />
                <MessageHistoryCard parentId={data.id} />
              </>
            ) : null}
          </div>
        )}
      </QueryBlock>

      {dialog === 'edit' && p ? (
        <ParentFormModal
          parent={p}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null);
            toast.success('Parent updated');
            await refresh();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'delete'}
        title="Delete this parent?"
        confirmLabel={`Delete ${p?.full_name ?? 'parent'}`}
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setDialog(null)}
      >
        {p && p.children.length > 0
          ? `${p.full_name} is still linked to ${p.children.length} student(s); unlink them first or the delete will be refused.`
          : 'The parent record is removed. This cannot be undone from the dashboard.'}
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'portal'}
        title="Give portal access?"
        confirmLabel="Create sign-in and send invitation"
        tone="primary"
        busy={portal.isPending}
        onConfirm={() => portal.mutate()}
        onCancel={() => setDialog(null)}
      >
        A parent sign-in is created for {p?.email}. They will only see their linked children.
      </ConfirmDialog>
    </>
  );
}
