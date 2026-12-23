import type {
  DeliveryCounts,
  DeliveryDetail,
  DeliveryRow,
  DeliveryStatusFilter,
  NotificationStats,
  RetryResult,
} from '@educonnect/api-client';
import { ApiClientError } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { DownloadButton, formatDate, formatDateTime, titleCase } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DescriptionList,
  EmptyState,
  SelectField,
  StatCard,
  StatGrid,
  StatusPage,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  buttonStyles,
  useToast,
  TickBox,
  EmailText,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellRing,
  CircleAlert,
  CircleCheck,
  Clock,
  MailCheck,
  RotateCcw,
  Send,
  Settings,
  UserX,
  Zap,
  CalendarDays,
  CircleSlash,
  Server,
  Mail,
  ScrollText,
  LayoutTemplate,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { AdminHeader, ListToolbar, PagedBody, QueryBlock } from '../../components/ListParts';
import { formatNumber, problemText, useListState } from '../../lib/admin';
import {
  CHANNEL_LABEL,
  DELIVERY_STATUS_LABEL,
  DELIVERY_STATUS_TONE,
  PROVIDER_LABEL,
  RECIPIENT_LABEL,
  STATUS_FILTERS,
  durationLabel,
  isoDaysAgo,
  notificationKeys,
  providerProblems,
} from '../../lib/notifications';

/** A delivery waiting longer than this means the worker is probably not running. */
const STALE_QUEUE_SECONDS = 15 * 60;

function retryMessage(result: RetryResult): [string, string | undefined] {
  const queued = result.queued.length;
  const refused = result.refused.length;
  if (queued === 0) return ['Nothing was retried', result.refused[0]?.reason];
  return [
    queued === 1 ? 'Queued for another try' : `${queued} messages queued for another try`,
    refused > 0 ? `${refused} could not be retried: ${result.refused[0]?.reason ?? ''}` : undefined,
  ];
}

export function NotificationsNav() {
  return (
    <div className="flex flex-wrap gap-2">
      <Link to="/notifications/log" className={buttonStyles({ variant: 'secondary' })}>
        <ScrollText className="size-4" aria-hidden />
        Delivery log
      </Link>
      <Link to="/notifications/templates" className={buttonStyles({ variant: 'secondary' })}>
        <LayoutTemplate className="size-4" aria-hidden />
        Templates
      </Link>
      <Link to="/notifications/settings" className={buttonStyles({ variant: 'secondary' })}>
        <Settings className="size-4" aria-hidden />
        Triggers and channels
      </Link>
    </div>
  );
}

// ------------------------------------------------------------------ dashboard

export function NotificationDashboardPage() {
  const { api } = useAuth();
  const [range, setRange] = useState({ from: isoDaysAgo(29), to: isoDaysAgo(0) });
  const stats = useQuery({
    queryKey: notificationKeys.stats(range),
    queryFn: ({ signal }) => api.notificationAdmin.stats(range, signal),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Notifications' }]}
        title="Notifications"
        description="Email and WhatsApp messages to parents and students. A message counts as delivered only when the provider reports delivery, not when it accepts the request."
        actions={<NotificationsNav />}
      />
      <Card className="mb-6">
        <CardBody className="flex flex-wrap items-end gap-3 max-sm:[&>*]:w-full">
          <TextField
            label="From"
            type="date"
            value={range.from}
            max={range.to}
            onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))}
          />
          <TextField
            label="To"
            type="date"
            value={range.to}
            min={range.from}
            onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))}
          />
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            <DownloadButton
              label="Export CSV"
              size="md"
              fileName={`notifications-${range.from}-${range.to}.csv`}
              fetchFile={() => api.notificationAdmin.report(range, 'csv')}
            />
            <DownloadButton
              label="Export PDF"
              size="md"
              fileName={`notifications-${range.from}-${range.to}.pdf`}
              fetchFile={() => api.notificationAdmin.report(range, 'pdf')}
            />
          </div>
        </CardBody>
      </Card>
      <QueryBlock query={stats} label="notification figures">
        {(data) => <Dashboard data={data} />}
      </QueryBlock>
    </>
  );
}

const COLUMNS: { key: keyof DeliveryCounts; label: string }[] = [
  { key: 'total', label: 'Messages' },
  { key: 'sent', label: 'Sent' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'read', label: 'Read' },
  { key: 'failed', label: 'Failed' },
  { key: 'pending', label: 'Waiting' },
  { key: 'skipped', label: 'Not sent' },
  { key: 'cancelled', label: 'Cancelled' },
];

function CountsTable({
  caption,
  first,
  rows,
}: {
  caption: string;
  first: string;
  rows: { key: string; label: ReactNode; counts: DeliveryCounts; to?: string }[];
}) {
  return (
    <Table caption={caption}>
      <thead>
        <tr>
          <Th>{first}</Th>
          {COLUMNS.map((c) => (
            <Th key={c.key} className="text-right">
              {c.label}
            </Th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Tr key={row.key}>
            <Td>
              {row.to ? (
                <Link to={row.to} className="font-medium text-ink hover:underline">
                  {row.label}
                </Link>
              ) : (
                row.label
              )}
            </Td>
            {COLUMNS.map((c) => (
              <Td key={c.key} className="text-right tabular-nums">
                {formatNumber(row.counts[c.key])}
              </Td>
            ))}
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

function Dashboard({ data }: { data: NotificationStats }) {
  const d = data.deliveries;
  const problems = providerProblems(data.providers);
  const stale = data.queue.oldest_due_seconds > STALE_QUEUE_SECONDS;
  const activeDays = data.daily.filter(
    (day) => day.email.total + day.whatsapp.total + day.push.total > 0,
  );
  const logLink = (status: string) =>
    `/notifications/log?status=${status}&from=${data.range.from}&to=${data.range.to}`;
  return (
    <div className="grid gap-6">
      {stale ? (
        <Alert tone="danger" title="Messages are waiting to be sent">
          The oldest message has been due for {durationLabel(data.queue.oldest_due_seconds)}. Check
          that the notification worker is running (python -m tasks.notification_worker).
        </Alert>
      ) : null}
      {problems.map((p) => (
        <Alert key={p} tone="warning">
          {p}
        </Alert>
      ))}
      {data.contact_issues > 0 ? (
        <Alert
          tone="warning"
          title={`${data.contact_issues} parent contact(s) need checking`}
          action={
            <Link to="/notifications/contacts" className={buttonStyles({ variant: 'secondary' })}>
              Review contacts
            </Link>
          }
        >
          An email bounced or a number is not on WhatsApp. Messages to these addresses are paused
          until the contact is corrected.
        </Alert>
      ) : null}

      <StatGrid columns={5}>
        <StatCard
          label="Total messages"
          value={formatNumber(d.total)}
          hint={`${formatNumber(data.notifications.total)} notifications`}
          icon={BellRing}
          tone="brand"
          to={`/notifications/log?from=${data.range.from}&to=${data.range.to}`}
        />
        <StatCard
          label="Sent"
          value={formatNumber(d.sent)}
          hint="Accepted by the provider"
          icon={Send}
          tone="info"
          to={logLink('sent')}
        />
        <StatCard
          label="Delivered"
          value={formatNumber(d.delivered)}
          hint={`${formatNumber(d.read)} read`}
          icon={MailCheck}
          tone="success"
          to={logLink('delivered')}
        />
        <StatCard
          label="Failed"
          value={formatNumber(d.failed)}
          hint={`${formatNumber(d.dead)} gave up after retries`}
          icon={CircleAlert}
          tone={d.failed ? 'danger' : 'neutral'}
          to={logLink('failed')}
        />
        <StatCard
          label="Pending"
          value={formatNumber(d.pending)}
          hint={`${formatNumber(data.notifications.awaiting_planning)} not yet planned`}
          icon={Clock}
          tone={d.pending ? 'warning' : 'neutral'}
          to={logLink('pending')}
        />
      </StatGrid>

      <Card>
        <CardHeader
          icon={Send}
          tone="info"
          title="By channel"
          description="In-app notices are always shown in the portal and are not counted here. Mobile push repeats them on phones signed in to the EduConnect app."
        />
        <CountsTable
          caption="Messages by channel"
          first="Channel"
          rows={(['email', 'whatsapp', 'push'] as const).map((c) => ({
            key: c,
            label: CHANNEL_LABEL[c],
            counts: data.by_channel[c],
            to: `/notifications/log?channel=${c}&from=${data.range.from}&to=${data.range.to}`,
          }))}
        />
      </Card>

      <Card>
        <CardHeader icon={Zap} tone="accent" title="By trigger" />
        {data.by_trigger.length === 0 ? (
          <EmptyState title="No messages in this period" />
        ) : (
          <CountsTable
            caption="Messages by trigger"
            first="Trigger"
            rows={data.by_trigger.map((t) => ({
              key: t.trigger,
              label: t.label,
              counts: t,
              to: `/notifications/log?trigger=${t.trigger}&from=${data.range.from}&to=${data.range.to}`,
            }))}
          />
        )}
      </Card>

      <Card>
        <CardHeader
          icon={CalendarDays}
          title="Day by day"
          description="Days without messages are left out. Export the report for every day."
        />
        {activeDays.length === 0 ? (
          <EmptyState title="No messages in this period" />
        ) : (
          <Table caption="Messages per day">
            <thead>
              <tr>
                <Th>Date</Th>
                <Th className="text-right">Email sent</Th>
                <Th className="text-right">Email delivered</Th>
                <Th className="text-right">Email failed</Th>
                <Th className="text-right">WhatsApp sent</Th>
                <Th className="text-right">WhatsApp delivered</Th>
                <Th className="text-right">WhatsApp failed</Th>
                <Th className="text-right">Push sent</Th>
                <Th className="text-right">Push failed</Th>
              </tr>
            </thead>
            <tbody>
              {[...activeDays].reverse().map((day) => (
                <Tr key={day.date}>
                  <Td>
                    <Link
                      to={`/notifications/log?from=${day.date}&to=${day.date}`}
                      className="font-medium text-ink hover:underline"
                    >
                      {formatDate(day.date)}
                    </Link>
                  </Td>
                  <Td className="text-right tabular-nums">{day.email.sent}</Td>
                  <Td className="text-right tabular-nums">{day.email.delivered}</Td>
                  <Td className="text-right tabular-nums">{day.email.failed}</Td>
                  <Td className="text-right tabular-nums">{day.whatsapp.sent}</Td>
                  <Td className="text-right tabular-nums">{day.whatsapp.delivered}</Td>
                  <Td className="text-right tabular-nums">{day.whatsapp.failed}</Td>
                  <Td className="text-right tabular-nums">{day.push.sent}</Td>
                  <Td className="text-right tabular-nums">{day.push.failed}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            icon={CircleSlash}
            tone="warning"
            title="Why messages were not sent"
            description="Consent, preferences, quiet hours and missing contacts."
          />
          {data.skip_reasons.length === 0 ? (
            <EmptyState title="Every planned message was sent" />
          ) : (
            <Table caption="Reasons messages were not sent">
              <thead>
                <tr>
                  <Th>Reason</Th>
                  <Th>Channel</Th>
                  <Th className="text-right">Messages</Th>
                </tr>
              </thead>
              <tbody>
                {data.skip_reasons.map((r) => (
                  <Tr key={`${r.channel}-${r.reason ?? ''}`}>
                    <Td>{r.label || 'Other'}</Td>
                    <Td>{CHANNEL_LABEL[r.channel]}</Td>
                    <Td className="text-right tabular-nums">{r.count}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <ProvidersCard providers={data.providers} />
      </div>
    </div>
  );
}

export function ProvidersCard({ providers }: { providers: NotificationStats['providers'] }) {
  const yes = (on: boolean) => (on ? 'Set' : 'Not set');
  return (
    <Card>
      <CardHeader
        icon={Server}
        title="Providers"
        description="Configured on the server. Keys are never shown in the browser."
      />
      <CardBody className="grid gap-4 py-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Email</h3>
          <DescriptionList
            items={[
              {
                label: 'Provider',
                value: PROVIDER_LABEL[providers.email.provider] ?? providers.email.provider,
              },
              {
                label: 'Sender',
                value: providers.email.sender_email
                  ? `${providers.email.sender_name ?? ''} <${providers.email.sender_email}>`
                  : '–',
              },
              { label: 'Reply-to', value: providers.email.reply_to ?? '–' },
              { label: 'API key', value: yes(providers.email.api_key_set) },
              { label: 'Delivery webhook', value: yes(providers.email.webhook_secret_set) },
            ]}
          />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-ink">WhatsApp</h3>
          <DescriptionList
            items={[
              {
                label: 'Provider',
                value: PROVIDER_LABEL[providers.whatsapp.provider] ?? providers.whatsapp.provider,
              },
              { label: 'Phone number ID', value: providers.whatsapp.phone_number_id ?? '–' },
              {
                label: 'Business account ID',
                value: providers.whatsapp.business_account_id ?? '–',
              },
              { label: 'Graph API version', value: providers.whatsapp.api_version ?? '–' },
              { label: 'Access token', value: yes(providers.whatsapp.access_token_set) },
              { label: 'Webhook signature secret', value: yes(providers.whatsapp.app_secret_set) },
              { label: 'Webhook verify token', value: yes(providers.whatsapp.verify_token_set) },
            ]}
          />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-ink">Mobile push</h3>
          <DescriptionList
            items={[
              {
                label: 'Provider',
                value: PROVIDER_LABEL[providers.push.provider] ?? providers.push.provider,
              },
              { label: 'Expo access token', value: yes(providers.push.access_token_set) },
            ]}
          />
          <p className="mt-2 text-xs text-ink-muted">
            Android phones also need the Firebase key uploaded to the Expo project. Until the mobile
            app is built with an Expo project ID, it shows push as not set up.
          </p>
        </div>
      </CardBody>
    </Card>
  );
}

// ------------------------------------------------------------------ delivery log

const FILTERS = ['status', 'channel', 'trigger', 'student_id', 'parent_id', 'from', 'to'] as const;

export function StatusBadge({ row }: { row: Pick<DeliveryRow, 'status'> }) {
  return <Badge tone={DELIVERY_STATUS_TONE[row.status]}>{DELIVERY_STATUS_LABEL[row.status]}</Badge>;
}

function statusNote(row: DeliveryRow): string | null {
  if (row.status === 'skipped' || row.status === 'cancelled') return row.reason_label;
  if (row.status === 'failed' || row.status === 'dead' || row.status === 'retry_scheduled')
    return row.failure_reason;
  return null;
}

export function DeliveryLogPage() {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListState('', FILTERS);
  const [selected, setSelected] = useState<string[]>([]);
  const { sort: _sort, ...rest } = list.query;
  const query = rest as typeof rest & Record<string, string | number | undefined>;
  const rows = useQuery({
    queryKey: notificationKeys.deliveries(query),
    queryFn: ({ signal }) =>
      api.notificationAdmin.deliveries(
        { ...query, status: query.status as DeliveryStatusFilter | undefined },
        signal,
      ),
    placeholderData: keepPreviousData,
  });
  const settings = useQuery({
    queryKey: notificationKeys.settings,
    queryFn: ({ signal }) => api.notificationAdmin.settings(signal),
  });
  const retry = useMutation({
    mutationFn: (ids: string[]) => api.notificationAdmin.retryMany(ids),
    onSuccess: (result) => {
      setSelected([]);
      const [title, detail] = retryMessage(result);
      if (result.queued.length) toast.success(title, detail);
      else toast.error(title, detail);
      void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    },
    onError: (e) => toast.error('Nothing was retried', problemText(e)),
  });
  const { filters } = list;
  const retryable = rows.data?.items.filter((r) => r.can_retry) ?? [];

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Notifications', to: '/notifications' }, { label: 'Delivery log' }]}
        title="Delivery log"
        description="Every email and WhatsApp message, with the provider's answer and delivery report."
        actions={
          selected.length > 0 ? (
            <Button
              loading={retry.isPending}
              leadingIcon={<RotateCcw className="size-4" aria-hidden />}
              onClick={() => retry.mutate(selected)}
            >
              Retry {selected.length} selected
            </Button>
          ) : undefined
        }
      />
      {filters.student_id || filters.parent_id ? (
        <Alert
          className="mb-4"
          tone="info"
          action={
            <Button
              variant="secondary"
              onClick={() => list.setFilters({ student_id: '', parent_id: '' })}
            >
              Show everyone
            </Button>
          }
        >
          Showing the messages about one {filters.student_id ? 'student' : 'parent'}.
        </Alert>
      ) : null}
      <Card>
        <ListToolbar
          label="Search"
          placeholder="Name, email, number, enrolment no. or title"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Status"
            placeholder="Any status"
            options={STATUS_FILTERS}
            value={filters.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
          <SelectField
            label="Channel"
            placeholder="Any channel"
            options={[
              { value: 'email', label: 'Email' },
              { value: 'whatsapp', label: 'WhatsApp' },
              { value: 'push', label: 'Mobile push' },
            ]}
            value={filters.channel}
            onChange={(e) => list.setFilter('channel', e.target.value)}
          />
          <SelectField
            label="Trigger"
            placeholder="Any trigger"
            options={(settings.data?.triggers ?? []).map((t) => ({
              value: t.code,
              label: t.label,
            }))}
            value={filters.trigger}
            onChange={(e) => list.setFilter('trigger', e.target.value)}
          />
          <TextField
            label="From"
            type="date"
            value={filters.from}
            onChange={(e) => list.setFilter('from', e.target.value)}
          />
          <TextField
            label="To"
            type="date"
            value={filters.to}
            onChange={(e) => list.setFilter('to', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={rows}
          label="messages"
          columns={7}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<BellRing className="size-5" aria-hidden />}
              title="No messages yet"
              description="Messages appear here when attendance, fees, results, forms or announcements notify parents and students."
            />
          }
        >
          {(items) => (
            <Table caption="Messages">
              <thead>
                <tr>
                  <Th className="w-10">
                    <TickBox
                      aria-label="Select every failed message on this page"
                      disabled={retryable.length === 0}
                      checked={
                        retryable.length > 0 && retryable.every((r) => selected.includes(r.id))
                      }
                      onChange={(e) =>
                        setSelected(e.target.checked ? retryable.map((r) => r.id) : [])
                      }
                    />
                  </Th>
                  <Th>Created</Th>
                  <Th>Recipient</Th>
                  <Th>Message</Th>
                  <Th>Channel</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Tries</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <Tr key={row.id}>
                    <Td>
                      {row.can_retry ? (
                        <TickBox
                          aria-label={`Select the message to ${row.recipient_name ?? 'recipient'}`}
                          checked={selected.includes(row.id)}
                          onChange={(e) =>
                            setSelected((s) =>
                              e.target.checked ? [...s, row.id] : s.filter((id) => id !== row.id),
                            )
                          }
                        />
                      ) : null}
                    </Td>
                    <Td className="whitespace-nowrap">{formatDateTime(row.created_at)}</Td>
                    <Td className="@min-[36rem]/table:min-w-40">
                      <p className="font-medium text-ink">{row.recipient_name ?? '–'}</p>
                      <p className="text-xs text-ink-muted">
                        {RECIPIENT_LABEL[row.recipient_kind] ?? row.recipient_kind}
                        {row.destination ? <EmailText text={` · ${row.destination}`} /> : null}
                      </p>
                      {row.student_name ? (
                        <p className="text-xs text-ink-muted">
                          About{' '}
                          <Link to={`/students/${row.student_id}`} className="hover:underline">
                            {row.student_name}
                          </Link>
                        </p>
                      ) : null}
                    </Td>
                    <Td>
                      <Link
                        to={`/notifications/log/${row.id}`}
                        className="font-medium text-ink hover:underline"
                      >
                        {row.notification_title}
                      </Link>
                      <p className="text-xs text-ink-muted">{row.trigger_label ?? row.category}</p>
                    </Td>
                    <Td>{CHANNEL_LABEL[row.channel]}</Td>
                    <Td>
                      <StatusBadge row={row} />
                      {statusNote(row) ? (
                        <p className="mt-1 max-w-56 text-xs text-ink-muted">{statusNote(row)}</p>
                      ) : null}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {row.attempt_count}/{row.max_attempts}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ one delivery

export function DeliveryDetailPage() {
  const { deliveryId = '' } = useParams();
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const delivery = useQuery({
    queryKey: notificationKeys.delivery(deliveryId),
    queryFn: ({ signal }) => api.notificationAdmin.delivery(deliveryId, signal),
    retry: (count, error) => !(error instanceof ApiClientError && error.status < 500) && count < 1,
  });
  const retry = useMutation({
    mutationFn: () => api.notificationAdmin.retry(deliveryId),
    onSuccess: (result) => {
      const [title, detail] = retryMessage(result);
      if (result.queued.length) toast.success(title, detail);
      else toast.error(title, detail);
      void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    },
    onError: (e) => toast.error('The message was not retried', problemText(e)),
  });

  if (
    delivery.isError &&
    delivery.error instanceof ApiClientError &&
    delivery.error.status === 404
  ) {
    return (
      <StatusPage
        code="404"
        title="Message not found"
        description="This message does not exist or belongs to another college."
        action={
          <Link to="/notifications/log" className={buttonStyles()}>
            Delivery log
          </Link>
        }
      />
    );
  }
  const d = delivery.data;
  return (
    <>
      <AdminHeader
        hero
        crumbs={[
          { label: 'Notifications', to: '/notifications' },
          { label: 'Delivery log', to: '/notifications/log' },
          {
            label: d
              ? `${CHANNEL_LABEL[d.channel]} to ${d.recipient_name ?? 'recipient'}`
              : 'Message',
          },
        ]}
        title={d?.notification_title ?? 'Message'}
        description={
          d ? `${CHANNEL_LABEL[d.channel]} · ${d.trigger_label ?? d.category}` : undefined
        }
        actions={
          d?.can_retry ? (
            <Button
              loading={retry.isPending}
              leadingIcon={<RotateCcw className="size-4" aria-hidden />}
              onClick={() => retry.mutate()}
            >
              Retry
            </Button>
          ) : undefined
        }
      />
      <QueryBlock query={delivery} label="message">
        {(data) => <DeliveryView data={data} />}
      </QueryBlock>
    </>
  );
}

function DeliveryView({ data }: { data: DeliveryDetail }) {
  const content = data.content as {
    template?: string;
    language?: string;
    parameters?: string[];
    names?: string[];
  };
  const problem =
    data.status === 'failed' || data.status === 'dead' || data.status === 'retry_scheduled';
  return (
    <div className="grid gap-6">
      {problem && data.failure_reason ? (
        <Alert tone={data.status === 'retry_scheduled' ? 'warning' : 'danger'}>
          {data.failure_reason}
          {data.failure_code ? ` (code ${data.failure_code})` : ''}
          {data.status === 'retry_scheduled' && data.next_attempt_at
            ? ` Next try ${formatDateTime(data.next_attempt_at)}.`
            : ''}
        </Alert>
      ) : null}
      {(data.status === 'skipped' || data.status === 'cancelled') && data.reason_label ? (
        <Alert tone="info">{data.reason_label}</Alert>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            icon={Send}
            tone="info"
            title="Delivery"
            actions={<StatusBadge row={data} />}
          />
          <CardBody className="py-1">
            <DescriptionList
              items={[
                {
                  label: 'Recipient',
                  value: `${data.recipient_name ?? '–'} (${RECIPIENT_LABEL[data.recipient_kind] ?? data.recipient_kind})`,
                },
                { label: CHANNEL_LABEL[data.channel], value: data.destination ?? '–' },
                {
                  label: 'Student',
                  value: data.student_id ? (
                    <Link to={`/students/${data.student_id}`} className="hover:underline">
                      {data.student_name} {data.enrollment_no ? `(${data.enrollment_no})` : ''}
                    </Link>
                  ) : (
                    '–'
                  ),
                },
                {
                  label: 'Parent',
                  value: data.parent_id ? (
                    <Link to={`/parents/${data.parent_id}`} className="hover:underline">
                      {data.parent_name ?? 'Parent'}
                    </Link>
                  ) : (
                    '–'
                  ),
                },
                { label: 'Priority', value: titleCase(data.priority) },
                { label: 'Tries', value: `${data.attempt_count} of ${data.max_attempts}` },
                { label: 'Created', value: formatDateTime(data.created_at) },
                { label: 'Accepted by provider', value: formatDateTime(data.accepted_at, '–') },
                { label: 'Delivered', value: formatDateTime(data.delivered_at, '–') },
                { label: 'Read', value: formatDateTime(data.read_at, '–') },
                { label: 'Failed', value: formatDateTime(data.failed_at, '–') },
              ]}
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader icon={Server} title="Provider" />
          <CardBody className="py-1">
            <DescriptionList
              items={[
                {
                  label: 'Provider',
                  value: data.provider ? (PROVIDER_LABEL[data.provider] ?? data.provider) : '–',
                },
                {
                  label: 'Provider message ID',
                  value: data.provider_message_id ? (
                    <code className="text-xs break-all">{data.provider_message_id}</code>
                  ) : (
                    '–'
                  ),
                },
                { label: 'Last provider status', value: data.provider_status ?? '–' },
                {
                  label: 'Template',
                  value: content.template
                    ? `${content.template} (${content.language ?? ''})`
                    : (data.template_code ?? '–'),
                },
                {
                  label: 'Idempotency key',
                  value: <code className="text-xs break-all">{data.idempotency_key}</code>,
                },
              ]}
            />
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader icon={Mail} tone="accent" title="Message" />
        <CardBody>
          {data.channel === 'email' ? (
            <>
              <p className="font-medium text-ink">{data.subject}</p>
              <pre className="mt-2 font-sans text-sm whitespace-pre-wrap text-ink">
                {data.body ?? data.notification_body}
              </pre>
            </>
          ) : content.parameters ? (
            <ol className="list-decimal pl-5 text-sm">
              {content.parameters.map((value, i) => (
                <li key={i}>
                  <span className="text-ink-muted">{content.names?.[i] ?? `{{${i + 1}}}`}:</span>{' '}
                  {value}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-ink-muted">Not rendered: the message was not sent.</p>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          icon={RotateCcw}
          tone="warning"
          title="Attempts"
          description="Each request to the provider. Accepted does not mean delivered."
        />
        {data.attempts.length === 0 ? (
          <EmptyState title="Not sent yet" />
        ) : (
          <Table caption="Attempts">
            <thead>
              <tr>
                <Th>#</Th>
                <Th>When</Th>
                <Th>Result</Th>
                <Th>HTTP</Th>
                <Th>Error</Th>
                <Th className="text-right">Time</Th>
              </tr>
            </thead>
            <tbody>
              {data.attempts.map((a, i) => (
                <Tr key={`${a.attempt_no}-${i}`}>
                  <Td>{a.attempt_no}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(a.created_at)}</Td>
                  <Td>
                    {titleCase(a.status)}
                    {a.retryable ? (
                      <span className="text-xs text-ink-muted"> · will retry</span>
                    ) : null}
                  </Td>
                  <Td>{a.http_status ?? '–'}</Td>
                  <Td className="max-w-80">
                    {a.error_code ? <code className="text-xs">{a.error_code}</code> : null}
                    {a.error_message ? (
                      <p className="text-xs text-ink-muted">{a.error_message}</p>
                    ) : null}
                    {!a.error_code && !a.error_message ? '–' : null}
                  </Td>
                  <Td className="text-right tabular-nums">
                    {a.duration_ms !== null ? `${a.duration_ms} ms` : '–'}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader
          icon={MailCheck}
          tone="success"
          title="Delivery reports"
          description="Status updates the provider sent to the webhook."
        />
        {data.webhook_events.length === 0 ? (
          <EmptyState title="No delivery report yet" />
        ) : (
          <Table caption="Delivery reports">
            <thead>
              <tr>
                <Th>Received</Th>
                <Th>Event</Th>
                <Th>Effect</Th>
              </tr>
            </thead>
            <tbody>
              {data.webhook_events.map((e) => (
                <Tr key={e.id}>
                  <Td className="whitespace-nowrap">{formatDateTime(e.received_at)}</Td>
                  <Td>{e.event_type}</Td>
                  <Td>
                    {e.outcome}
                    {e.detail ? <p className="text-xs text-ink-muted">{e.detail}</p> : null}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ contact problems

export function ContactIssuesPage() {
  const { api } = useAuth();
  const issues = useQuery({
    queryKey: notificationKeys.contactIssues,
    queryFn: ({ signal }) => api.notificationAdmin.contactIssues(signal),
  });
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Notifications', to: '/notifications' }, { label: 'Contact problems' }]}
        title="Contact problems"
        description="Emails that bounced and numbers that are not on WhatsApp. Correcting the contact on the parent's page clears the problem; messages to the old contact are not resent."
      />
      <Card>
        <QueryBlock query={issues} label="contact problems">
          {(items) =>
            items.length === 0 ? (
              <EmptyState
                icon={<CircleCheck className="size-5" aria-hidden />}
                title="No contact problems"
                description="Every parent email and WhatsApp number is working."
              />
            ) : (
              <Table caption="Parents with contact problems">
                <thead>
                  <tr>
                    <Th>Parent</Th>
                    <Th>Email</Th>
                    <Th>WhatsApp</Th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((p) => (
                    <Tr key={p.parent_id}>
                      <Td>
                        <Link
                          to={`/parents/${p.parent_id}`}
                          className="font-medium text-ink hover:underline"
                        >
                          {p.full_name}
                        </Link>
                        {p.students ? (
                          <p className="text-xs text-ink-muted">Parent of {p.students}</p>
                        ) : null}
                      </Td>
                      <Td>
                        <ContactProblem
                          value={p.email}
                          at={p.email_failed_at}
                          reason={p.email_failure_reason}
                        />
                      </Td>
                      <Td>
                        <ContactProblem
                          value={p.whatsapp_phone ?? p.phone}
                          at={p.whatsapp_failed_at}
                          reason={p.whatsapp_failure_reason}
                        />
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )
          }
        </QueryBlock>
      </Card>
    </>
  );
}

function ContactProblem({
  value,
  at,
  reason,
}: {
  value: string | null;
  at: string | null;
  reason: string | null;
}) {
  if (!at) return <span className="text-ink-muted">{value ?? '–'}</span>;
  return (
    <span className="grid gap-0.5">
      <span className="flex items-center gap-1.5 text-danger">
        <UserX className="size-4" aria-hidden />
        {value ?? '–'}
      </span>
      <span className="text-xs text-ink-muted">
        {reason ?? 'Rejected'} · {formatDateTime(at)}
      </span>
    </span>
  );
}
