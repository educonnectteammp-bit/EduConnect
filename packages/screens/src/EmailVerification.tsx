import type { EmailLinkResult } from '@educonnect/api-client';
import { ApiClientError } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  AuthShell,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  PasswordField,
  Spinner,
  TextField,
  type BrandProps,
  ErrorState,
  SkeletonText,
  EmailText,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, MailWarning, MailCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { emailStatusQueryKey } from './accountState';
import { errorMessage, formatDateTime } from './format';
import { aloneLinkClass } from './links';

/**
 * Account Settings → Email Verification. The status comes from the sign-in service
 * (Supabase Auth) through the API; this screen can only ask for a link, never mark the
 * email verified itself. It refreshes when the window gets focus again (the link was
 * opened in another tab or on the phone) and every 20 s after a link was sent.
 */
export function EmailVerificationCard({ className }: { className?: string }) {
  const { api, reload } = useAuth();
  const queryClient = useQueryClient();
  const [sent, setSent] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const status = useQuery({
    queryKey: emailStatusQueryKey,
    queryFn: ({ signal }) => api.auth.emailStatus(signal),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      sent && query.state.data && !query.state.data.verified ? 20_000 : false,
  });
  const verified = status.data?.verified ?? false;
  const wasVerified = useRef<boolean | null>(null);
  const [justVerified, setJustVerified] = useState(false);
  useEffect(() => {
    if (!status.data) return;
    if (wasVerified.current === false && status.data.verified) {
      setJustVerified(true);
      void reload();
    }
    wasVerified.current = status.data.verified;
  }, [status.data, reload]);

  const send = useMutation({
    mutationFn: () => api.auth.sendVerification(),
    onSuccess: (answer) => setSent(answer.message),
  });
  const cancel = useMutation({
    mutationFn: () => api.auth.cancelEmailChange(),
    onSuccess: (data) => queryClient.setQueryData(emailStatusQueryKey, data),
  });

  return (
    <Card className={className}>
      <CardHeader
        icon={MailCheck}
        tone="success"
        title="Email Verification"
        description="Verified emails get college updates and account notices reliably."
        actions={
          status.data ? (
            verified ? (
              <Badge tone="success" dot>
                Verified
              </Badge>
            ) : (
              <Badge tone="warning" dot>
                Not verified
              </Badge>
            )
          ) : null
        }
      />
      <CardBody className="flex flex-col gap-4">
        {status.isPending ? (
          <SkeletonText lines={2} />
        ) : status.isError ? (
          <ErrorState
            compact
            message={errorMessage(status.error)}
            onRetry={() => void status.refetch()}
          />
        ) : (
          <>
            <p className="text-sm">
              Registered email:{' '}
              <strong>
                <EmailText text={status.data.email} />
              </strong>
            </p>
            {verified ? (
              <div className="flex items-start gap-2 text-sm text-success">
                <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  {justVerified
                    ? 'Your email address has been verified successfully!'
                    : `Verified on ${formatDateTime(status.data.verified_at)}.`}
                </span>
              </div>
            ) : (
              <>
                <div className="flex items-start gap-2 text-sm">
                  <MailWarning className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                  <div>
                    <p className="font-medium">Your email address is not verified.</p>
                    <p className="text-ink-muted">
                      Verify your email to help ensure you receive important college updates and
                      account notifications.
                    </p>
                  </div>
                </div>
                {sent ? <Alert tone="success">{sent}</Alert> : null}
                {send.isError ? <Alert tone="danger">{errorMessage(send.error)}</Alert> : null}
                <div>
                  <Button loading={send.isPending} onClick={() => send.mutate()}>
                    {sent ? 'Send the link again' : 'Verify Email'}
                  </Button>
                </div>
              </>
            )}
            {status.data.pending_email ? (
              <Alert
                tone="info"
                title="New email waiting for confirmation"
                action={
                  <button
                    type="button"
                    className={aloneLinkClass}
                    onClick={() => cancel.mutate()}
                    disabled={cancel.isPending}
                  >
                    Keep my current email
                  </button>
                }
              >
                Open the link we sent to{' '}
                <strong>
                  <EmailText text={status.data.pending_email} />
                </strong>
                . Until then you keep logging in with <EmailText text={status.data.email} />.
              </Alert>
            ) : changing ? (
              <ChangeEmailForm onDone={() => setChanging(false)} />
            ) : (
              <div>
                <button type="button" className={aloneLinkClass} onClick={() => setChanging(true)}>
                  Change email address
                </button>
              </div>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}

function ChangeEmailForm({ onDone }: { onDone: () => void }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const change = useMutation({
    mutationFn: () => api.auth.changeEmail(email.trim(), password),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: emailStatusQueryKey });
      onDone();
    },
    onError: (error) => {
      if (error instanceof ApiClientError && error.status === 422) setErrors(error.fieldErrors);
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const local: Record<string, string[]> = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) local.new_email = ['Enter a valid email address.'];
    if (!password) local.password = ['Enter your password.'];
    setErrors(local);
    if (Object.keys(local).length === 0) change.mutate();
  }
  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-control border border-line p-4"
    >
      <TextField
        label="New email address"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={errors.new_email?.join(' ') ?? null}
      />
      <PasswordField
        label="Your password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={errors.password?.join(' ') ?? null}
      />
      {change.isError &&
      !(change.error instanceof ApiClientError && change.error.status === 422) ? (
        <Alert tone="danger">{errorMessage(change.error)}</Alert>
      ) : null}
      <p className="text-xs text-ink-muted">
        We send a link to the new address. Your email changes only when you open it.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={change.isPending}>
          Send confirmation link
        </Button>
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** /verify-email?token_hash=…&type=…&u=… — the link from the email. Public: it may be
 * opened on another device; the sign-in service decides whether the link is good. */
export function VerifyEmailPage({ brand }: { brand: BrandProps }) {
  const { api, status: authStatus, reload } = useAuth();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const tokenHash = params.get('token_hash') ?? '';
  const type = params.get('type') ?? '';
  const hint = params.get('u');
  const [result, setResult] = useState<EmailLinkResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!tokenHash || !type) {
      setFailure('This link is not complete. Send a new one from Account Settings.');
      return;
    }
    api.auth
      .verifyEmail(tokenHash, type, hint)
      .then((answer) => {
        setResult(answer);
        void queryClient.invalidateQueries({ queryKey: emailStatusQueryKey });
        if (authStatus === 'signed_in') void reload();
      })
      .catch((error: unknown) => setFailure(errorMessage(error)));
  }, [api, tokenHash, type, hint, queryClient, authStatus, reload]);

  const next =
    authStatus === 'signed_in' ? (
      <Link to="/account" className={aloneLinkClass}>
        Go to Account Settings
      </Link>
    ) : (
      <Link to="/login" className={aloneLinkClass}>
        Log in
      </Link>
    );

  return (
    <AuthShell brand={brand} title="Email verification" footer={next}>
      {failure ? (
        <Alert tone="danger" title="Link not accepted">
          {failure}
        </Alert>
      ) : result ? (
        <Alert
          tone={result.status === 'verified' ? 'success' : 'info'}
          title={result.status === 'verified' ? 'Verified' : 'One more step'}
        >
          {result.message}
        </Alert>
      ) : (
        <div className="flex items-center gap-3 py-4 text-sm text-ink-muted">
          <Spinner /> Checking the link…
        </div>
      )}
    </AuthShell>
  );
}

/** "Account Created Successfully! Welcome to EduConnect!" right after sign-up. */
export function WelcomeBanner() {
  const location = useLocation();
  const welcome = (location.state as { welcome?: string } | null)?.welcome;
  if (!welcome) return null;
  return (
    <Alert tone="success" title="Account Created Successfully!" className="mb-6">
      Welcome to EduConnect!
    </Alert>
  );
}
