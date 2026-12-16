/** Welcome, role login, forgot password (6-digit code) and account settings (all roles). */
import { ApiClientError } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Device from 'expo-device';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, KeyboardAvoidingView, Platform, Switch, View } from 'react-native';
import { CodeBoxes, PasswordField, Steps, useSecondsLeft } from '@/components/authInputs';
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
import { accountStatusWord } from '@/lib/accountStatus';
import { ChooseClassCard } from '@/screens/chooseClass';
import { useAuth } from '@/lib/auth';
import { config } from '@/lib/config';
import { errorMessage, formatDateTime, sentence } from '@/lib/format';
import * as push from '@/lib/push';
import { pushStatus, type PushStatus } from '@/lib/pushStatus';
import { useTheme, type ThemePreference } from '@/lib/theme';
import {
  asLoginRole,
  countdown,
  LOGIN_ROLES,
  loginProblem,
  passwordProblem,
  ROLE_WORDS,
  secondsFromNow,
  type LoginRole,
} from '@/lib/signupForm';
import { EmailVerificationCard } from '@/screens/emailVerification';
import { LinkChildCard, LinkCodeCard } from '@/screens/signup';

// ------------------------------------------------------------------ sign in

export function signInError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.code === 'wrong_app') return error.message;
    if (error.status === 401) return 'The email, mobile number or password is incorrect.';
    if (error.code === 'phone_ambiguous') return error.message;
    if (error.status === 429) return 'Too many attempts. Wait a few minutes and try again.';
    if (error.status === 403) return error.message;
  }
  return errorMessage(error);
}

function Logo() {
  const { c } = useTheme();
  return (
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
  );
}

const ROLE_ICONS: Record<LoginRole, 'school-outline' | 'people-outline' | 'easel-outline'> = {
  student: 'school-outline',
  parent: 'people-outline',
  teacher: 'easel-outline',
};

/** First screen when signed out: "Welcome to EduConnect" and a card per role. */
export function WelcomeScreen() {
  const { notice } = useAuth();
  const { c } = useTheme();
  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ gap: 6, marginTop: 32, marginBottom: 12 }}>
        <Logo />
        <T variant="title">Welcome to EduConnect</T>
        <T variant="muted">Stay connected with your college, learning and academic progress.</T>
      </View>
      {notice ? <StatusNote tone="warning" title={notice} /> : null}
      {LOGIN_ROLES.map((role) => (
        <ListRow
          key={role}
          icon={ROLE_ICONS[role]}
          title={ROLE_WORDS[role].card}
          subtitle={ROLE_WORDS[role].hint}
          right={
            <T variant="label" color={c.brand[700]}>
              {ROLE_WORDS[role].login} ›
            </T>
          }
          onPress={() => router.push({ pathname: '/sign-in', params: { role } })}
        />
      ))}
    </Screen>
  );
}

export function SignInScreen() {
  const role = asLoginRole(useLocalSearchParams().role);
  // Signed out with no role chosen (app start, after logging out): the router lands
  // here, so show the role cards first.
  if (!role) return <Redirect href="/welcome" />;
  return <RoleSignIn role={role} />;
}

function RoleSignIn({ role }: { role: LoginRole }) {
  const { signIn, notice } = useAuth();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; code: string | null } | null>(null);
  const submit = async () => {
    const problem = loginProblem(login) ?? (password ? null : 'Enter your password.');
    if (problem) {
      setError({ text: problem, code: null });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(login.trim(), password);
    } catch (e) {
      setPassword('');
      setError({ text: signInError(e), code: e instanceof ApiClientError ? e.code : null });
    } finally {
      setBusy(false);
    }
  };
  const decision = error?.code ? DECISION_TITLES[error.code] : undefined;
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen edges={['bottom']}>
        <View style={{ gap: 6, marginTop: 8, marginBottom: 12 }}>
          <Logo />
          <T variant="title">{ROLE_WORDS[role].login}</T>
          <T variant="muted">{ROLE_WORDS[role].hint}</T>
        </View>
        {notice ? <StatusNote tone="warning" title={notice} /> : null}
        <Card>
          <Field
            label="Email or mobile number"
            value={login}
            onChangeText={setLogin}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            keyboardType="email-address"
            textContentType="username"
            returnKeyType="next"
          />
          <PasswordField
            label="Password"
            value={password}
            onChangeText={setPassword}
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
          {error ? (
            <StatusNote
              tone={decision ? (error.code === 'account_pending' ? 'info' : 'warning') : 'danger'}
              icon={decision ? 'time-outline' : 'alert-circle'}
              title={decision ?? error.text}
              detail={decision ? error.text : undefined}
            />
          ) : null}
          {error?.code === 'account_needs_info' ? (
            <Button
              label="Create account again"
              variant="secondary"
              onPress={() => router.push({ pathname: '/sign-up', params: { role } })}
            />
          ) : null}
          <Button label="Log in" busy={busy} onPress={() => void submit()} />
          <Button
            label="Forgot password?"
            variant="ghost"
            onPress={() => router.push('/forgot-password')}
          />
        </Card>
        <T variant="muted" style={{ textAlign: 'center' }}>
          New here?
        </T>
        <Button
          label="Create Account"
          variant="secondary"
          icon="person-add-outline"
          onPress={() => router.push({ pathname: '/sign-up', params: { role } })}
        />
        <Button
          label="Back to role selection"
          variant="ghost"
          icon="arrow-back-outline"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/welcome'))}
        />
      </Screen>
    </KeyboardAvoidingView>
  );
}

const DECISION_TITLES: Record<string, string> = {
  account_pending: 'Waiting for approval',
  account_rejected: 'Application not approved',
  account_needs_info: 'The college needs more information',
  account_disabled: 'Account turned off',
};

type ResetStage = 'account' | 'code' | 'password' | 'done';
const RESET_STEPS = ['Your account', 'Code', 'New password'];

/** Forgot password in four screens: account, emailed code, new password, done. */
export function ForgotPasswordScreen() {
  const [stage, setStage] = useState<ResetStage>('account');
  const [login, setLogin] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const secondsLeft = useSecondsLeft(resendAt);
  const send = useMutation({
    mutationFn: (_again: boolean) => api().auth.forgotPasswordCode(login.trim()),
    onSuccess: (r, again) => {
      setNotice(again ? 'We sent a new code. Use the newest email.' : r.message);
      setResendAt(secondsFromNow(60));
      setCode('');
      setCodeError(null);
      setStage('code');
    },
  });
  const check = useMutation({
    mutationFn: () => api().auth.checkResetCode(login.trim(), code),
    onSuccess: () => {
      setSubmitted(false);
      setStage('password');
    },
    onError: (e) => {
      setCode('');
      setCodeError(errorMessage(e));
    },
  });
  const save = useMutation({
    mutationFn: () => api().auth.resetPasswordWithCode(login.trim(), code, password),
    onSuccess: () => setStage('done'),
    onError: (e) => {
      if (e instanceof ApiClientError && e.fieldErrors.code) {
        setCodeError(e.fieldErrors.code.join(' '));
        setCode('');
        setStage('code');
      }
    },
  });
  const loginError = loginProblem(login);
  const passwordError = passwordProblem(password);
  const confirmError = confirm === password ? null : 'The passwords do not match.';

  if (stage === 'done') {
    return (
      <Screen edges={[]}>
        <StatusNote
          tone="success"
          icon="checkmark-circle-outline"
          title="Password updated"
          detail="Your password has been updated successfully."
        />
        <Button label="Back to Login" onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen edges={[]}>
        <Steps steps={RESET_STEPS} current={stage === 'account' ? 0 : stage === 'code' ? 1 : 2} />
        {stage === 'account' ? (
          <>
            <T variant="muted">
              Enter the email or mobile number you log in with. We will email you a 6-digit code.
            </T>
            <Card>
              <Field
                label="Email or mobile number"
                value={login}
                onChangeText={setLogin}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                autoComplete="username"
                error={submitted ? loginError : null}
              />
              {send.error ? <StatusNote tone="danger" title={errorMessage(send.error)} /> : null}
              <Button
                label="Send code"
                busy={send.isPending}
                onPress={() => {
                  setSubmitted(true);
                  if (!loginError) send.mutate(false);
                }}
              />
            </Card>
          </>
        ) : stage === 'code' ? (
          <Card>
            {notice ? <StatusNote tone="success" icon="mail-outline" title={notice} /> : null}
            <CodeBoxes
              value={code}
              onChange={(v) => {
                setCode(v);
                setCodeError(null);
              }}
              error={codeError}
            />
            <Button
              label="Continue"
              busy={check.isPending}
              disabled={code.length !== 6}
              onPress={() => check.mutate()}
            />
            <Button
              label={
                secondsLeft > 0 ? `Send a new code in ${countdown(secondsLeft)}` : 'Send a new code'
              }
              variant="ghost"
              busy={send.isPending}
              disabled={secondsLeft > 0}
              onPress={() => send.mutate(true)}
            />
            <Button
              label="Change email or number"
              variant="ghost"
              onPress={() => setStage('account')}
            />
          </Card>
        ) : (
          <Card>
            <T variant="heading">Choose a new password</T>
            <PasswordField
              label="New password"
              value={password}
              onChangeText={setPassword}
              autoComplete="new-password"
              textContentType="newPassword"
              hint="At least 10 characters, with a letter and a number."
              showStrength
              error={submitted ? passwordError : null}
            />
            <PasswordField
              label="Confirm new password"
              value={confirm}
              onChangeText={setConfirm}
              autoComplete="new-password"
              textContentType="newPassword"
              error={submitted ? confirmError : null}
            />
            {save.error &&
            !(save.error instanceof ApiClientError && save.error.fieldErrors.code) ? (
              <StatusNote tone="danger" title={errorMessage(save.error)} />
            ) : null}
            <Button
              label="Save new password"
              busy={save.isPending}
              onPress={() => {
                setSubmitted(true);
                if (!passwordError && !confirmError) save.mutate();
              }}
            />
          </Card>
        )}
      </Screen>
    </KeyboardAvoidingView>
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
        {user ? <T variant="small">Account status: {accountStatusWord(user.status)}</T> : null}
      </Card>

      <EmailVerificationCard />

      <ChooseClassCard showEnrolled />
      {user?.role === 'STUDENT' && !user.limited ? <LinkCodeCard /> : null}
      {user?.role === 'PARENT' ? <LinkChildCard /> : null}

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
  const others = useMutation({
    mutationFn: () => api().auth.signOutOthers(),
    onSuccess: ({ sessions }) => {
      toast(
        sessions === 1 ? 'One other device signed out' : `${sessions} other devices signed out`,
      );
      void q.refetch();
    },
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  const confirmOthers = () =>
    Alert.alert(
      'Sign out all other devices?',
      'Every device except this phone must sign in again. You stay signed in here.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out others', style: 'destructive', onPress: () => others.mutate() },
      ],
    );
  const appName = { staff: 'Staff dashboard', portal: 'Web portal', mobile: 'Mobile app' } as const;
  const icon = (s: { app: string; device_type?: string }) =>
    s.device_type === 'phone' || s.device_type === 'tablet' || s.app === 'mobile'
      ? 'phone-portrait-outline'
      : 'desktop-outline';
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isPending ? (
        <LoadingCards label="Loading signed-in devices" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <Card>
            {q.data.map((s) => (
              <ListRow
                key={s.id}
                icon={icon(s)}
                title={`${s.device_name ?? appName[s.app]}${s.current ? ' (this phone)' : ''}`}
                subtitle={`${s.client ?? appName[s.app]} · Last active ${formatDateTime(s.last_seen_at)}${s.ip_address ? ` · ${s.ip_address}` : ''}`}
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
          {q.data.some((s) => !s.current) ? (
            <Button
              label="Sign out all other devices"
              variant="secondary"
              icon="log-out-outline"
              busy={others.isPending}
              onPress={confirmOthers}
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}
