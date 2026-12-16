/** Optional email verification and the waiting home on the phone (design v3). The status
 * always comes from the API (Supabase Auth decides); the app can only ask for a link. */
import { ApiClientError } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { PasswordField } from '@/components/authInputs';
import { Badge, Button, Card, Field, LoadingCards, Screen, StatusNote, T } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { accountStatusWord } from '@/lib/accountStatus';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import { LinkChildCard } from '@/screens/signup';

export const emailStatusKey = ['auth', 'email-status'] as const;

/** Settings → Email Verification. Re-reads the status when the app comes back to the front
 * (the link was opened in the browser) and every 20 s after a link was sent. */
export function EmailVerificationCard() {
  const { refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const [sent, setSent] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const status = useQuery({
    queryKey: emailStatusKey,
    queryFn: ({ signal }) => api().auth.emailStatus(signal),
    refetchInterval: (query) =>
      sent && query.state.data && !query.state.data.verified ? 20_000 : false,
  });
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void status.refetch();
    });
    return () => sub.remove();
  }, [status]);

  const wasVerified = useRef<boolean | null>(null);
  const [justVerified, setJustVerified] = useState(false);
  useEffect(() => {
    if (!status.data) return;
    if (wasVerified.current === false && status.data.verified) {
      setJustVerified(true);
      void refreshUser().catch(() => undefined);
    }
    wasVerified.current = status.data.verified;
  }, [status.data, refreshUser]);

  const send = useMutation({
    mutationFn: () => api().auth.sendVerification(),
    onSuccess: (r) => setSent(r.message),
  });
  const cancel = useMutation({
    mutationFn: () => api().auth.cancelEmailChange(),
    onSuccess: (data) => queryClient.setQueryData(emailStatusKey, data),
  });

  const data = status.data;
  return (
    <Card title="Email Verification" icon="mail-outline">
      {status.isPending ? (
        <LoadingCards label="Checking your email" count={1} />
      ) : status.isError ? (
        <StatusNote tone="danger" title={errorMessage(status.error)} />
      ) : data ? (
        <>
          <T variant="muted">Registered email: {data.email}</T>
          {data.verified ? (
            <>
              <Badge label="Verified" tone="success" />
              <T variant="small">
                {justVerified
                  ? 'Your email address has been verified successfully!'
                  : `Verified on ${formatDateTime(data.verified_at)}.`}
              </T>
            </>
          ) : (
            <>
              <Badge label="Not verified" tone="warning" />
              <StatusNote
                tone="warning"
                icon="alert-circle-outline"
                title="Your email address is not verified."
                detail="Verify your email to help ensure you receive important college updates and account notifications."
              />
              {sent ? <StatusNote tone="success" title={sent} /> : null}
              {send.isError ? <StatusNote tone="danger" title={errorMessage(send.error)} /> : null}
              <Button
                label={sent ? 'Send the link again' : 'Verify Email'}
                icon="mail-outline"
                busy={send.isPending}
                onPress={() => send.mutate()}
              />
            </>
          )}
          {data.pending_email ? (
            <>
              <StatusNote
                tone="info"
                title="New email waiting for confirmation"
                detail={`Open the link we sent to ${data.pending_email}. Until then you keep logging in with ${data.email}.`}
              />
              <Button
                label="Keep my current email"
                variant="ghost"
                busy={cancel.isPending}
                onPress={() => cancel.mutate()}
              />
            </>
          ) : changing ? (
            <ChangeEmailForm onDone={() => setChanging(false)} />
          ) : (
            <Button
              label="Change email address"
              variant="ghost"
              onPress={() => setChanging(true)}
            />
          )}
        </>
      ) : null}
    </Card>
  );
}

function ChangeEmailForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const change = useMutation({
    mutationFn: () => api().auth.changeEmail(email.trim(), password),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: emailStatusKey });
      onDone();
    },
    onError: (e) => {
      if (e instanceof ApiClientError && e.status === 422) setErrors(e.fieldErrors);
    },
  });
  const submit = () => {
    const local: Record<string, string[]> = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) local.new_email = ['Enter a valid email address.'];
    if (!password) local.password = ['Enter your password.'];
    setErrors(local);
    if (!Object.keys(local).length) change.mutate();
  };
  const general =
    change.error && !(change.error instanceof ApiClientError && change.error.status === 422)
      ? errorMessage(change.error)
      : null;
  return (
    <>
      <Field
        label="New email address"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        error={errors.new_email?.join(' ') ?? null}
      />
      <PasswordField
        label="Your password"
        value={password}
        onChangeText={setPassword}
        autoComplete="current-password"
        textContentType="password"
        error={errors.password?.join(' ') ?? null}
      />
      {general ? <StatusNote tone="danger" title={general} /> : null}
      <T variant="small">
        We send a link to the new address. Your email changes only when you open it.
      </T>
      <Button label="Send confirmation link" busy={change.isPending} onPress={submit} />
      <Button label="Cancel" variant="secondary" onPress={onDone} />
    </>
  );
}

/** Home for an account the college has not approved yet: no college data (the API would
 * refuse it), just what is happening, email verification and (parents) linking a child. */
export function PendingHome() {
  const { user, welcome, clearWelcome } = useAuth();
  // Show "Account Created Successfully!" once, then forget it.
  const [shown] = useState(welcome);
  useEffect(() => {
    if (welcome) clearWelcome();
  }, [welcome, clearWelcome]);
  if (!user) return null;
  const signup = user.signup;
  const asked = signup?.status === 'needs_info';
  const contact = signup?.college_contact ?? {};
  const college = user.institution?.name ?? 'Your college';
  const hasContact = !!(contact.phone || contact.email || contact.address || contact.website);
  return (
    <Screen>
      {shown ? (
        <StatusNote
          tone="success"
          icon="checkmark-circle-outline"
          title="Account Created Successfully!"
          detail="Welcome to EduConnect!"
        />
      ) : null}
      <T variant="title">Welcome to EduConnect!</T>
      <T variant="muted">
        Your account has been created successfully. Your college is reviewing your details.
      </T>
      {asked ? (
        <QuestionFromCollege question={signup?.note ?? ''} />
      ) : (
        <StatusNote
          tone="info"
          icon="time-outline"
          title="Waiting for College Approval"
          detail={`${signup?.reply ? 'Thank you for your answer. The college is checking your details again. ' : ''}We'll notify you when your account is approved. Until then you can use Settings and the Inbox.`}
        />
      )}
      <Card title="Your details" icon="person-outline">
        <Detail label="Name" value={user.full_name} />
        {signup ? <Detail label="Registered on" value={formatDate(signup.created_at)} /> : null}
        {signup?.enrollment_no ? (
          <Detail label="Admission number" value={signup.enrollment_no} />
        ) : null}
        <Detail label="College" value={college} />
        <Detail
          label="Account status"
          value={asked ? 'College needs more information' : accountStatusWord(user.status)}
        />
      </Card>
      {hasContact ? (
        <Card title="Contact your college" icon="call-outline">
          {contact.phone ? (
            <Detail
              label="Phone"
              value={contact.phone}
              onPress={() => void Linking.openURL(`tel:${contact.phone}`)}
            />
          ) : null}
          {contact.email ? (
            <Detail
              label="Email"
              value={contact.email}
              onPress={() => void Linking.openURL(`mailto:${contact.email}`)}
            />
          ) : null}
          {contact.address ? <Detail label="Address" value={contact.address} /> : null}
          {contact.website ? (
            <Detail
              label="Website"
              value={contact.website}
              onPress={() => void Linking.openURL(contact.website!)}
            />
          ) : null}
        </Card>
      ) : null}
      <EmailVerificationCard />
      {user.role === 'PARENT' ? <LinkChildCard /> : null}
    </Screen>
  );
}

function Detail({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  return (
    <T variant="small" accessibilityRole={onPress ? 'link' : undefined} onPress={onPress}>
      {label}: {value}
    </T>
  );
}

/** The college asked for more information: show the question and take the answer. */
function QuestionFromCollege({ question }: { question: string }) {
  const { refreshUser } = useAuth();
  const [answer, setAnswer] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (message: string) => api().auth.replyToCollege(message),
    onSuccess: () => refreshUser(),
  });
  return (
    <Card title="The college needs more information" icon="help-circle-outline">
      <T>{question}</T>
      <Field
        label="Your answer"
        multiline
        maxLength={1000}
        value={answer}
        onChangeText={setAnswer}
        error={problem}
      />
      {send.isError ? <T variant="small">{errorMessage(send.error)}</T> : null}
      <Button
        label="Send answer"
        busy={send.isPending}
        onPress={() => {
          const text = answer.trim();
          if (!text) {
            setProblem('Write your answer.');
            return;
          }
          setProblem(null);
          send.mutate(text);
        }}
      />
    </Card>
  );
}
