import { ApiClientError, type SessionInfo } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DescriptionList,
  PageHeader,
  Spinner,
  TextField,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, Monitor } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { appLabel, describeUserAgent, errorMessage, formatDateTime, roleLabel } from './format';
import { passwordProblem } from './password';
import { sessionsQueryKey } from './queryKeys';

/** Profile, password and signed-in devices for whoever is signed in. */
export function AccountPage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <>
      <PageHeader title="Account" description="Your profile, password and signed-in devices." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Profile" description="Contact the college office to change these." />
          <CardBody className="py-1">
            <DescriptionList
              items={[
                { label: 'Name', value: user.full_name },
                { label: 'Email', value: user.email },
                { label: 'Role', value: roleLabel(user.role) },
                ...(user.institution
                  ? [{ label: 'Institution', value: user.institution.name }]
                  : []),
                ...(user.phone ? [{ label: 'Phone', value: user.phone }] : []),
                { label: 'Last sign-in', value: formatDateTime(user.last_login_at) },
              ]}
            />
          </CardBody>
        </Card>
        <ChangePasswordCard />
      </div>
      <SessionsCard className="mt-6" />
    </>
  );
}

function ChangePasswordCard() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState({ current: false, next: false, confirm: false });
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string[]>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const errors = {
    current:
      serverErrors.current_password?.join(' ') ?? (current ? null : 'Enter your current password.'),
    next:
      serverErrors.new_password?.join(' ') ??
      passwordProblem(next) ??
      (next && next === current ? 'Choose a password different from the current one.' : null),
    confirm: confirm === next ? null : 'The passwords do not match.',
  };
  const show = (field: keyof typeof errors) => (touched[field] || submitted ? errors[field] : null);

  const change = useMutation({
    mutationFn: () => api.auth.changePassword(current, next),
    onSuccess: () => {
      setDone(true);
      setCurrent('');
      setNext('');
      setConfirm('');
      setSubmitted(false);
      setTouched({ current: false, next: false, confirm: false });
      void queryClient.invalidateQueries({ queryKey: sessionsQueryKey });
    },
    onError: (error) => {
      if (error instanceof ApiClientError && error.code === 'invalid_current_password') {
        setServerErrors({ current_password: [error.message] });
      } else if (error instanceof ApiClientError && error.status === 422) {
        setServerErrors(error.fieldErrors);
      } else {
        setFailure(errorMessage(error));
      }
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setFailure(null);
    setDone(false);
    if (errors.current || errors.next || errors.confirm) return;
    change.mutate();
  }

  return (
    <Card>
      <CardHeader
        title="Change password"
        description="Changing it signs you out on every other device."
      />
      <CardBody>
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          {done ? (
            <Alert tone="success">Password changed. Other devices were signed out.</Alert>
          ) : null}
          {failure ? <Alert tone="danger">{failure}</Alert> : null}
          <TextField
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => {
              setCurrent(event.target.value);
              setServerErrors(({ current_password: _, ...rest }) => rest);
            }}
            onBlur={() => setTouched((t) => ({ ...t, current: true }))}
            error={show('current')}
          />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 10 characters, with a letter and a number."
            value={next}
            onChange={(event) => {
              setNext(event.target.value);
              setServerErrors(({ new_password: _, ...rest }) => rest);
            }}
            onBlur={() => setTouched((t) => ({ ...t, next: true }))}
            error={show('next')}
          />
          <TextField
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
            error={show('confirm')}
          />
          <div>
            <Button type="submit" loading={change.isPending}>
              Change password
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

function SessionsCard({ className }: { className?: string }) {
  const { api, signOut } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const sessions = useQuery({
    queryKey: sessionsQueryKey,
    queryFn: ({ signal }) => api.auth.sessions(signal),
  });
  const [pending, setPending] = useState<SessionInfo | 'everywhere' | null>(null);

  const revoke = useMutation({
    mutationFn: (id: string) => api.auth.revokeSession(id),
    onSettled: () => {
      setPending(null);
      void queryClient.invalidateQueries({ queryKey: sessionsQueryKey });
    },
  });
  const everywhere = useMutation({
    mutationFn: () => signOut('global'),
    onSuccess: () => navigate('/login', { replace: true }),
  });

  return (
    <Card className={className}>
      <CardHeader
        title="Signed-in devices"
        description="Sign out any device you don't recognise."
        actions={
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<LogOut className="size-4" aria-hidden />}
            onClick={() => setPending('everywhere')}
          >
            Sign out everywhere
          </Button>
        }
      />
      {sessions.isPending ? (
        <CardBody className="flex justify-center">
          <Spinner label="Loading devices" />
        </CardBody>
      ) : sessions.isError ? (
        <CardBody>
          <Alert
            tone="danger"
            title="Devices could not be loaded"
            action={
              <Button variant="secondary" size="sm" onClick={() => void sessions.refetch()}>
                Try again
              </Button>
            }
          >
            {errorMessage(sessions.error)}
          </Alert>
        </CardBody>
      ) : (
        <ul className="divide-y divide-line">
          {sessions.data.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <Monitor className="size-5 shrink-0 text-ink-faint" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                  {describeUserAgent(session.user_agent)}
                  {session.current ? <Badge tone="success">This device</Badge> : null}
                </p>
                <p className="text-xs text-ink-muted">
                  {appLabel(session.app)}
                  {session.ip_address ? ` · ${session.ip_address}` : ''} · Last active{' '}
                  {formatDateTime(session.last_seen_at)}
                </p>
              </div>
              {session.current ? null : (
                <Button variant="ghost" size="sm" onClick={() => setPending(session)}>
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {revoke.isError ? (
        <CardBody>
          <Alert tone="danger">{errorMessage(revoke.error)}</Alert>
        </CardBody>
      ) : null}

      <ConfirmDialog
        open={pending !== null}
        title={
          pending === 'everywhere'
            ? 'Sign out on every device?'
            : `Sign out ${pending ? describeUserAgent(pending.user_agent) : ''}?`
        }
        confirmLabel={pending === 'everywhere' ? 'Sign out everywhere' : 'Sign out device'}
        busy={revoke.isPending || everywhere.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending === 'everywhere') everywhere.mutate();
          else if (pending) revoke.mutate(pending.id);
        }}
      >
        {pending === 'everywhere'
          ? 'Every session of your account ends, including this one. You will need to sign in again.'
          : 'That device will need to sign in again to use EduConnect.'}
      </ConfirmDialog>
    </Card>
  );
}
