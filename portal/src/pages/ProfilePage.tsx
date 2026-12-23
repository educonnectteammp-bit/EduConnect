import {
  ApiClientError,
  type CorrectionField,
  type CorrectionRequest,
  type PortalProfile,
  type ProfileUpdate,
} from '@educonnect/api-client';
import { errorMessage, formatDate, formatDateTime, titleCase } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ContentSkeleton,
  DescriptionList,
  EmailText,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IdCard, Mail, Phone, SquarePen, UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { LoadError, PortalHeader } from '../components/PortalHeader';
import { api } from '../lib/api';

const profileKey = ['portal', 'profile'] as const;

function fieldErrors(error: unknown): Record<string, string[]> {
  return error instanceof ApiClientError && error.details
    ? (error.details as Record<string, string[]>)
    : {};
}

function ContactForm({ profile }: { profile: PortalProfile }) {
  const client = useQueryClient();
  const toast = useToast();
  const parent = profile.kind === 'parent';
  const [phone, setPhone] = useState(profile.details.phone ?? '');
  const [whatsapp, setWhatsapp] = useState(
    profile.kind === 'parent' ? (profile.details.whatsapp_phone ?? '') : '',
  );
  const [address, setAddress] = useState(
    profile.kind === 'student' ? (profile.details.address ?? '') : '',
  );
  const save = useMutation({
    mutationFn: () => {
      const body: ProfileUpdate = { phone: phone.trim() };
      if (parent) body.whatsapp_phone = whatsapp.trim() || null;
      else body.address = address.trim() || null;
      return api.portal.updateProfile(body);
    },
    onSuccess: (updated) => {
      client.setQueryData(profileKey, updated);
      toast.success('Contact details saved');
    },
  });
  const errors = fieldErrors(save.error);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <Card>
      <CardHeader
        title="Contact details"
        description={
          parent
            ? 'Changes take effect at once. The college sends attendance, fee and result alerts to these numbers.'
            : 'Changes take effect at once.'
        }
        icon={Phone}
        tone="success"
      />
      <CardBody>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {save.isError && !Object.keys(errors).length ? (
            <Alert tone="danger">{errorMessage(save.error)}</Alert>
          ) : null}
          {save.data?.whatsapp_needs_consent ? (
            <Alert tone="warning" title="Turn on WhatsApp for the new number">
              WhatsApp messages need your agreement for each number. Open{' '}
              <Link to="/messages" className="underline">
                Message settings
              </Link>{' '}
              to turn them on for the new number.
            </Alert>
          ) : null}
          <TextField
            label="Mobile number"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            hint="A 10-digit mobile number, or an international number starting with +."
            error={errors.phone}
            required={parent}
          />
          {parent ? (
            <TextField
              label="WhatsApp number"
              type="tel"
              inputMode="tel"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              hint="Leave empty if you do not use WhatsApp. A new number needs your agreement again before messages are sent to it."
              error={errors.whatsapp_phone}
            />
          ) : (
            <TextAreaField
              label="Address"
              rows={3}
              maxLength={500}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              error={errors.address}
            />
          )}
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save contact details'}
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

function EmailCard({ profile }: { profile: PortalProfile }) {
  const client = useQueryClient();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const request = useMutation({
    mutationFn: () => api.portal.requestEmailChange({ email, note: note || undefined }),
    onSuccess: (updated) => {
      client.setQueryData(profileKey, updated);
      setEmail('');
      setNote('');
      toast.success('Request sent to the college office');
    },
  });
  const withdraw = useMutation({
    mutationFn: () => api.portal.withdrawEmailChange(),
    onSuccess: (updated) => {
      client.setQueryData(profileKey, updated);
      toast.success('Request withdrawn');
    },
    onError: (e) => toast.error('Could not withdraw the request', errorMessage(e)),
  });
  const errors = fieldErrors(request.error);
  const current = profile.details.email;

  if (profile.kind === 'student') {
    return (
      <Card>
        <CardHeader title="Email and sign-in" icon={Mail} tone="info" />
        <CardBody>
          <p className="text-sm font-medium break-words text-ink">
            {current ?? 'No email on record'}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            Your email is your sign-in. To change it, ask for a correction below; after the office
            approves it, you verify the new address.
          </p>
        </CardBody>
      </Card>
    );
  }
  const pending = profile.email_request;
  const last = profile.last_decision;
  return (
    <Card>
      <CardHeader
        title="Email and sign-in"
        description="Your email is also how you sign in, so the college office checks a change before it takes effect."
        icon={Mail}
        tone="info"
      />
      <CardBody className="space-y-4">
        <p className="text-sm">
          <span className="text-ink-muted">Current email: </span>
          <span className="font-medium text-ink">
            <EmailText text={current ?? 'None'} />
          </span>
        </p>
        {last && !pending ? (
          <Alert
            tone={last.status === 'approved' ? 'success' : 'warning'}
            title={
              last.status === 'approved'
                ? 'Your email was changed'
                : 'Your email change was not approved'
            }
          >
            {last.new_value} · {formatDateTime(last.decided_at)}
            {last.decision_note ? ` · ${last.decision_note}` : ''}
          </Alert>
        ) : null}
        {pending ? (
          <div className="rounded-tile bg-warning-soft/60 p-4">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone="warning" dot>
                Waiting for the office
              </Badge>
              Change to <span className="font-medium">{pending.new_value}</span>
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              Requested {formatDateTime(pending.created_at)}
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              disabled={withdraw.isPending}
              onClick={() => withdraw.mutate()}
            >
              Withdraw request
            </Button>
          </div>
        ) : (
          <form
            className="space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              request.mutate();
            }}
          >
            {request.isError && !Object.keys(errors).length ? (
              <Alert tone="danger">{errorMessage(request.error)}</Alert>
            ) : null}
            <TextField
              label="New email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={errors.email}
              required
            />
            <TextField
              label="Note for the office (optional)"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              error={errors.note}
            />
            <Button type="submit" variant="secondary" disabled={request.isPending}>
              Ask the office to change my email
            </Button>
          </form>
        )}
      </CardBody>
    </Card>
  );
}

/** Own details, and the contact details this account may keep up to date. */
const CORRECTION_STATUS: Record<
  CorrectionRequest['status'],
  { label: string; tone: 'info' | 'success' | 'danger' | 'neutral' }
> = {
  pending: { label: 'Waiting for the office', tone: 'info' },
  approved: { label: 'Corrected', tone: 'success' },
  rejected: { label: 'Not approved', tone: 'danger' },
  cancelled: { label: 'Withdrawn', tone: 'neutral' },
};

/** A student asks the office to correct their name, date of birth or email (S-56). */
function CorrectionCard({ profile }: { profile: Extract<PortalProfile, { kind: 'student' }> }) {
  const client = useQueryClient();
  const toast = useToast();
  const options = profile.correctable ?? [];
  const [field, setField] = useState<CorrectionField | ''>('');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const send = useMutation({
    mutationFn: () =>
      api.portal.requestCorrection({
        field: field as CorrectionField,
        value,
        note: note || undefined,
      }),
    onSuccess: (updated) => {
      client.setQueryData(profileKey, updated);
      setField('');
      setValue('');
      setNote('');
      toast.success('Request sent to the college office');
    },
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.portal.withdrawCorrection(id),
    onSuccess: (updated) => {
      client.setQueryData(profileKey, updated);
      toast.success('Request withdrawn');
    },
    onError: (e) => toast.error('Could not withdraw the request', errorMessage(e)),
  });
  const errors = fieldErrors(send.error);
  const corrections = profile.corrections ?? [];
  if (!options.length) return null;
  return (
    <Card className="lg:col-span-2">
      <CardHeader
        title="Ask for a correction"
        description="Your name, date of birth and email are kept by the college. If one is wrong, tell the office what it should be; they check it against your documents."
        icon={SquarePen}
        tone="accent"
      />
      <CardBody className="space-y-5">
        <form
          noValidate
          className="grid gap-4 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate();
          }}
        >
          {send.isError && !Object.keys(errors).length ? (
            <Alert tone="danger" className="md:col-span-2">
              {errorMessage(send.error)}
            </Alert>
          ) : null}
          <SelectField
            label="What is wrong"
            placeholder="Choose…"
            value={field}
            onChange={(e) => {
              setField(e.target.value as CorrectionField);
              setValue('');
            }}
            options={options.map((o) => ({ value: o.value, label: o.label }))}
            error={errors.field}
          />
          <TextField
            label="What it should be"
            type={field === 'date_of_birth' ? 'date' : field === 'email' ? 'email' : 'text'}
            value={value}
            maxLength={200}
            disabled={!field}
            onChange={(e) => setValue(e.target.value)}
            error={errors.value}
          />
          <TextAreaField
            label="Note for the office (optional)"
            className="md:col-span-2"
            rows={2}
            maxLength={500}
            value={note}
            hint="For example: as on my 10th marksheet."
            onChange={(e) => setNote(e.target.value)}
            error={errors.note}
          />
          <div className="md:col-span-2">
            <Button type="submit" loading={send.isPending} disabled={!field || !value.trim()}>
              Send request
            </Button>
          </div>
        </form>
        {corrections.length ? (
          <ul
            className="divide-y divide-line/70 border-t border-line/70"
            aria-label="Your requests"
          >
            {corrections.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-3.5 text-sm">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-medium break-words text-ink">
                    {c.field_label}: {c.new_value}
                  </p>
                  <p className="text-xs text-ink-muted">
                    Was {c.old_value || 'not recorded'} · asked {formatDateTime(c.created_at)}
                  </p>
                  {c.decision_note ? (
                    <p className="mt-1 text-xs text-ink-muted">Office: {c.decision_note}</p>
                  ) : null}
                </div>
                <Badge tone={CORRECTION_STATUS[c.status].tone} dot>
                  {CORRECTION_STATUS[c.status].label}
                </Badge>
                {c.status === 'pending' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={withdraw.isPending && withdraw.variables === c.id}
                    onClick={() => withdraw.mutate(c.id)}
                  >
                    Withdraw
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </CardBody>
    </Card>
  );
}

export function ProfilePage() {
  const profile = useQuery({
    queryKey: profileKey,
    queryFn: ({ signal }) => api.portal.profile(signal),
  });
  return (
    <>
      <PortalHeader
        crumbs={[{ label: 'My details' }]}
        title="My details"
        person={profile.data?.details.full_name}
        description="What the college has on record for you. Ask the college office to correct anything you cannot change here."
      />
      {profile.isPending ? (
        <ContentSkeleton label="Loading your details" />
      ) : profile.isError ? (
        <LoadError
          title="We couldn't load your details"
          error={profile.error}
          retry={() => void profile.refetch()}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <CardHeader
              title={profile.data.details.full_name}
              icon={profile.data.kind === 'student' ? IdCard : UserRound}
            />
            <CardBody>
              {profile.data.kind === 'student' ? (
                <DescriptionList
                  columns={3}
                  items={[
                    { label: 'Enrollment no.', value: profile.data.details.enrollment_no },
                    { label: 'Course', value: profile.data.details.course_name },
                    {
                      label: 'Class',
                      value: profile.data.details.division_name
                        ? `Semester ${profile.data.details.semester_number}, division ${profile.data.details.division_name}, roll ${profile.data.details.roll_no}`
                        : 'Not enrolled this semester',
                    },
                    { label: 'Academic year', value: profile.data.details.academic_year ?? '–' },
                    {
                      label: 'Date of birth',
                      value: formatDate(profile.data.details.date_of_birth),
                    },
                    {
                      label: 'Gender',
                      value: profile.data.details.gender
                        ? titleCase(profile.data.details.gender)
                        : '–',
                    },
                  ]}
                />
              ) : (
                <DescriptionList
                  columns={3}
                  items={[
                    { label: 'Name', value: profile.data.details.full_name },
                    { label: 'Mobile', value: profile.data.details.phone },
                    { label: 'WhatsApp', value: profile.data.details.whatsapp_phone ?? '–' },
                    { label: 'Email', value: profile.data.details.email ?? '–' },
                  ]}
                />
              )}
            </CardBody>
          </Card>
          <ContactForm key={profile.data.details.id} profile={profile.data} />
          <EmailCard profile={profile.data} />
          {profile.data.kind === 'student' ? <CorrectionCard profile={profile.data} /> : null}
        </div>
      )}
    </>
  );
}
