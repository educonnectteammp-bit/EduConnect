/** Sign-in, password reset request, and account settings (all roles). */
import { ApiClientError } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Device from 'expo-device';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, Switch, View } from 'react-native';
import {
  Badge,
  Button,
  Card,
  Divider,
  ErrorState,
  Field,
  ListRow,
  LoadingCards,
  Row,
  Screen,
  Segmented,
  StatusNote,
  T,
  useToast,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { config } from '@/lib/config';
import { errorMessage, formatDateTime, sentence } from '@/lib/format';
import * as push from '@/lib/push';
import { pushStatus, type PushStatus } from '@/lib/pushStatus';
import { useTheme, type ThemePreference } from '@/lib/theme';

// ------------------------------------------------------------------ sign in

export function signInError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.code === 'wrong_app') return error.message;
    if (error.status === 401) return 'Email or password is incorrect.';
    if (error.status === 429) return 'Too many attempts. Wait a few minutes and try again.';
    if (error.status === 403) return error.message;
  }
  return errorMessage(error);
}

export function SignInScreen() {
  const { signIn, notice } = useAuth();
  const { c } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (e) {
      setError(signInError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen edges={['top', 'bottom']}>
        <View style={{ gap: 6, marginTop: 32, marginBottom: 12 }}>
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 14,
              backgroundColor: c.primary,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <T variant="title" color={c['on-primary']}>
              E
            </T>
          </View>
          <T variant="title">EduConnect</T>
          <T variant="muted">For parents, students and teachers.</T>
        </View>
        {notice ? <StatusNote tone="warning" title={notice} /> : null}
        <Card>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="username"
            returnKeyType="next"
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
          {error ? <StatusNote tone="danger" icon="alert-circle" title={error} /> : null}
          <Button label="Sign in" busy={busy} onPress={() => void submit()} />
          <Button
            label="Forgot password?"
            variant="ghost"
            onPress={() => router.push('/forgot-password')}
          />
        </Card>
        <T variant="small" style={{ textAlign: 'center' }}>
          Administrators use the staff dashboard on the web.
        </T>
      </Screen>
    </KeyboardAvoidingView>
  );
}

export function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const request = useMutation({
    mutationFn: () => api().auth.forgotPassword(email.trim()),
    onSuccess: (r) => setSent(r.message),
  });
  return (
    <Screen edges={[]}>
      <T variant="muted">
        Enter the email you sign in with. If it belongs to an account, we send a link to choose a
        new password.
      </T>
      {sent ? (
        <StatusNote tone="success" icon="mail-outline" title="Check your email" detail={sent} />
      ) : (
        <Card>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
          />
          {request.error ? <StatusNote tone="danger" title={errorMessage(request.error)} /> : null}
          <Button
            label="Send reset link"
            busy={request.isPending}
            disabled={!email.includes('@')}
            onPress={() => request.mutate()}
          />
        </Card>
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ settings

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

export function SettingsScreen() {
  const { user, signOut } = useAuth();
  const { preference, setPreference } = useTheme();
  const toast = useToast();
  const pushState = usePushState();
  const [pushBusy, setPushBusy] = useState(false);
  const [signingOut, setSigningOut] = useState<'local' | 'global' | null>(null);

  const togglePush = async (on: boolean) => {
    setPushBusy(true);
    try {
      const result = await push.setOptedOut(api(), !on);
      pushState.setFailed(false);
      if (on && !result)
        toast('Notifications are blocked for EduConnect in phone settings.', 'info');
      else toast(on ? 'Push notifications turned on' : 'Push notifications turned off');
    } catch (e) {
      pushState.setFailed(true);
      toast(errorMessage(e), 'danger');
    } finally {
      setPushBusy(false);
      await pushState.evaluate();
    }
  };

  const out = async (scope: 'local' | 'global') => {
    setSigningOut(scope);
    try {
      await signOut(scope);
    } finally {
      setSigningOut(null);
    }
  };

  const s = pushState.status;
  return (
    <Screen edges={[]}>
      <Card title="Your account" icon="person-circle-outline">
        <T variant="heading">{user?.full_name}</T>
        <T variant="muted">{user?.email}</T>
        <Row style={{ gap: 8 }}>
          <Badge label={sentence((user?.role ?? '').toLowerCase())} tone="brand" />
          {user?.institution ? <Badge label={user.institution.name} /> : null}
        </Row>
      </Card>

      <Card title="Appearance" icon="contrast-outline">
        <Segmented<ThemePreference>
          label="Theme"
          value={preference}
          onChange={setPreference}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'system', label: 'Phone setting' },
          ]}
        />
        <T variant="small">{"Text size follows your phone's font size setting."}</T>
      </Card>

      <Card title="Push notifications" icon="notifications-outline">
        {!s ? (
          <LoadingCards label="Checking notifications" count={1} />
        ) : (
          <>
            <Row style={{ gap: 12, flexWrap: 'nowrap' }}>
              <View style={{ flex: 1 }}>
                <T variant="label">{s.title}</T>
                <T variant="small">{s.detail}</T>
              </View>
              {s.canToggle ? (
                <Switch
                  accessibilityLabel="Push notifications on this phone"
                  value={s.state === 'on'}
                  disabled={pushBusy}
                  onValueChange={(v) => void togglePush(v)}
                />
              ) : (
                <Badge label={s.state === 'denied' ? 'Blocked' : 'Unavailable'} tone="warning" />
              )}
            </Row>
            {pushState.devices.data?.devices.length ? (
              <>
                <Divider />
                <T variant="label">Phones getting notifications</T>
                {pushState.devices.data.devices.map((d) => (
                  <ListRow
                    key={d.id}
                    icon={
                      d.platform === 'ios' ? 'phone-portrait-outline' : 'phone-portrait-outline'
                    }
                    title={`${d.device_name ?? sentence(d.platform)}${d.this_device ? ' (this phone)' : ''}`}
                    subtitle={`Since ${formatDateTime(d.created_at)}${d.app_version ? ` · app ${d.app_version}` : ''}`}
                  />
                ))}
              </>
            ) : null}
          </>
        )}
      </Card>

      <Card title="Email and WhatsApp messages" icon="chatbubbles-outline">
        <T variant="muted">
          Choose which messages also come by email and WhatsApp on the web portal.
        </T>
        <Button
          label="Open message settings"
          variant="secondary"
          icon="open-outline"
          onPress={() => void WebBrowser.openBrowserAsync(`${config.portalUrl}/messages`)}
        />
      </Card>

      <Card title="Security" icon="shield-checkmark-outline">
        <ListRow
          title="Change password"
          icon="key-outline"
          onPress={() => router.push('/password')}
        />
        <ListRow
          title="Signed-in devices"
          icon="phone-portrait-outline"
          onPress={() => router.push('/sessions')}
        />
      </Card>

      <Button
        label="Sign out"
        variant="secondary"
        icon="log-out-outline"
        busy={signingOut === 'local'}
        onPress={() => void out('local')}
      />
      <Button
        label="Sign out on every device"
        variant="danger"
        icon="power-outline"
        busy={signingOut === 'global'}
        accessibilityHint="Ends your sessions on the web and on every phone"
        onPress={() => void out('global')}
      />
      <T variant="small" style={{ textAlign: 'center' }}>
        EduConnect mobile · connected to {config.apiBaseUrl.replace(/^https?:\/\//, '')}
      </T>
    </Screen>
  );
}

export function ChangePasswordScreen() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const mismatch = confirm.length > 0 && confirm !== next;
  const change = useMutation({
    mutationFn: () => api().auth.changePassword(current, next),
    onSuccess: (r) => {
      toast(r.message || 'Password changed');
      router.back();
    },
  });
  return (
    <Screen edges={[]}>
      <Card>
        <Field
          label="Current password"
          value={current}
          onChangeText={setCurrent}
          secureTextEntry
          autoComplete="current-password"
        />
        <Field
          label="New password"
          value={next}
          onChangeText={setNext}
          secureTextEntry
          autoComplete="new-password"
          hint="At least 10 characters, with a letter and a number."
        />
        <Field
          label="Repeat new password"
          value={confirm}
          onChangeText={setConfirm}
          secureTextEntry
          autoComplete="new-password"
          error={mismatch ? 'The passwords do not match.' : null}
        />
        {change.error ? (
          <StatusNote tone="danger" icon="alert-circle" title={errorMessage(change.error)} />
        ) : null}
        <Button
          label="Change password"
          busy={change.isPending}
          disabled={!current || next.length < 10 || mismatch || confirm !== next}
          onPress={() => change.mutate()}
        />
      </Card>
    </Screen>
  );
}

export function SessionsScreen() {
  const toast = useToast();
  const q = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: ({ signal }) => api().auth.sessions(signal),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api().auth.revokeSession(id),
    onSuccess: () => {
      toast('Signed out of that device');
      void q.refetch();
    },
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  const appName = { staff: 'Staff dashboard', portal: 'Web portal', mobile: 'Mobile app' } as const;
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isPending ? (
        <LoadingCards label="Loading signed-in devices" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <Card>
          {q.data.map((s) => (
            <ListRow
              key={s.id}
              icon={s.app === 'mobile' ? 'phone-portrait-outline' : 'desktop-outline'}
              title={`${appName[s.app]}${s.current ? ' (this phone)' : ''}`}
              subtitle={`Last active ${formatDateTime(s.last_seen_at)}${s.ip_address ? ` · ${s.ip_address}` : ''}`}
              right={
                s.current ? null : (
                  <Button
                    label="Sign out"
                    variant="ghost"
                    busy={revoke.isPending && revoke.variables === s.id}
                    onPress={() => revoke.mutate(s.id)}
                  />
                )
              }
            />
          ))}
        </Card>
      )}
    </Screen>
  );
}
