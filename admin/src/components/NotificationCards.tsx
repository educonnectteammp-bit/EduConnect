import type { CommunicationPreferences, PreferencesInput } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Modal,
  SelectField,
  Table,
  Td,
  Th,
  Tr,
  buttonStyles,
  useToast,
  TickBox,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, MessageCircleOff, Send } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { QueryBlock } from './ListParts';
import { problemText } from '../lib/admin';
import {
  CHANNEL_LABEL,
  CONSENT_SOURCE_LABEL,
  CONSENT_STATUS_LABEL,
  DELIVERY_STATUS_LABEL,
  DELIVERY_STATUS_TONE,
  notificationKeys,
} from '../lib/notifications';

/**
 * A guardian's email categories and WhatsApp consent, recorded by the office (from
 * the signed admission form or a written request). Every change is audited.
 */
export function ParentConsentCard({
  parentId,
  className,
}: {
  parentId: string;
  className?: string;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [recording, setRecording] = useState<'in' | 'out' | null>(null);
  const [source, setSource] = useState<'admission_form' | 'admin'>('admission_form');
  const prefs = useQuery({
    queryKey: notificationKeys.parentPreferences(parentId),
    queryFn: ({ signal }) => api.notificationAdmin.parentPreferences(parentId, signal),
  });
  const update = useMutation({
    mutationFn: (body: PreferencesInput) =>
      api.notificationAdmin.updateParentPreferences(parentId, body),
    onSuccess: (data, body) => {
      queryClient.setQueryData(notificationKeys.parentPreferences(parentId), data);
      setRecording(null);
      toast.success(
        body.whatsapp_consent === true
          ? 'WhatsApp consent recorded'
          : body.whatsapp_consent === false
            ? 'WhatsApp opt-out recorded'
            : 'Preferences saved',
      );
    },
    onError: (e) => toast.error('Not saved', problemText(e)),
  });

  return (
    <Card className={className}>
      <CardHeader
        icon={MessageCircle}
        tone="accent"
        title="Messages and consent"
        description="Email is on unless the parent opts out. WhatsApp only after recorded consent for the number on file."
        actions={
          <Link
            to={`/notifications/log?parent_id=${parentId}`}
            className={buttonStyles({ variant: 'secondary', size: 'sm' })}
          >
            Message history
          </Link>
        }
      />
      <QueryBlock query={prefs} label="preferences">
        {(data) => (
          <ConsentBody
            data={data}
            busy={update.isPending}
            onCategory={(channel, category, on) =>
              update.mutate({ [channel]: { [category]: on } } as PreferencesInput)
            }
            onConsent={(value) => setRecording(value ? 'in' : 'out')}
          />
        )}
      </QueryBlock>
      <Modal
        open={recording === 'in'}
        title="Record WhatsApp consent"
        description={`For ${prefs.data?.whatsapp?.number ?? 'the number on record'}. If the number changes later, consent must be recorded again.`}
        busy={update.isPending}
        onClose={() => setRecording(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRecording(null)}>
              Cancel
            </Button>
            <Button
              loading={update.isPending}
              onClick={() => update.mutate({ whatsapp_consent: true, consent_source: source })}
            >
              Record consent
            </Button>
          </>
        }
      >
        <SelectField
          label="Where did the parent give consent?"
          options={[
            { value: 'admission_form', label: 'Signed admission form' },
            { value: 'admin', label: 'Written request to the office' },
          ]}
          value={source}
          onChange={(e) => setSource(e.target.value as 'admission_form' | 'admin')}
        />
        <p className="mt-3 text-sm text-ink-muted">
          Keep the signed form or request on file. The parent can opt out at any time from the
          portal or by replying STOP on WhatsApp.
        </p>
      </Modal>
      <Modal
        open={recording === 'out'}
        title="Record WhatsApp opt-out"
        description="No more WhatsApp messages are sent to this parent. Email and in-app notices continue."
        busy={update.isPending}
        onClose={() => setRecording(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRecording(null)}>
              Cancel
            </Button>
            <Button
              loading={update.isPending}
              onClick={() => update.mutate({ whatsapp_consent: false })}
            >
              Stop WhatsApp messages
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">Messages already sent cannot be recalled.</p>
      </Modal>
    </Card>
  );
}

function ConsentBody({
  data,
  busy,
  onCategory,
  onConsent,
}: {
  data: CommunicationPreferences;
  busy: boolean;
  onCategory(channel: 'email' | 'whatsapp', category: string, on: boolean): void;
  onConsent(value: boolean): void;
}) {
  const wa = data.whatsapp;
  return (
    <CardBody className="grid gap-4">
      {data.email.problem ? (
        <Alert tone="warning" title="Email problem">
          {data.email.problem}. Correct the address to resume email.
        </Alert>
      ) : null}
      {wa?.problem ? (
        <Alert tone="warning" title="WhatsApp problem">
          {wa.problem}. Correct the number to resume WhatsApp.
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-ink">WhatsApp</p>
          {wa ? (
            <p className="text-sm text-ink-muted">
              {wa.number ?? 'No number on record'} ·{' '}
              <Badge tone={wa.consent.given ? 'success' : 'neutral'}>
                {CONSENT_STATUS_LABEL[wa.consent.status] ?? wa.consent.status}
              </Badge>
              {wa.consent.given && wa.consent.given_at ? (
                <span className="block text-xs">
                  {CONSENT_SOURCE_LABEL[wa.consent.source ?? ''] ?? wa.consent.source} ·{' '}
                  {formatDateTime(wa.consent.given_at)}
                </span>
              ) : null}
              {wa.consent.opted_out_at ? (
                <span className="block text-xs">
                  Opted out {formatDateTime(wa.consent.opted_out_at)}
                  {wa.consent.opt_out_source
                    ? ` (${CONSENT_SOURCE_LABEL[wa.consent.opt_out_source] ?? wa.consent.opt_out_source})`
                    : ''}
                </span>
              ) : null}
              {wa.consent.status === 'no_consent' &&
              wa.consent.for_number &&
              wa.consent.for_number !== wa.number ? (
                <span className="block text-xs">
                  Consent was for {wa.consent.for_number}; the number has changed.
                </span>
              ) : null}
              {!wa.available ? (
                <span className="block text-xs">WhatsApp is switched off for the college.</span>
              ) : null}
            </p>
          ) : (
            <p className="text-sm text-ink-muted">Not available.</p>
          )}
        </div>
        {wa?.number ? (
          wa.consent.given ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              leadingIcon={<MessageCircleOff className="size-4" aria-hidden />}
              onClick={() => onConsent(false)}
            >
              Record opt-out
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={busy}
              leadingIcon={<MessageCircle className="size-4" aria-hidden />}
              onClick={() => onConsent(true)}
            >
              Record consent
            </Button>
          )
        ) : null}
      </div>
      <Table caption="Message categories">
        <thead>
          <tr>
            <Th>Category</Th>
            <Th>Email{data.email.address ? '' : ' (no address)'}</Th>
            <Th>WhatsApp</Th>
          </tr>
        </thead>
        <tbody>
          {data.categories.map((c) => (
            <Tr key={c.code}>
              <Td>{c.label}</Td>
              <Td>
                <TickBox
                  aria-label={`${c.label} by email`}
                  disabled={busy || !data.email.all}
                  checked={data.email.categories[c.code] ?? true}
                  onChange={(e) => onCategory('email', c.code, e.target.checked)}
                />
              </Td>
              <Td>
                <TickBox
                  aria-label={`${c.label} on WhatsApp`}
                  disabled={busy || !wa?.consent.given}
                  checked={(wa?.consent.given ?? false) && (wa?.categories[c.code] ?? true)}
                  onChange={(e) => onCategory('whatsapp', c.code, e.target.checked)}
                />
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <p className="text-xs text-ink-muted">
        In-app notices in the parent portal are always on. Change a category only at the parent's
        request.
      </p>
      {data.history && data.history.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-ink">Change history</summary>
          <ul className="mt-2 grid gap-1 text-xs text-ink-muted">
            {data.history.map((h, i) => (
              <li key={i}>
                {formatDateTime(h.occurred_at)} ·{' '}
                {h.metadata.by === 'self' ? 'Parent' : (h.actor_name ?? 'Office')} ·{' '}
                {describeChange(h.metadata)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </CardBody>
  );
}

function describeChange(meta: Record<string, unknown>): string {
  const parts: string[] = [];
  if (meta.whatsapp_consent === true)
    parts.push(
      `WhatsApp consent (${CONSENT_SOURCE_LABEL[String(meta.consent_source)] ?? String(meta.consent_source)})`,
    );
  if (meta.whatsapp_consent === false) parts.push('WhatsApp opt-out');
  for (const channel of ['email', 'whatsapp'] as const) {
    const values = meta[channel] as Record<string, boolean> | undefined;
    if (!values) continue;
    for (const [category, on] of Object.entries(values))
      parts.push(`${CHANNEL_LABEL[channel]} ${category} ${on ? 'on' : 'off'}`);
  }
  return parts.join(', ') || 'Updated';
}

/** The latest messages about a student or to a parent, with a link to the full log. */
export function MessageHistoryCard({
  studentId,
  parentId,
  className,
}: {
  studentId?: string;
  parentId?: string;
  className?: string;
}) {
  const { api } = useAuth();
  const query = { student_id: studentId, parent_id: parentId, page: 1, page_size: 8 };
  const rows = useQuery({
    queryKey: notificationKeys.deliveries(query),
    queryFn: ({ signal }) => api.notificationAdmin.deliveries(query, signal),
  });
  const filter = studentId ? `student_id=${studentId}` : `parent_id=${parentId ?? ''}`;
  return (
    <Card className={className}>
      <CardHeader
        icon={Send}
        tone="info"
        title="Messages sent"
        description="Email and WhatsApp messages with their delivery status."
        actions={
          <Link
            to={`/notifications/log?${filter}`}
            className={buttonStyles({ variant: 'secondary', size: 'sm' })}
          >
            Full history
          </Link>
        }
      />
      <QueryBlock query={rows} label="messages">
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="No messages yet" />
          ) : (
            <Table caption="Latest messages">
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Message</Th>
                  <Th>To</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <Tr key={r.id}>
                    <Td className="whitespace-nowrap">{formatDateTime(r.created_at)}</Td>
                    <Td>
                      <Link
                        to={`/notifications/log/${r.id}`}
                        className="font-medium text-ink hover:underline"
                      >
                        {r.notification_title}
                      </Link>
                    </Td>
                    <Td>
                      {r.recipient_name ?? '–'}
                      <p className="text-xs text-ink-muted">{CHANNEL_LABEL[r.channel]}</p>
                    </Td>
                    <Td>
                      <Badge tone={DELIVERY_STATUS_TONE[r.status]}>
                        {DELIVERY_STATUS_LABEL[r.status]}
                      </Badge>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )
        }
      </QueryBlock>
    </Card>
  );
}
