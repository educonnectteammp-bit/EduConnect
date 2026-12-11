import { ApiClientError, type PortalProfile, type ProfileUpdate } from '@educonnect/api-client';
import { errorMessage, formatDate, formatDateTime, titleCase } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardBody,
  CardHeader,
  DescriptionList,
  PageHeader,
  Spinner,
  TextAreaField,
  TextField,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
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
        <CardHeader title="Email and sign-in" />
        <CardBody>
          <p className="text-sm text-ink">{current ?? 'No email on record'}</p>
          <p className="mt-1 text-sm text-ink-muted">
            Your email is your sign-in and is managed by the college office. Ask the office to
            change it.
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
      />
      <CardBody className="space-y-4">
        <p className="text-sm">
          <span className="text-ink-muted">Current email: </span>
          <span className="font-medium text-ink">{current ?? 'None'}</span>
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
          <div className="rounded-control border border-line bg-subtle p-4">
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
export function ProfilePage() {
  const profile = useQuery({
    queryKey: profileKey,
    queryFn: ({ signal }) => api.portal.profile(signal),
  });
  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'My details' }]} />
      <PageHeader
        title="My details"
        description="What the college has on record for you. Ask the college office to correct anything you cannot change here."
      />
      {profile.isPending ? (
        <div className="flex justify-center py-8">
          <Spinner label="Loading your details" />
        </div>
      ) : profile.isError ? (
        <Alert
          tone="danger"
          title="We couldn't load your details"
          action={
            <Button variant="secondary" size="sm" onClick={() => void profile.refetch()}>
              Try again
            </Button>
          }
        >
          {errorMessage(profile.error)}
        </Alert>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <CardHeader title={profile.data.details.full_name} />
            <CardBody>
              {profile.data.kind === 'student' ? (
                <DescriptionList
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
        </div>
      )}
    </>
  );
}
