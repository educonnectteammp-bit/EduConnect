import type { Role, UserSummary } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  errorMessage,
  formatDateTime,
  roleLabel,
  statusTone,
  titleCase,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  TableSkeleton,
  EmptyState,
  Pagination,
  SelectField,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  ErrorState,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserCog } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { AdminHeader, ListToolbar, PersonCell } from '../components/ListParts';

const PAGE_SIZE = 25;
const ADMIN_ROLES: Role[] = ['SUPER_ADMIN', 'COLLEGE_ADMIN'];
const ALL_ROLES: Role[] = ['SUPER_ADMIN', 'COLLEGE_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'];

type Pending = { user: UserSummary; action: 'deactivate' | 'activate' } | null;

export function UsersPage() {
  const { api, user: me, can, hasRole } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const role = (params.get('role') ?? '') as Role | '';
  const status = params.get('status') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [pending, setPending] = useState<Pending>(null);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const isSuper = hasRole('SUPER_ADMIN');
  const canManage = can('users.manage');

  const users = useQuery({
    queryKey: ['users', 'list', { q, role, status, page }],
    queryFn: ({ signal }) =>
      api.users.list(
        {
          q: q || undefined,
          role: role || undefined,
          status: status || undefined,
          page,
          page_size: PAGE_SIZE,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  const change = useMutation({
    mutationFn: ({ user, action }: NonNullable<Pending>) =>
      action === 'deactivate'
        ? api.users.deactivate(user.id, reason.trim() || undefined)
        : api.users.activate(user.id),
    onSuccess: (updated, { action }) => {
      setResult({
        tone: 'success',
        text:
          action === 'deactivate'
            ? `${updated.full_name} was deactivated and signed out everywhere.`
            : `${updated.full_name} can sign in again.`,
      });
    },
    onError: (error) => setResult({ tone: 'danger', text: errorMessage(error) }),
    onSettled: () => {
      setPending(null);
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
  });

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    setParams(next);
  }

  /** Why the current user cannot change this account (null when they can). */
  function lockedReason(target: UserSummary): string | null {
    if (target.id === me?.id) return 'This is you';
    if (ADMIN_ROLES.includes(target.role) && !can('users.manage_admins')) {
      return 'Super administrators manage admin accounts';
    }
    return null;
  }

  const filtered = q || role || status;

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'System' }, { label: 'Users' }]}
        title="Users"
        description={
          isSuper
            ? 'Every account that can sign in to EduConnect.'
            : 'Accounts of your institution that can sign in to EduConnect.'
        }
      />

      {result ? (
        <Alert tone={result.tone} className="mb-4">
          {result.text}
        </Alert>
      ) : null}

      <Card>
        <ListToolbar
          label="Search users"
          placeholder="Name or email"
          value={q}
          onSearch={(value) => setFilter('q', value.trim())}
        >
          <SelectField
            label="Role"
            value={role}
            onChange={(event) => setFilter('role', event.target.value)}
            options={[
              { value: '', label: 'All roles' },
              ...ALL_ROLES.filter((r) => isSuper || r !== 'SUPER_ADMIN').map((r) => ({
                value: r,
                label: roleLabel(r),
              })),
            ]}
          />
          <SelectField
            label="Status"
            value={status}
            onChange={(event) => setFilter('status', event.target.value)}
            options={[
              { value: '', label: 'Any status' },
              { value: 'active', label: 'Active' },
              { value: 'invited', label: 'Invited' },
              { value: 'disabled', label: 'Deactivated' },
            ]}
          />
        </ListToolbar>

        {users.isPending ? (
          <TableSkeleton rows={6} columns={4} label="Loading users" />
        ) : users.isError ? (
          <div className="p-4">
            <ErrorState
              title="Users could not be loaded"
              message={errorMessage(users.error)}
              onRetry={() => void users.refetch()}
            />
          </div>
        ) : users.data.total === 0 ? (
          <EmptyState
            icon={<UserCog className="size-5" aria-hidden />}
            title={filtered ? 'No users match these filters' : 'No users yet'}
            action={
              filtered ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setParams(new URLSearchParams());
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table caption="Users">
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>{isSuper ? 'Role and college' : 'Role'}</Th>
                  <Th>Status</Th>
                  <Th>Last sign-in</Th>
                  {canManage ? (
                    <Th>
                      <span className="sr-only">Actions</span>
                    </Th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {users.data.items.map((account) => {
                  const locked = lockedReason(account);
                  return (
                    <Tr key={account.id}>
                      <Td>
                        <PersonCell name={account.full_name} detail={account.email} />
                      </Td>
                      <Td>
                        {roleLabel(account.role)}
                        {isSuper ? (
                          <p className="text-xs text-ink-muted">
                            {account.institution_name ?? 'All colleges'}
                          </p>
                        ) : null}
                      </Td>
                      <Td>
                        <Badge tone={statusTone(account.status)} dot>
                          {account.status === 'disabled'
                            ? 'Deactivated'
                            : titleCase(account.status)}
                        </Badge>
                        {account.status === 'disabled' && account.disabled_reason ? (
                          <p className="mt-1 text-xs text-ink-muted">{account.disabled_reason}</p>
                        ) : null}
                      </Td>
                      <Td className="whitespace-nowrap">{formatDateTime(account.last_login_at)}</Td>
                      {canManage ? (
                        <Td className="text-right">
                          {locked ? (
                            <span className="text-xs text-ink-faint">{locked}</span>
                          ) : account.status === 'disabled' ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => setPending({ user: account, action: 'activate' })}
                            >
                              Activate
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-danger hover:text-danger"
                              onClick={() => setPending({ user: account, action: 'deactivate' })}
                            >
                              Deactivate
                            </Button>
                          )}
                        </Td>
                      ) : null}
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination
              page={users.data.page}
              pageSize={PAGE_SIZE}
              total={users.data.total}
              onPageChange={(next) => setFilter('page', String(next))}
            />
          </>
        )}
      </Card>

      <ConfirmDialog
        open={pending !== null}
        tone={pending?.action === 'activate' ? 'primary' : 'danger'}
        title={
          pending?.action === 'activate'
            ? `Activate ${pending.user.full_name}?`
            : `Deactivate ${pending?.user.full_name ?? ''}?`
        }
        confirmLabel={
          pending?.action === 'activate'
            ? `Activate ${pending.user.full_name}`
            : `Deactivate ${pending?.user.full_name ?? ''}`
        }
        busy={change.isPending}
        onCancel={() => {
          setPending(null);
          setReason('');
        }}
        onConfirm={() => pending && change.mutate(pending)}
      >
        {pending?.action === 'activate' ? (
          <p>They will be able to sign in again with their existing password.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <p>
              They are signed out on every device and cannot sign in until an administrator
              activates the account again. Their records are kept.
            </p>
            <TextField
              label="Reason (optional)"
              hint="Shown to other administrators."
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
