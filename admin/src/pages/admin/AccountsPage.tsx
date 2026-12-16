import type {
  AccountFilters,
  AccountRow,
  ApprovalStatus,
  IdentityStatus,
  VerificationSummary,
} from '@educonnect/api-client';
import { ApiClientError } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Modal,
  Spinner,
  StatCard,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
  type Tone,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MailCheck, MailWarning, UserCheck, Users, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AdminHeader, ListToolbar, PagedBody } from '../../components/ListParts';
import { useInstitutionScope } from '../../lib/institutionScope';
import { problemText } from '../../lib/admin';

const PAGE_SIZE = 25;

const ROLE_LABEL: Record<AccountRow['role'], string> = {
  STUDENT: 'Student',
  PARENT: 'Parent',
  TEACHER: 'Teacher',
  COLLEGE_ADMIN: 'College admin',
};

const IDENTITY: Record<IdentityStatus, [string, Tone]> = {
  verified: ['Matched to a record', 'success'],
  pending: ['Not checked yet', 'warning'],
  rejected: ['Rejected', 'danger'],
  not_needed: ['Not needed', 'neutral'],
};

const APPROVAL: Record<ApprovalStatus, [string, Tone]> = {
  pending: ['Pending approval', 'warning'],
  approved: ['Approved', 'success'],
  rejected: ['Rejected', 'danger'],
  needs_info: ['Asked for information', 'warning'],
  not_needed: ['Added by the college', 'neutral'],
};

/** The quick filters from the spec; each sets one or two query fields. */
const VIEWS = [
  ['all', 'All', {}],
  ['students', 'Students', { role: 'student' }],
  ['teachers', 'Teachers', { role: 'teacher' }],
  ['parents', 'Parents', { role: 'parent' }],
  ['verified', 'Verified', { email: 'verified' }],
  ['unverified', 'Unverified', { email: 'unverified' }],
  ['pending', 'Pending Approval', { approval: 'pending' }],
  ['active', 'Active', { status: 'active' }],
] as const satisfies readonly (readonly [string, string, AccountFilters])[];

type View = (typeof VIEWS)[number][0];

/**
 * Account Management (design v3): email verification, identity and approval are three
 * separate facts, each shown on its own. Every number and row comes from the API.
 */
export function AccountsPage() {
  const { api, can, hasRole } = useAuth();
  const scope = useInstitutionScope();
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.find(([v]) => v === params.get('view'))?.[0] ?? 'all') as View;
  const q = params.get('q') ?? '';
  const since = params.get('since') ?? '';
  const until = params.get('until') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const institution = hasRole('SUPER_ADMIN') ? (scope ?? undefined) : undefined;
  const dates = { since: since || undefined, until: until || undefined };
  const [history, setHistory] = useState<AccountRow | null>(null);

  const filters: AccountFilters = {
    ...VIEWS.find(([v]) => v === view)![2],
    ...dates,
    q: q || undefined,
    institution_id: institution,
    page,
    page_size: PAGE_SIZE,
  };
  const accounts = useQuery({
    queryKey: ['admin', 'accounts', 'list', filters],
    queryFn: ({ signal }) => api.accounts.list(filters, signal),
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({
    queryKey: ['admin', 'accounts', 'summary', { ...dates, institution }],
    queryFn: ({ signal }) =>
      api.accounts.summary({ ...dates, institution_id: institution }, signal),
  });

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value && !(key === 'view' && value === 'all')) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  }

  const filtered = view !== 'all' || !!q || !!since || !!until;

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'People' }, { label: 'Accounts' }]}
        title="Account Management"
        description="Every account with its email verification, identity check and approval, kept apart. People with an unverified email can still log in."
      />
      <SummaryCards summary={summary.data} loading={summary.isPending} error={summary.error} />
      <Card>
        <div
          role="tablist"
          aria-label="Show"
          className="flex flex-wrap gap-2 border-b border-line p-4"
        >
          {VIEWS.map(([value, label]) => (
            <Button
              key={value}
              role="tab"
              size="sm"
              aria-selected={view === value}
              variant={view === value ? 'primary' : 'secondary'}
              onClick={() => setParam('view', value)}
            >
              {label}
            </Button>
          ))}
        </div>
        <ListToolbar
          label="Search accounts"
          placeholder="Name, email, student ID or employee ID"
          value={q}
          onSearch={(value) => setParam('q', value.trim())}
        >
          <TextField
            label="Registered from"
            type="date"
            className="w-40"
            value={since}
            onChange={(event) => setParam('since', event.target.value)}
          />
          <TextField
            label="Registered to"
            type="date"
            className="w-40"
            value={until}
            onChange={(event) => setParam('until', event.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={accounts}
          label="accounts"
          columns={10}
          isFiltered={filtered}
          onClear={() => setParams(new URLSearchParams())}
          empty={
            <EmptyState icon={<Users className="size-5" aria-hidden />} title="No accounts yet" />
          }
          onPageChange={(next) => setParam('page', String(next))}
        >
          {(rows) => (
            <Table caption="Accounts" className="[&_table]:min-w-[72rem]">
              <thead>
                <Tr>
                  <Th>Name</Th>
                  <Th>Role</Th>
                  <Th>Institution</Th>
                  <Th>Email</Th>
                  <Th>Email status</Th>
                  <Th>Identity</Th>
                  <Th>Approval</Th>
                  <Th>Registered</Th>
                  <Th>Last login</Th>
                  <Th>Actions</Th>
                </Tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <AccountTableRow
                    key={row.id}
                    row={row}
                    canRemind={can('users.manage')}
                    onHistory={() => setHistory(row)}
                  />
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
      {history ? <HistoryModal account={history} onClose={() => setHistory(null)} /> : null}
    </>
  );
}

function SummaryCards({
  summary,
  loading,
  error,
}: {
  summary: VerificationSummary | undefined;
  loading: boolean;
  error: Error | null;
}) {
  if (loading) {
    return (
      <div className="mb-6 flex justify-center py-6">
        <Spinner label="Loading the counts" />
      </div>
    );
  }
  if (!summary) {
    return (
      <Alert tone="danger" className="mb-6">
        {error ? problemText(error) : 'The counts could not be loaded.'}
      </Alert>
    );
  }
  const pct = summary.total ? Math.round((summary.verified / summary.total) * 100) : 0;
  return (
    <div className="mb-6 flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Total accounts" value={summary.total} icon={UsersRound} />
        <StatCard
          label="Verified emails"
          value={summary.verified}
          icon={MailCheck}
          tone="success"
          to="/accounts?view=verified"
        />
        <StatCard
          label="Unverified emails"
          value={summary.unverified}
          icon={MailWarning}
          tone="warning"
          to="/accounts?view=unverified"
        />
        <StatCard
          label="Pending approval"
          value={summary.pending_approval}
          icon={UserCheck}
          tone="info"
          to="/accounts?view=pending"
        />
        <StatCard
          label="Active accounts"
          value={summary.active}
          icon={Users}
          to="/accounts?view=active"
        />
      </div>
      <Card>
        <CardHeader
          title="Verified and unverified emails"
          description={`${pct}% of accounts have a verified email.`}
        />
        <CardBody className="flex flex-col gap-4">
          <VerifiedBar label="All accounts" verified={summary.verified} total={summary.total} />
          {(['student', 'teacher', 'parent'] as const).map((role) => (
            <VerifiedBar
              key={role}
              label={`${ROLE_LABEL[role.toUpperCase() as AccountRow['role']]}s`}
              verified={summary.by_role[role].verified}
              total={summary.by_role[role].total}
              extra={`${summary.by_role[role].pending_approval} pending approval · ${summary.by_role[role].active} active`}
            />
          ))}
        </CardBody>
      </Card>
    </div>
  );
}

/** One stacked bar: verified (green) and unverified (amber), with the numbers in text. */
function VerifiedBar({
  label,
  verified,
  total,
  extra,
}: {
  label: string;
  verified: number;
  total: number;
  extra?: string;
}) {
  const unverified = total - verified;
  const share = total ? (verified / total) * 100 : 0;
  return (
    <div>
      <div className="mb-1 flex flex-wrap justify-between gap-2 text-sm">
        <span className="font-medium text-ink">{label}</span>
        <span className="text-ink-muted">
          {verified} verified · {unverified} unverified
          {extra ? ` · ${extra}` : ''}
        </span>
      </div>
      <div
        className="flex h-2.5 overflow-hidden rounded-full bg-warning-soft"
        role="img"
        aria-label={`${label}: ${verified} of ${total} verified`}
      >
        <div className="h-full bg-success" style={{ width: `${share}%` }} />
        {unverified ? <div className="h-full flex-1 bg-warning/60" /> : null}
      </div>
    </div>
  );
}

function AccountTableRow({
  row,
  canRemind,
  onHistory,
}: {
  row: AccountRow;
  canRemind: boolean;
  onHistory(): void;
}) {
  const [identity, identityTone] = IDENTITY[row.identity_status];
  const [approval, approvalTone] = APPROVAL[row.approval_status];
  return (
    <Tr>
      <Td>
        <div className="font-medium text-ink">{row.full_name}</div>
        {row.student_id_no || row.employee_no ? (
          <div className="text-xs text-ink-muted">
            {row.student_id_no
              ? `Student ID ${row.student_id_no}`
              : `Employee ID ${row.employee_no}`}
          </div>
        ) : null}
      </Td>
      <Td>{ROLE_LABEL[row.role]}</Td>
      <Td>{row.institution_name ?? '—'}</Td>
      <Td className="break-all">
        {row.email}
        {row.pending_email ? (
          <div className="text-xs text-ink-muted">Changing to {row.pending_email}</div>
        ) : null}
      </Td>
      <Td>
        {row.email_verified ? (
          <Badge tone="success" dot>
            Verified
          </Badge>
        ) : (
          <Badge tone="warning" dot>
            Not verified
          </Badge>
        )}
        {row.reminders_sent ? (
          <div className="mt-1 text-xs text-ink-muted">
            {row.reminders_sent} reminder{row.reminders_sent === 1 ? '' : 's'}
          </div>
        ) : null}
      </Td>
      <Td>
        <Badge tone={identityTone}>{identity}</Badge>
      </Td>
      <Td>
        {row.approval_status === 'pending' ? (
          <Link to="/signups" className="hover:underline">
            <Badge tone={approvalTone}>{approval}</Badge>
          </Link>
        ) : (
          <Badge tone={approvalTone}>{approval}</Badge>
        )}
      </Td>
      <Td>{formatDate(row.created_at)}</Td>
      <Td>{row.last_login_at ? formatDateTime(row.last_login_at) : 'Never'}</Td>
      <Td>
        <div className="flex flex-wrap gap-2">
          {canRemind && !row.email_verified ? <ReminderButton row={row} /> : null}
          <Button size="sm" variant="ghost" onClick={onHistory}>
            History
          </Button>
        </div>
      </Td>
    </Tr>
  );
}

function ReminderButton({ row }: { row: AccountRow }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const send = useMutation({
    mutationFn: () => api.accounts.sendReminder(row.id),
    onSuccess: (result) => {
      if (result.provider_accepted) toast.success(result.message);
      else toast.error(result.message);
    },
    onError: (error) => toast.error(problemText(error)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] }),
  });
  const failed = row.last_reminder_ok === false;
  const blocked =
    send.error instanceof ApiClientError && send.error.code === 'reminder_limit'
      ? send.error.message
      : undefined;
  return (
    <Button
      size="sm"
      variant={failed ? 'primary' : 'secondary'}
      loading={send.isPending}
      title={blocked}
      onClick={() => send.mutate()}
    >
      {failed ? 'Retry reminder' : 'Send Verification Reminder'}
    </Button>
  );
}

const KIND_LABEL = {
  manual: 'Sent by an admin',
  auto_first: 'Automatic (first)',
  auto_second: 'Automatic (second)',
  auto_final: 'Automatic (final)',
} as const;

function HistoryModal({ account, onClose }: { account: AccountRow; onClose(): void }) {
  const { api } = useAuth();
  const history = useQuery({
    queryKey: ['admin', 'accounts', 'history', account.id],
    queryFn: ({ signal }) => api.accounts.reminderHistory(account.id, signal),
  });
  return (
    <Modal
      open
      title={`Verification reminders: ${account.full_name}`}
      description={account.email}
      size="lg"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {history.isPending ? (
        <Spinner />
      ) : history.isError ? (
        <Alert tone="danger">{problemText(history.error)}</Alert>
      ) : history.data.reminders.length === 0 ? (
        <p className="text-sm text-ink-muted">No reminders were sent to this account.</p>
      ) : (
        <Table caption="Reminder history" fit>
          <thead>
            <Tr>
              <Th>Sent</Th>
              <Th>Type</Th>
              <Th>By</Th>
              <Th>To</Th>
              <Th>Result</Th>
            </Tr>
          </thead>
          <tbody>
            {history.data.reminders.map((r) => (
              <Tr key={r.id}>
                <Td>{formatDateTime(r.sent_at)}</Td>
                <Td>{KIND_LABEL[r.reminder_type]}</Td>
                <Td>{r.sent_by_name}</Td>
                <Td className="break-all">{r.email}</Td>
                <Td>
                  {r.provider_accepted ? (
                    <Badge tone="success">Accepted by the email service</Badge>
                  ) : (
                    <Badge tone="danger">Failed: {r.failure_reason}</Badge>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Modal>
  );
}
