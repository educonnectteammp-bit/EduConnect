import { ApiClientError } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { Alert, AuthShell, Button, buttonStyles, TextField, type BrandProps } from '@educonnect/ui';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { errorMessage, safeNextPath, sessionEndMessage } from './format';
import { passwordProblem } from './password';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function emailProblem(value: string): string | null {
  if (!value.trim()) return 'Enter your email address.';
  if (!EMAIL_PATTERN.test(value.trim())) return 'Enter an email address like name@college.edu.';
  return null;
}

const linkClass = 'font-medium text-brand-700 hover:underline';

export interface AuthScreenProps {
  brand: BrandProps;
}

export interface LoginPageProps extends AuthScreenProps {
  /** Who signs in here, e.g. "Administrators and teachers". */
  audience: string;
}

export function LoginPage({ brand, audience }: LoginPageProps) {
  const { status, signIn, endReason } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState({ email: false, password: false });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (status === 'signed_in' && !busy) return <Navigate to={next} replace />;

  const errors = {
    email: emailProblem(email),
    password: password ? null : 'Enter your password.',
  };
  const show = (field: keyof typeof errors) => (touched[field] || submitted ? errors[field] : null);
  const notice = sessionEndMessage(endReason);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setFailure(null);
    if (errors.email || errors.password) return;
    setBusy(true);
    try {
      await signIn(email.trim(), password);
      navigate(next, { replace: true });
    } catch (error) {
      setPassword('');
      setFailure(errorMessage(error));
      setBusy(false);
    }
  }

  return (
    <AuthShell brand={brand} title="Sign in" description={audience}>
      {failure ? (
        <Alert tone="danger" title="Sign-in failed" className="mb-5">
          {failure}
        </Alert>
      ) : notice ? (
        <Alert tone="info" className="mb-5">
          {notice}
        </Alert>
      ) : null}
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          autoFocus
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, email: true }))}
          error={show('email')}
        />
        <TextField
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, password: !!password || t.password }))}
          error={show('password')}
          labelAction={
            <Link to="/forgot-password" className={`text-sm ${linkClass}`}>
              Forgot password?
            </Link>
          }
        />
        <Button type="submit" loading={busy} className="mt-2 h-11 w-full">
          Sign in
        </Button>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage({ brand }: AuthScreenProps) {
  const { api } = useAuth();
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const problem = emailProblem(email);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setFailure(null);
    if (problem) return;
    setBusy(true);
    try {
      await api.auth.forgotPassword(email.trim());
      setSentTo(email.trim());
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      brand={brand}
      title="Reset your password"
      description="We'll email you a link to choose a new password."
      footer={
        <Link to="/login" className={linkClass}>
          Back to sign in
        </Link>
      }
    >
      {sentTo ? (
        <Alert tone="success" title="Check your email">
          If an EduConnect account uses {sentTo}, a reset link is on its way. The link works once
          and expires soon.
        </Alert>
      ) : (
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          {failure ? <Alert tone="danger">{failure}</Alert> : null}
          <TextField
            label="Email"
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            onBlur={() => setTouched(true)}
            error={touched || submitted ? problem : null}
          />
          <Button type="submit" loading={busy} className="mt-2 h-11 w-full">
            Send reset link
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
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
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
