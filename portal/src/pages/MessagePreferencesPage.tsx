import type { CommunicationPreferences, PreferencesInput } from '@educonnect/api-client';
import { errorMessage, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  ContentSkeleton,
  ErrorState,
  Modal,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox, Mail, MessageCircle, MessageCircleOff } from 'lucide-react';
import { useState } from 'react';
import { PortalHeader } from '../components/PortalHeader';
import { api } from '../lib/api';

const KEY = ['me', 'notification-preferences'] as const;

const SOURCE_LABEL: Record<string, string> = {
  admission_form: 'the admission form',
  admin: 'a request to the college office',
  portal: 'this portal',
  whatsapp_reply: 'a WhatsApp reply',
};

/**
 * How the college contacts the signed-in parent or student: email categories and,
 * for parents, WhatsApp consent for the number the college has on record.
 */
export function MessagePreferencesPage() {
  const prefs = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.notifications.preferences(signal),
  });
  return (
    <>
      <PortalHeader
        crumbs={[{ label: 'Message settings' }]}
        title="Message settings"
        description="Choose which messages the college sends you by email and WhatsApp. Notices in this portal are always shown."
      />
      {prefs.isPending ? (
        <ContentSkeleton label="Loading your settings" />
      ) : prefs.isError ? (
        <ErrorState
          title="Your settings could not be loaded"
          message={errorMessage(prefs.error)}
          onRetry={() => void prefs.refetch()}
        />
      ) : (
        <Preferences data={prefs.data} />
      )}
    </>
  );
}

function Preferences({ data }: { data: CommunicationPreferences }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState<'in' | 'out' | null>(null);
  const [agreed, setAgreed] = useState(false);
  const update = useMutation({
    mutationFn: (body: Omit<PreferencesInput, 'consent_source'>) =>
      api.notifications.updatePreferences(body),
    onSuccess: (next, body) => {
      queryClient.setQueryData(KEY, next);
      setConfirming(null);
      setAgreed(false);
      toast.success(
        body.whatsapp_consent === true
          ? 'WhatsApp messages turned on'
          : body.whatsapp_consent === false
            ? 'WhatsApp messages turned off'
            : 'Settings saved',
      );
    },
    onError: (e) => toast.error('Not saved', errorMessage(e)),
  });
  const wa = data.whatsapp;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader
          icon={Mail}
          tone="info"
          title="Email"
          description={
            data.email.address
              ? `Sent to ${data.email.address}. To change the address, contact the college office.`
              : 'The college has no email address for you. Contact the office to add one.'
          }
        />
        <CardBody className="grid gap-3">
          {data.email.problem ? (
            <Alert tone="warning" title="Emails to this address are not arriving">
              {data.email.problem}. Ask the college office to correct your address.
            </Alert>
          ) : null}
          {!data.email.available ? (
            <Alert tone="info">The college is not sending email at the moment.</Alert>
          ) : null}
          {data.categories.map((c) => (
            <CheckboxField
              key={c.code}
              label={c.label}
              disabled={update.isPending || !data.email.address}
              checked={data.email.all && (data.email.categories[c.code] ?? true)}
              onChange={(e) =>
                update.mutate({
                  // After a full opt-out, ticking one category turns on only that one.
                  email: data.email.all
                    ? { [c.code]: e.target.checked }
                    : {
                        all: true,
                        ...Object.fromEntries(data.categories.map((o) => [o.code, false])),
                        [c.code]: e.target.checked,
                      },
                })
              }
            />
          ))}
        </CardBody>
      </Card>

      {wa ? (
        <Card>
          <CardHeader
            icon={MessageCircle}
            tone="success"
            title="WhatsApp"
            description={
              wa.number
                ? `Messages go to ${wa.number}, the number the college has on record.`
                : 'The college has no mobile number for you.'
            }
            actions={
              <Badge tone={wa.consent.given ? 'success' : 'neutral'} dot>
                {wa.consent.given ? 'On' : 'Off'}
              </Badge>
            }
          />
          <CardBody className="grid gap-3">
            {wa.problem ? (
              <Alert tone="warning" title="WhatsApp messages are not arriving">
                {wa.problem}. Ask the college office to check your number.
              </Alert>
            ) : null}
            {!wa.available ? (
              <Alert tone="info">The college is not sending WhatsApp messages at the moment.</Alert>
            ) : null}
            {wa.consent.given ? (
              <>
                <p className="text-sm text-ink-muted">
                  You agreed through {SOURCE_LABEL[wa.consent.source ?? ''] ?? 'the college'}
                  {wa.consent.given_at ? ` on ${formatDateTime(wa.consent.given_at)}` : ''}. You can
                  also reply STOP to any message to turn WhatsApp off.
                </p>
                {data.categories.map((c) => (
                  <CheckboxField
                    key={c.code}
                    label={c.label}
                    hint={
                      c.code === 'attendance' || c.code === 'fee' || c.code === 'exam'
                        ? 'Sent on WhatsApp when it needs your attention.'
                        : undefined
                    }
                    disabled={update.isPending}
                    checked={wa.categories[c.code] ?? true}
                    onChange={(e) => update.mutate({ whatsapp: { [c.code]: e.target.checked } })}
                  />
                ))}
                <div>
                  <Button
                    variant="secondary"
                    className="max-[22rem]:w-full max-[22rem]:px-2.5"
                    leadingIcon={<MessageCircleOff className="size-4" aria-hidden />}
                    onClick={() => setConfirming('out')}
                  >
                    Turn off WhatsApp messages
                  </Button>
                </div>
              </>
            ) : wa.number ? (
              <>
                <p className="text-sm text-ink-muted">
                  {wa.consent.status === 'no_consent' &&
                  wa.consent.for_number &&
                  wa.consent.for_number !== wa.number
                    ? 'Your number has changed since you agreed, so WhatsApp messages are paused until you agree again for the new number.'
                    : 'WhatsApp messages about attendance, fees, results, forms and important announcements are sent only if you agree. Email and portal notices continue either way.'}
                </p>
                <div>
                  <Button
                    leadingIcon={<MessageCircle className="size-4" aria-hidden />}
                    onClick={() => setConfirming('in')}
                  >
                    Turn on WhatsApp messages
                  </Button>
                </div>
              </>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader icon={Inbox} title="In the portal" />
        <CardBody>
          <p className="text-sm text-ink-muted">
            Every message is also kept under Notices in this portal. This cannot be turned off, so
            nothing the college sends is lost.
          </p>
        </CardBody>
      </Card>

      <Modal
        open={confirming === 'in'}
        title="Turn on WhatsApp messages?"
        description={`Messages will be sent to ${wa?.number ?? 'your number'}.`}
        busy={update.isPending}
        onClose={() => {
          setConfirming(null);
          setAgreed(false);
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button
              disabled={!agreed}
              loading={update.isPending}
              onClick={() => update.mutate({ whatsapp_consent: true })}
            >
              Turn on WhatsApp
            </Button>
          </>
        }
      >
        <CheckboxField
          label="I agree to receive messages from the college on WhatsApp about my child's attendance, fees, results, forms and college announcements."
          hint="You can turn this off at any time here or by replying STOP."
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
      </Modal>
      <Modal
        open={confirming === 'out'}
        title="Turn off WhatsApp messages?"
        description="You will still receive email and portal notices."
        busy={update.isPending}
        onClose={() => setConfirming(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button
              loading={update.isPending}
              onClick={() => update.mutate({ whatsapp_consent: false })}
            >
              Turn off WhatsApp
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">You can turn WhatsApp on again later.</p>
      </Modal>
    </div>
  );
}
