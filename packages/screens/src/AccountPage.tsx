import { accountStatusWord } from './accountState';
import { ChooseClassCard } from './ChooseClassCard';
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
  ContentSkeleton,
  DescriptionList,
  ErrorState,
  IconTile,
  PageHeader,
  TextField,
  ThemeChooser,
  useAfterClick,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LogOut,
  Monitor,
  Smartphone,
  Tablet,
  UserRound,
  KeyRound,
  MonitorSmartphone,
  Palette,
  Settings,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { appLabel, describeUserAgent, errorMessage, formatDateTime, roleLabel } from './format';
import { EmailVerificationCard } from './EmailVerification';
import { LinkChildCard, LinkCodeCard } from './LinkCards';
import { passwordProblem } from './password';
import { sessionsQueryKey } from './queryKeys';

/** Profile, password and signed-in devices for whoever is signed in. */
export function AccountPage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <>
      <PageHeader
        leading={<IconTile icon={Settings} tone="neutral" size="lg" className="max-sm:hidden" />}
        title="Account Settings"
        description="Your profile, email, password and signed-in devices."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            icon={UserRound}
            title="Profile"
            description="Contact the college office to change these."
          />
          <CardBody className="py-1">
            <DescriptionList
              items={[
                { label: 'Name', value: user.full_name },
                { label: 'Email', value: user.email },
                { label: 'Role', value: roleLabel(user.role) },
                { label: 'Account status', value: accountStatusWord(user.status) },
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
      <EmailVerificationCard className="mt-4" />
      <ChooseClassCard className="mt-4" showEnrolled />
      {user.role === 'STUDENT' && !user.limited ? <LinkCodeCard className="mt-4" /> : null}
      {user.role === 'PARENT' ? <LinkChildCard className="mt-4" /> : null}
      <Card className="mt-4">
        <CardHeader
          icon={Palette}
          title="Appearance"
          description="Light, dark, or the same as your device. Saved on this device."
        />
        <CardBody>
          <ThemeChooser hideLegend className="max-w-sm" />
        </CardBody>
      </Card>
      <SessionsCard className="mt-4" />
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
  const afterClick = useAfterClick();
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
        icon={KeyRound}
        tone="accent"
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
            onBlur={() => afterClick(() => setTouched((t) => ({ ...t, current: true })))}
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
            onBlur={() => afterClick(() => setTouched((t) => ({ ...t, next: true })))}
            error={show('next')}
          />
          <TextField
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            onBlur={() => afterClick(() => setTouched((t) => ({ ...t, confirm: true })))}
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
  const [pending, setPending] = useState<SessionInfo | 'everywhere' | 'others' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
  const others = useMutation({
    mutationFn: () => api.auth.signOutOthers(),
    onSuccess: ({ sessions: count }) =>
      setNotice(
        count === 1
          ? 'One other device was signed out.'
          : `${count} other devices were signed out.`,
      ),
    onSettled: () => {
      setPending(null);
      void queryClient.invalidateQueries({ queryKey: sessionsQueryKey });
    },
  });
  const hasOthers = Boolean(sessions.data?.some((s) => !s.current));

  return (
    <Card className={className}>
      <CardHeader
        icon={MonitorSmartphone}
        tone="info"
        title="Signed-in devices"
        description="Sign out any device you don't recognise."
        actions={
          <div className="flex flex-wrap gap-2">
            {hasOthers ? (
              <Button variant="secondary" size="sm" onClick={() => setPending('others')}>
                Sign out all other devices
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<LogOut className="size-4" aria-hidden />}
              onClick={() => setPending('everywhere')}
            >
              Sign out everywhere
            </Button>
          </div>
        }
      />
      {notice ? (
        <CardBody>
          <Alert tone="success">{notice} We sent you a security notice.</Alert>
        </CardBody>
      ) : null}
      {sessions.isPending ? (
        <CardBody>
          <ContentSkeleton label="Loading devices" blocks={1} />
        </CardBody>
      ) : sessions.isError ? (
        <CardBody>
          <ErrorState
            title="Devices could not be loaded"
            message={errorMessage(sessions.error)}
            onRetry={() => void sessions.refetch()}
          />
        </CardBody>
      ) : (
        <ul className="divide-y divide-line">
          {sessions.data.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <DeviceIcon type={session.device_type} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                  {deviceName(session)}
                  {session.current ? <Badge tone="success">This device</Badge> : null}
                </p>
                <p className="text-xs text-ink-muted">
                  {session.client ? `${session.client} · ` : ''}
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
      {revoke.isError || others.isError ? (
        <CardBody>
          <Alert tone="danger">{errorMessage(revoke.error ?? others.error)}</Alert>
        </CardBody>
      ) : null}

      <ConfirmDialog
        open={pending !== null}
        title={
          pending === 'everywhere'
            ? 'Sign out on every device?'
            : pending === 'others'
              ? 'Sign out all other devices?'
              : `Sign out ${pending ? deviceName(pending) : ''}?`
        }
        confirmLabel={
          pending === 'everywhere'
            ? 'Sign out everywhere'
            : pending === 'others'
              ? 'Sign out other devices'
              : 'Sign out device'
        }
        busy={revoke.isPending || everywhere.isPending || others.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending === 'everywhere') everywhere.mutate();
          else if (pending === 'others') others.mutate();
          else if (pending) revoke.mutate(pending.id);
        }}
      >
        {pending === 'everywhere'
          ? 'Every session of your account ends, including this one. You will need to sign in again.'
          : pending === 'others'
            ? 'Every device except this one must sign in again. You stay signed in here.'
            : 'That device will need to sign in again to use EduConnect.'}
      </ConfirmDialog>
    </Card>
  );
}

function deviceName(session: SessionInfo): string {
  return session.device_name ?? describeUserAgent(session.user_agent);
}

function DeviceIcon({ type }: { type: SessionInfo['device_type'] }) {
  const Icon = type === 'phone' ? Smartphone : type === 'tablet' ? Tablet : Monitor;
  return <Icon className="size-5 shrink-0 text-ink-faint" aria-hidden />;
}
