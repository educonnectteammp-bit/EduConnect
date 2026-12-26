/** Welcome, role login and forgot password (6-digit code), as on the website. */
import { ApiClientError } from '@educonnect/api-client';
import { shadows } from '@educonnect/ui/tokens';
import { useMutation } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { AuthFrame } from '@/components/AuthFrame';
import { CodeBoxes, PasswordField, Steps, useSecondsLeft } from '@/components/authInputs';
import { Icon } from '@/components/Icon';
import {
  Button,
  Callout,
  Field,
  IconTile,
  Row,
  T,
  TextLink,
  type IconName,
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/format';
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
import { useTheme } from '@/lib/theme';

function signInError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.code === 'wrong_app') return error.message;
    if (error.status === 401) return 'The email, mobile number or password is incorrect.';
    if (error.code === 'phone_ambiguous') return error.message;
    if (error.status === 429) return 'Too many attempts. Wait a few minutes and try again.';
    if (error.status === 403) return error.message;
  }
  return errorMessage(error);
}

const ROLE_LOOK: Record<LoginRole, { icon: IconName; tone: Tone }> = {
  student: { icon: 'graduation-cap', tone: 'brand' },
  parent: { icon: 'users-round', tone: 'accent' },
  teacher: { icon: 'presentation', tone: 'info' },
};

function RoleCard({ role }: { role: LoginRole }) {
  const { c, radius } = useTheme();
  const words = ROLE_WORDS[role];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${words.card}. ${words.login}`}
      onPress={() => router.push({ pathname: '/sign-in', params: { role } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        padding: 16,
        borderWidth: 1,
        borderRadius: radius.card,
        borderColor: pressed ? c.brand[500] : c.line,
        backgroundColor: pressed ? c.brand[50] : c.surface,
        boxShadow: shadows.card,
      })}
    >
      <IconTile {...ROLE_LOOK[role]} size={48} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T style={{ fontSize: 16, lineHeight: 24, fontWeight: '600' }}>{words.card}</T>
        <T variant="muted" color={c.brand[700]}>
          {words.login}
        </T>
      </View>
      <Icon name="chevron-right" size={20} color={c['ink-faint']} />
    </Pressable>
  );
}

/** First screen when signed out: "Welcome to EduConnect" and a card per role. */
export function WelcomeScreen() {
  const { notice } = useAuth();
  return (
    <AuthFrame
      title="Welcome to EduConnect"
      description="Stay connected with your college, learning and academic progress."
    >
      {notice ? <Callout detail={notice} /> : null}
      <View style={{ gap: 12 }}>
        {LOGIN_ROLES.map((role) => (
          <RoleCard key={role} role={role} />
        ))}
      </View>
    </AuthFrame>
  );
}

export function SignInScreen() {
  const role = asLoginRole(useLocalSearchParams().role);
  // Reached with no role chosen: show the role cards right here. A redirect left the page
  // blank when the app started on it (expo-router 58.1, Android 1.2.0).
  return role ? <RoleSignIn role={role} /> : <WelcomeScreen />;
}

function RoleSignIn({ role }: { role: LoginRole }) {
  const { signIn, notice } = useAuth();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<{ text: string; code: string | null } | null>(null);
  const loginError = loginProblem(login);
  const passwordError = password ? null : 'Enter your password.';
  const submit = async () => {
    setSubmitted(true);
    setError(null);
    if (loginError || passwordError) return;
    setBusy(true);
    try {
      await signIn(login.trim(), password);
    } catch (e) {
      // The box is emptied for the next try; the server's message is the only error shown.
      setPassword('');
      setSubmitted(false);
      setError({ text: signInError(e), code: e instanceof ApiClientError ? e.code : null });
    } finally {
      setBusy(false);
    }
  };
  const signUp = () => router.push({ pathname: '/sign-up', params: { role } });
  const decision = error?.code ? DECISION_TITLES[error.code] : undefined;
  return (
    <AuthFrame
      title={ROLE_WORDS[role].login}
      description={ROLE_WORDS[role].hint}
      footer={
        <>
          <Row style={{ gap: 5, minHeight: 40 }}>
            <T variant="muted">New here?</T>
            <TextLink tight label="Create Account" onPress={signUp} />
          </Row>
          <TextLink
            label="← Back to role selection"
            accessibilityLabel="Back to role selection"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/welcome'))}
          />
        </>
      }
    >
      {error && decision ? (
        <Callout
          tone={
            error.code === 'account_pending' || error.code === 'email_not_confirmed'
              ? 'info'
              : 'warning'
          }
          title={decision}
        >
          <T variant="muted" accessibilityLiveRegion="polite">
            {error.text}
          </T>
          {error.code === 'account_needs_info' ? (
            <TextLink label="Create account again" onPress={signUp} />
          ) : null}
        </Callout>
      ) : error ? (
        <Callout tone="danger" title="Could not log in" detail={error.text} />
      ) : notice ? (
        <Callout detail={notice} />
      ) : null}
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
        error={submitted ? loginError : null}
      />
      <PasswordField
        label="Password"
        labelAction={
          <TextLink
            tight
            label="Forgot password?"
            onPress={() => router.push({ pathname: '/forgot-password', params: { role } })}
          />
        }
        value={password}
        onChangeText={setPassword}
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
        error={submitted ? passwordError : null}
      />
      <Button label="Log in" block busy={busy} onPress={() => void submit()} />
    </AuthFrame>
  );
}

/** Sign-in refusals that are not failures: the account exists but waits on the college. */
const DECISION_TITLES: Record<string, string> = {
  account_pending: 'Waiting for approval',
  account_rejected: 'Application not approved',
  account_needs_info: 'The college needs more information',
  account_disabled: 'Account turned off',
  // Only when the sign-in service refuses unverified emails (register A-176).
  email_not_confirmed: 'Verify your email first',
};

type ResetStage = 'account' | 'code' | 'password' | 'done';
const RESET_STEPS = ['Your account', 'Code', 'New password'];
const RESET_TITLE: Record<ResetStage, string> = {
  account: 'Forgot password?',
  code: 'Enter the code',
  password: 'Choose a new password',
  done: 'Password updated',
};

/** Forgot password in four screens: account, emailed code, new password, done. */
export function ForgotPasswordScreen() {
  const role = asLoginRole(useLocalSearchParams().role);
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
  const toLogin = () =>
    router.canGoBack()
      ? router.back()
      : router.replace(role ? { pathname: '/sign-in', params: { role } } : '/welcome');

  if (stage === 'done') {
    return (
      <AuthFrame title={RESET_TITLE.done}>
        <Callout
          tone="success"
          title="All done"
          detail="Your password has been updated successfully."
        />
        <Button label="Back to Login" block onPress={toLogin} />
      </AuthFrame>
    );
  }

  return (
    <AuthFrame
      title={RESET_TITLE[stage]}
      description={
        stage === 'account'
          ? 'Enter the email or mobile number you log in with. We will email you a 6-digit code.'
          : undefined
      }
      footer={<TextLink label="Back to Login" onPress={toLogin} />}
    >
      <Steps steps={RESET_STEPS} current={stage === 'account' ? 0 : stage === 'code' ? 1 : 2} />
      {stage === 'account' ? (
        <>
          {send.error ? <Callout tone="danger" detail={errorMessage(send.error)} /> : null}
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
          <Button
            label="Send code"
            block
            busy={send.isPending}
            onPress={() => {
              setSubmitted(true);
              if (!loginError) send.mutate(false);
            }}
          />
        </>
      ) : stage === 'code' ? (
        <>
          {notice ? <Callout tone="success" detail={notice} /> : null}
          {send.error ? <Callout tone="danger" detail={errorMessage(send.error)} /> : null}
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
            block
            busy={check.isPending}
            onPress={() => {
              if (code.length === 6) check.mutate();
              else setCodeError('Enter all 6 digits.');
            }}
          />
          <Row style={{ justifyContent: 'space-between', columnGap: 16 }}>
            <TextLink
              label={
                secondsLeft > 0 ? `Send a new code in ${countdown(secondsLeft)}` : 'Send a new code'
              }
              disabled={secondsLeft > 0 || send.isPending}
              onPress={() => send.mutate(true)}
            />
            <TextLink label="Change email or number" onPress={() => setStage('account')} />
          </Row>
        </>
      ) : (
        <>
          {save.error && !(save.error instanceof ApiClientError && save.error.fieldErrors.code) ? (
            <Callout tone="danger" detail={errorMessage(save.error)} />
          ) : null}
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
          <Button
            label="Save new password"
            block
            busy={save.isPending}
            onPress={() => {
              setSubmitted(true);
              if (!passwordError && !confirmError) save.mutate();
            }}
          />
        </>
      )}
    </AuthFrame>
  );
}
