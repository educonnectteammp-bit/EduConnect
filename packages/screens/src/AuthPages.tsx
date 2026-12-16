import { ApiClientError, type SignupRole } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  AuthShell,
  Button,
  buttonStyles,
  CheckboxField,
  CodeInput,
  PasswordField,
  Steps,
  TextField,
  type BrandProps,
} from '@educonnect/ui';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useSecondsLeft } from './authHooks';
import { errorMessage, safeNextPath, sessionEndMessage } from './format';
import { passwordProblem } from './password';
import { asSignupRole, countdown, loginProblem, ROLE_WORDS, SIGNUP_ROLES } from './signupForm';

const linkClass = 'font-medium text-brand-700 hover:underline';
const textButton =
  'text-sm font-medium text-brand-700 hover:underline disabled:text-ink-faint disabled:no-underline';

export interface AuthScreenProps {
  brand: BrandProps;
}

export interface LoginPageProps extends AuthScreenProps {
  /** Who signs in here when no role is chosen, e.g. "Administrators and teachers". */
  audience: string;
  /** Show "New here? Create Account" linking to the self sign-up page (ADR-055). */
  signUpPath?: string;
  /** Roles that create their own account in this app (the link keeps the chosen role). */
  signUpRoles?: SignupRole[];
  /**
   * Open on "Welcome to EduConnect" with a card per role (A-165). A role whose login
   * lives in another app gets its address here (the portal's Teacher card).
   */
  roleChoice?: { externalLogins?: Partial<Record<SignupRole, string>> };
  /** Where "Back to role selection" goes when the role cards live in another app. */
  welcomeUrl?: string;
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

const ROLE_ICONS: Record<SignupRole, string> = {
  student:
    'M12 3 1 9l11 6 9-4.9V17h2V9L12 3Zm-7 9.2V16c0 1.7 3.1 4 7 4s7-2.3 7-4v-3.8l-7 3.8-7-3.8Z',
  parent:
    'M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13Zm8 0c-.3 0-.6 0-1 .1a4.2 4.2 0 0 1 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5Z',
  teacher:
    'M20 3H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h6l-2 4h2l2-4 2 4h2l-2-4h6a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1Zm-1 12H5V5h14Z',
};

function WelcomeCards({
  brand,
  next,
  externalLogins = {},
}: AuthScreenProps & {
  next: string | null;
  externalLogins?: Partial<Record<SignupRole, string>>;
}) {
  return (
    <AuthShell
      brand={brand}
      title="Welcome to EduConnect"
      description="Stay connected with your college, learning and academic progress."
    >
      <ul className="flex flex-col gap-3" aria-label="Who are you?">
        {SIGNUP_ROLES.map((role) => {
          const words = ROLE_WORDS[role];
          const external = externalLogins[role];
          const query = new URLSearchParams({ role });
          if (next && !external) query.set('next', next);
          const target = external ?? `/login?${query.toString()}`;
          const inner = (
            <>
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                <svg viewBox="0 0 24 24" className="size-6" fill="currentColor" aria-hidden="true">
                  <path d={ROLE_ICONS[role]} />
                </svg>
              </span>
              <span className="flex flex-1 flex-col">
                <span className="text-base font-semibold text-ink">{words.card}</span>
                <span className="text-sm text-brand-700">{words.login} →</span>
              </span>
            </>
          );
          const cardClass =
            'flex items-center gap-4 rounded-card border border-line bg-surface p-4 hover:border-gold-500 hover:bg-subtle focus-visible:border-brand-600';
          return (
            <li key={role}>
              {external ? (
                <a href={target} className={cardClass}>
                  {inner}
                </a>
              ) : (
                <Link to={target} className={cardClass}>
                  {inner}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </AuthShell>
  );
}

export function LoginPage({
  brand,
  audience,
  signUpPath,
  signUpRoles,
  roleChoice,
  welcomeUrl,
}: LoginPageProps) {
  const { status, signIn, endReason } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const role = asSignupRole(params.get('role'));

  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [touched, setTouched] = useState({ login: false, password: false });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [failureCode, setFailureCode] = useState<string | null>(null);

  if (status === 'signed_in' && !busy) return <Navigate to={next} replace />;
  if (roleChoice && !role) {
    return (
      <WelcomeCards
        brand={brand}
        next={params.get('next')}
        externalLogins={roleChoice.externalLogins}
      />
    );
  }

  const errors = {
    login: loginProblem(login),
    password: password ? null : 'Enter your password.',
  };
  const show = (field: keyof typeof errors) => (touched[field] || submitted ? errors[field] : null);
  const notice = sessionEndMessage(endReason);
  const canSignUp = signUpPath && (!role || !signUpRoles || signUpRoles.includes(role));
  const roleQuery = role ? `?role=${role}` : '';

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setFailure(null);
    if (errors.login || errors.password) return;
    setBusy(true);
    try {
      await signIn(login.trim(), password, { remember });
      navigate(next, { replace: true });
    } catch (error) {
      // The box is emptied for the next try; the server's message is the only error shown.
      setPassword('');
      setSubmitted(false);
      setTouched((t) => ({ ...t, password: false }));
      setFailure(errorMessage(error));
      setFailureCode(error instanceof ApiClientError ? error.code : null);
      setBusy(false);
    }
  }

  return (
    <AuthShell
      brand={brand}
      title={role ? ROLE_WORDS[role].login : 'Log in'}
      description={role ? ROLE_WORDS[role].description : audience}
      footer={
        <div className="flex flex-col items-center gap-3">
          {canSignUp ? (
            <span>
              New here?{' '}
              <Link to={`${signUpPath}${roleQuery}`} className={linkClass}>
                Create Account
              </Link>
            </span>
          ) : null}
          {roleChoice ? (
            <Link to="/login" className={linkClass}>
              ← Back to role selection
            </Link>
          ) : role && welcomeUrl ? (
            <a href={welcomeUrl} className={linkClass}>
              ← Back to role selection
            </a>
          ) : null}
        </div>
      }
    >
      {failure && failureCode && DECISION_TITLES[failureCode] ? (
        <Alert
          tone={
            failureCode === 'account_pending' || failureCode === 'email_not_confirmed'
              ? 'info'
              : 'warning'
          }
          title={DECISION_TITLES[failureCode]}
          className="mb-5"
          action={
            failureCode === 'account_needs_info' && signUpPath ? (
              <Link to={`${signUpPath}${roleQuery}`} className={linkClass}>
                Create account again
              </Link>
            ) : undefined
          }
        >
          {failure}
        </Alert>
      ) : failure ? (
        <Alert tone="danger" title="Could not log in" className="mb-5">
          {failure}
        </Alert>
      ) : notice ? (
        <Alert tone="info" className="mb-5">
          {notice}
        </Alert>
      ) : null}
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField
          label="Email or mobile number"
          type="text"
          name="username"
          autoComplete="username"
          inputMode="email"
          autoFocus
          value={login}
          onChange={(event) => setLogin(event.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, login: !!login.trim() || t.login }))}
          error={show('login')}
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, password: !!password || t.password }))}
          error={show('password')}
          labelAction={
            <Link to={`/forgot-password${roleQuery}`} className={`text-sm ${linkClass}`}>
              Forgot password?
            </Link>
          }
        />
        <CheckboxField
          label="Remember me"
          hint="Untick on a shared computer: you are logged out when the browser closes."
          checked={remember}
          onChange={(event) => setRemember(event.target.checked)}
        />
        <Button type="submit" loading={busy} className="mt-2 h-11 w-full">
          Log in
        </Button>
      </form>
    </AuthShell>
  );
}

type ResetStage = 'account' | 'code' | 'password' | 'done';
const RESET_STEPS = ['Your account', 'Code', 'New password'];

export function ForgotPasswordPage({ brand }: AuthScreenProps) {
  const { api } = useAuth();
  const [params] = useSearchParams();
  const role = asSignupRole(params.get('role'));
  const loginPath = role ? `/login?role=${role}` : '/login';
  const [stage, setStage] = useState<ResetStage>('account');
  const [login, setLogin] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const secondsLeft = useSecondsLeft(resendAt);

  const loginError = loginProblem(login);
  const passwordError = passwordProblem(password);
  const confirmError = confirm === password ? null : 'The passwords do not match.';

  async function sendCode(again = false) {
    setBusy(true);
    setFailure(null);
    try {
      const answer = await api.auth.forgotPasswordCode(login.trim());
      setNotice(again ? 'We sent a new code. Use the newest email.' : answer.message);
      setResendAt(Date.now() + 60_000);
      setCode('');
      setFieldError(null);
      setStage('code');
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function onAccount(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (loginError) return;
    await sendCode();
  }

  async function onCode(event: FormEvent) {
    event.preventDefault();
    if (code.length !== 6) {
      setFieldError('Enter the 6 digits from the email.');
      return;
    }
    setBusy(true);
    setFieldError(null);
    try {
      await api.auth.checkResetCode(login.trim(), code);
      setSubmitted(false);
      setStage('password');
    } catch (error) {
      setCode('');
      setFieldError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function onPassword(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setFailure(null);
    if (passwordError || confirmError) return;
    setBusy(true);
    try {
      await api.auth.resetPasswordWithCode(login.trim(), code, password);
      setStage('done');
    } catch (error) {
      if (error instanceof ApiClientError && error.fieldErrors.code) {
        setFieldError(error.fieldErrors.code.join(' '));
        setCode('');
        setStage('code');
      } else {
        setFailure(errorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link to={loginPath} className={linkClass}>
      Back to Login
    </Link>
  );

  if (stage === 'done') {
    return (
      <AuthShell brand={brand} title="Password updated">
        <Alert tone="success" title="All done">
          Your password has been updated successfully.
        </Alert>
        <Link to={loginPath} className={`${buttonStyles()} mt-5 h-11 w-full`}>
          Back to Login
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      brand={brand}
      title={
        stage === 'password'
          ? 'Choose a new password'
          : stage === 'code'
            ? 'Enter the code'
            : 'Forgot password?'
      }
      description={
        stage === 'account'
          ? 'Enter the email or mobile number you log in with. We will email you a 6-digit code.'
          : undefined
      }
      footer={back}
    >
      <Steps steps={RESET_STEPS} current={stage === 'account' ? 0 : stage === 'code' ? 1 : 2} />
      {failure ? (
        <Alert tone="danger" className="mb-4">
          {failure}
        </Alert>
      ) : null}
      {stage === 'account' ? (
        <form noValidate onSubmit={onAccount} className="flex flex-col gap-4">
          <TextField
            label="Email or mobile number"
            type="text"
            name="username"
            autoComplete="username"
            inputMode="email"
            autoFocus
            value={login}
            onChange={(event) => setLogin(event.target.value)}
            error={submitted ? loginError : null}
          />
          <Button type="submit" loading={busy} className="mt-2 h-11 w-full">
            Send code
          </Button>
        </form>
      ) : stage === 'code' ? (
        <>
          {notice ? (
            <Alert tone="success" className="mb-4">
              {notice}
            </Alert>
          ) : null}
          <form noValidate onSubmit={onCode} className="flex flex-col gap-4">
            <CodeInput
              label="Code from the email"
              value={code}
              onChange={(value) => {
                setCode(value);
                setFieldError(null);
              }}
              error={fieldError}
              autoFocus
            />
            <Button type="submit" loading={busy} className="h-11 w-full">
              Continue
            </Button>
          </form>
          <div className="mt-4 flex flex-wrap justify-between gap-2">
            <button
              type="button"
              className={textButton}
              disabled={busy || secondsLeft > 0}
              onClick={() => sendCode(true)}
            >
              {secondsLeft > 0 ? `Send a new code in ${countdown(secondsLeft)}` : 'Send a new code'}
            </button>
            <button type="button" className={textButton} onClick={() => setStage('account')}>
              Change email or number
            </button>
          </div>
        </>
      ) : (
        <form noValidate onSubmit={onPassword} className="flex flex-col gap-4">
          <PasswordField
            label="New password"
            name="new-password"
            autoComplete="new-password"
            autoFocus
            showStrength
            hint="At least 10 characters, with a letter and a number."
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            error={submitted ? passwordError : null}
          />
          <PasswordField
            label="Confirm new password"
            name="confirm-password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            error={submitted ? confirmError : null}
          />
          <Button type="submit" loading={busy} className="mt-2 h-11 w-full">
            Save new password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage({ brand }: AuthScreenProps) {
  const { api } = useAuth();
  const [params] = useSearchParams();
  const tokenHash = params.get('token_hash');

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState({ password: false, confirm: false });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<{ message: string; expired: boolean } | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string[]>>({});

  const errors = {
    password: serverErrors.new_password?.join(' ') ?? passwordProblem(password),
    confirm: confirm === password ? null : 'The passwords do not match.',
  };
  const show = (field: keyof typeof errors) => (touched[field] || submitted ? errors[field] : null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setFailure(null);
    if (!tokenHash || errors.password || errors.confirm) return;
    setBusy(true);
    try {
      await api.auth.resetPassword(tokenHash, password);
      setDone(true);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 422) {
        setServerErrors(error.fieldErrors);
      } else {
        setFailure({
          message: errorMessage(error),
          expired: error instanceof ApiClientError && error.code === 'invalid_reset_token',
        });
      }
    } finally {
      setBusy(false);
    }
  }

  const requestAgain = (
    <Link to="/forgot-password" className={buttonStyles({ variant: 'secondary' })}>
      Request a new link
    </Link>
  );

  return (
    <AuthShell
      brand={brand}
      title="Choose a new password"
      footer={
        <Link to="/login" className={linkClass}>
          Back to sign in
        </Link>
      }
    >
      {!tokenHash ? (
        <Alert tone="warning" title="This reset link is incomplete" action={requestAgain}>
          Open the link from your most recent reset email, or request a new one.
        </Alert>
      ) : done ? (
        <Alert
          tone="success"
          title="Password changed"
          action={
            <Link to="/login" className={buttonStyles()}>
              Sign in
            </Link>
          }
        >
          Your password was updated and other devices were signed out.
        </Alert>
      ) : (
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          {failure ? (
            <Alert tone="danger" action={failure.expired ? requestAgain : undefined}>
              {failure.message}
            </Alert>
          ) : null}
          <TextField
            label="New password"
            type="password"
            name="new-password"
            autoComplete="new-password"
            autoFocus
            hint="At least 10 characters, with a letter and a number."
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setServerErrors({});
            }}
            onBlur={() => setTouched((t) => ({ ...t, password: !!password || t.password }))}
            error={show('password')}
          />
          <TextField
            label="Confirm new password"
            type="password"
            name="confirm-password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
            error={show('confirm')}
          />
          <Button type="submit" loading={busy} className="mt-2 h-11 w-full">
            Save new password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
