/** Account Settings for every role, in the order of the website's page. Push notifications
 * are only on the phone. */
import { ApiClientError, type SessionInfo } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Device from 'expo-device';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Switch, View } from 'react-native';
import { PasswordField } from '@/components/authInputs';
import { ThemeChooser } from '@/components/chrome';
import { Icon } from '@/components/Icon';
import {
  Badge,
  Button,
  Callout,
  Card,
  Cards,
  ConfirmDialog,
  DescriptionList,
  Divider,
  ErrorState,
  Page,
  PanelList,
  Row,
  Skeleton,
  T,
  useToast,
} from '@/components/ui';
import { accountStatusWord } from '@/lib/accountStatus';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { config } from '@/lib/config';
import { errorMessage, formatDateTime, sentence } from '@/lib/format';
import { openPortal } from '@/lib/portal';
import * as push from '@/lib/push';
import { pushStatus, type PushStatus } from '@/lib/pushStatus';
import { passwordProblem } from '@/lib/signupForm';
import { useTheme } from '@/lib/theme';
import { ChooseClassCard } from '@/screens/chooseClass';
import { EmailVerificationCard } from '@/screens/emailVerification';
import { LinkChildCard, LinkCodeCard } from '@/screens/links';

const SESSIONS = ['auth', 'sessions'] as const;

export function SettingsScreen() {
  const { user, role } = useAuth();
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  if (!user) return null;
  const refresh = () => {
    setRefreshing(true);
    void Promise.all(
      ['auth', 'me', 'push'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    ).finally(() => setRefreshing(false));
  };
  return (
    <Page
      crumbs={null}
      title="Account Settings"
      description="Your profile, email, password and signed-in devices."
      refreshing={refreshing}
      onRefresh={refresh}
    >
      <Cards>
        <Card
          icon="user-round"
          title="Profile"
          description="Contact the college office to change these."
        >
          <DescriptionList
            items={[
              { label: 'Name', value: user.full_name },
              { label: 'Email', value: user.email },
              { label: 'Role', value: sentence(user.role.toLowerCase()) },
              { label: 'Account status', value: accountStatusWord(user.status) },
              ...(user.institution ? [{ label: 'Institution', value: user.institution.name }] : []),
              ...(user.phone ? [{ label: 'Phone', value: user.phone }] : []),
              { label: 'Last sign-in', value: formatDateTime(user.last_login_at) },
            ]}
          />
        </Card>
        <ChangePasswordCard />
        <EmailVerificationCard />
        <ChooseClassCard showEnrolled />
        {user.role === 'STUDENT' && !user.limited ? <LinkCodeCard /> : null}
        {user.role === 'PARENT' ? <LinkChildCard /> : null}
        <Card
          icon="palette"
          title="Appearance"
          description="Light, dark, or the same as your device. Saved on this device."
        >
          <ThemeChooser hideLabel />
        </Card>
        <PushCard />
        {role === 'family' && !user.limited ? (
          <Card
            icon="message-square"
            tone="accent"
            title="Email and WhatsApp messages"
            description="Choose on the web portal which messages also come by email and WhatsApp."
          >
            <Button
              label="Open message settings"
              variant="secondary"
              trailingIcon="external-link"
              accessibilityHint="Opens the web portal"
              onPress={() => openPortal('/messages')}
            />
          </Card>
        ) : null}
        <SessionsCard />
      </Cards>
      <T variant="small">Connected to {config.apiBaseUrl.replace(/^https?:\/\//, '')}</T>
    </Page>
  );
}

// ------------------------------------------------------------------ password

function ChangePasswordCard() {
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const change = useMutation({
    mutationFn: () => api().auth.changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setConfirm('');
      setSubmitted(false);
      void queryClient.invalidateQueries({ queryKey: SESSIONS });
    },
  });
  const refusal = change.error instanceof ApiClientError ? change.error : null;
  const wrong = refusal?.code === 'invalid_current_password';
  const server = refusal?.status === 422 ? refusal.fieldErrors : {};
  const errors = {
    current: current ? null : 'Enter your current password.',
    next:
      passwordProblem(next) ??
      (next === current ? 'Choose a password different from the current one.' : null),
    confirm: confirm === next ? null : 'The passwords do not match.',
  };
  const general =
    change.error && !wrong && !server.current_password && !server.new_password
      ? errorMessage(change.error)
      : null;
  /** The server's answer is about the old words: it goes once they change. */
  const typed = (set: (value: string) => void) => (value: string) => {
    set(value);
    if (change.error || change.isSuccess) change.reset();
  };
  return (
    <Card
      icon="key-round"
      tone="accent"
      title="Change password"
      description="Changing it signs you out on every other device."
    >
      {change.isSuccess ? (
        <Callout tone="success" detail="Password changed. Other devices were signed out." />
      ) : null}
      {general ? <Callout tone="danger" detail={general} /> : null}
      <PasswordField
        label="Current password"
        value={current}
        onChangeText={typed(setCurrent)}
        autoComplete="current-password"
        textContentType="password"
        error={
          (wrong ? refusal?.message : server.current_password?.join(' ')) ??
          (submitted ? errors.current : null)
        }
      />
      <PasswordField
        label="New password"
        value={next}
        onChangeText={typed(setNext)}
        autoComplete="new-password"
        textContentType="newPassword"
        hint="At least 10 characters, with a letter and a number."
        error={server.new_password?.join(' ') ?? (submitted ? errors.next : null)}
      />
      <PasswordField
        label="Confirm new password"
        value={confirm}
        onChangeText={typed(setConfirm)}
        autoComplete="new-password"
        textContentType="newPassword"
        error={submitted ? errors.confirm : null}
      />
      <Button
        label="Change password"
        busy={change.isPending}
        onPress={() => {
          setSubmitted(true);
          if (!errors.current && !errors.next && !errors.confirm) change.mutate();
        }}
      />
    </Card>
  );
}

// ------------------------------------------------------------------ push

/** This phone's push state: permission, opt-out and registration, read again on return. */
function usePushState() {
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState(false);
  const devices = useQuery({
    queryKey: ['push', 'devices'],
    queryFn: ({ signal }) => api().notifications.pushDevices(signal),
  });
  const local = useQuery({
    queryKey: ['push', 'local'],
    queryFn: async () => {
      const [permission, optedOut, token] = await Promise.all([
        push.permission().catch(() => 'undetermined' as const),
        push.optedOut(),
        push.registeredToken(),
      ]);
      return { permission, optedOut, registered: Boolean(token) };
    },
    staleTime: 0,
  });
  useEffect(() => {
    // Back from the phone's settings: permission may have changed.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void queryClient.invalidateQueries({ queryKey: ['push', 'local'] });
    });
    return () => sub.remove();
  }, [queryClient]);
  const status: PushStatus | null = local.data
    ? pushStatus({
        isDevice: Device.isDevice,
        configured: config.pushConfigured,
        serverEnabled: devices.data?.push_enabled ?? null,
        ...local.data,
        failed,
      })
    : null;
  const evaluate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['push'] }),
    [queryClient],
  );
  return { status, devices, evaluate, setFailed };
}

function PushCard() {
  const { c } = useTheme();
  const toast = useToast();
  const { status: s, devices, evaluate, setFailed } = usePushState();
  const [busy, setBusy] = useState(false);
  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      const result = await push.setOptedOut(api(), !on);
      setFailed(false);
      if (on && !result)
        toast('Notifications are blocked for EduConnect in phone settings.', 'info');
      else toast(on ? 'Push notifications turned on' : 'Push notifications turned off');
    } catch (e) {
      setFailed(true);
      toast(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
      await evaluate();
    }
  };
  return (
    <Card
      icon="bell-ring"
      tone="info"
      title="Push notifications"
      description="Messages from the college on this phone."
    >
      {!s ? (
        <Skeleton height={44} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T variant="label">{s.title}</T>
            <T variant="small" style={{ marginTop: 2 }}>
              {s.detail}
            </T>
          </View>
          {s.canToggle ? (
            <Switch
              accessibilityLabel="Push notifications on this phone"
              value={s.state === 'on'}
              disabled={busy}
              onValueChange={(v) => void toggle(v)}
              trackColor={{ false: c['line-strong'], true: c['brand-solid'] }}
              thumbColor="#ffffff"
            />
          ) : (
            <Badge label={s.state === 'denied' ? 'Blocked' : 'Unavailable'} tone="warning" />
          )}
        </View>
      )}
      {devices.data?.devices.length ? (
        <>
          <Divider />
          <T variant="strong">Phones getting notifications</T>
          {devices.data.devices.map((d) => (
            <View key={d.id} style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}>
              <Icon name="smartphone" size={20} color={c['ink-faint']} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Row style={{ gap: 8 }}>
                  <T variant="label">{d.device_name ?? sentence(d.platform)}</T>
                  {d.this_device ? <Badge tone="success" label="This device" /> : null}
                </Row>
                <T variant="small">
                  {`Since ${formatDateTime(d.created_at)}${d.app_version ? ` · app ${d.app_version}` : ''}`}
                </T>
              </View>
            </View>
          ))}
        </>
      ) : null}
    </Card>
  );
}

// ------------------------------------------------------------------ devices

const APP_LABEL = {
  staff: 'Staff dashboard',
  portal: 'Parent & student portal',
  mobile: 'Mobile app',
} as const;
const deviceName = (s: SessionInfo) => s.device_name ?? APP_LABEL[s.app];

function SessionsCard() {
  const { c } = useTheme();
  const { signOut } = useAuth();
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: SESSIONS,
    queryFn: ({ signal }) => api().auth.sessions(signal),
  });
  const [pending, setPending] = useState<SessionInfo | 'everywhere' | 'others' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const settled = () => {
    setPending(null);
    void queryClient.invalidateQueries({ queryKey: SESSIONS });
  };
  const revoke = useMutation({
    mutationFn: (id: string) => api().auth.revokeSession(id),
    onSettled: settled,
  });
  const others = useMutation({
    mutationFn: () => api().auth.signOutOthers(),
    onSuccess: ({ sessions }) =>
      setNotice(
        sessions === 1
          ? 'One other device was signed out.'
          : `${sessions} other devices were signed out.`,
      ),
    onSettled: settled,
  });
  const everywhere = useMutation({ mutationFn: () => signOut('global') });
  const failure = revoke.error ?? others.error;
  const dialog =
    pending === 'everywhere'
      ? {
          title: 'Sign out on every device?',
          detail:
            'Every session of your account ends, including this one. You will need to sign in again.',
          confirm: 'Sign out everywhere',
        }
      : pending === 'others'
        ? {
            title: 'Sign out all other devices?',
            detail: 'Every device except this one must sign in again. You stay signed in here.',
            confirm: 'Sign out other devices',
          }
        : {
            title: `Sign out ${pending ? deviceName(pending) : ''}?`,
            detail: 'That device will need to sign in again to use EduConnect.',
            confirm: 'Sign out device',
          };
  return (
    <Card
      icon="monitor-smartphone"
      tone="info"
      title="Signed-in devices"
      description="Sign out any device you don't recognise."
      below={
        <Row style={{ gap: 8 }}>
          {q.data?.some((s) => !s.current) ? (
            <Button
              label="Sign out all other devices"
              variant="secondary"
              size="sm"
              onPress={() => setPending('others')}
            />
          ) : null}
          <Button
            label="Sign out everywhere"
            icon="log-out"
            variant="secondary"
            size="sm"
            onPress={() => setPending('everywhere')}
          />
        </Row>
      }
      flush
    >
      {notice || failure ? (
        <View style={{ gap: 12, paddingHorizontal: 20, paddingBottom: 16 }}>
          {notice ? (
            <Callout tone="success" detail={`${notice} We sent you a security notice.`} />
          ) : null}
          {failure ? <Callout tone="danger" detail={errorMessage(failure)} /> : null}
        </View>
      ) : null}
      {q.isPending ? (
        <View style={{ gap: 12, paddingHorizontal: 20, paddingBottom: 20 }}>
          <Skeleton height={44} />
          <Skeleton height={44} />
        </View>
      ) : q.error ? (
        <ErrorState
          title="Devices could not be loaded"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <PanelList label="Signed-in devices" tight>
          {q.data.map((s) => (
            <View
              key={s.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 16,
                paddingHorizontal: 20,
                paddingVertical: 12,
              }}
            >
              <Icon
                name={
                  s.device_type === 'tablet'
                    ? 'tablet'
                    : s.device_type === 'phone' || s.app === 'mobile'
                      ? 'smartphone'
                      : 'monitor'
                }
                size={20}
                color={c['ink-faint']}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Row style={{ gap: 8 }}>
                  <T variant="label">{deviceName(s)}</T>
                  {s.current ? <Badge tone="success" label="This device" /> : null}
                </Row>
                <T variant="small">
                  {`${s.client ? `${s.client} · ` : ''}${APP_LABEL[s.app]}${
                    s.ip_address ? ` · ${s.ip_address}` : ''
                  } · Last active ${formatDateTime(s.last_seen_at)}`}
                </T>
              </View>
              {s.current ? null : (
                <Button
                  label="Sign out"
                  accessibilityLabel={`Sign out ${deviceName(s)}`}
                  variant="ghost"
                  size="sm"
                  onPress={() => setPending(s)}
                />
              )}
            </View>
          ))}
        </PanelList>
      )}
      <ConfirmDialog
        open={pending !== null}
        title={dialog.title}
        detail={dialog.detail}
        confirmLabel={dialog.confirm}
        busy={revoke.isPending || others.isPending || everywhere.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending === 'everywhere') everywhere.mutate();
          else if (pending === 'others') others.mutate();
          else if (pending) revoke.mutate(pending.id);
        }}
      />
    </Card>
  );
}
