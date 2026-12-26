/** Optional email verification on the phone (design v3). The status always comes from the
 * API (Supabase Auth decides); the app can only ask for a link. */
import { ApiClientError } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { PasswordField } from '@/components/authInputs';
import { Icon } from '@/components/Icon';
import {
  Badge,
  Button,
  Callout,
  Card,
  ErrorState,
  Field,
  Row,
  Skeleton,
  T,
  TextLink,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage, formatDateTime } from '@/lib/format';
import { useTheme } from '@/lib/theme';

export const emailStatusKey = ['auth', 'email-status'] as const;

/** Settings → Email Verification. Re-reads the status when the app comes back to the front
 * (the link was opened in the browser) and every 20 s after a link was sent. */
export function EmailVerificationCard() {
  const { c } = useTheme();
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
  const verified = Boolean(data?.verified);
  return (
    <Card
      icon="mail-check"
      tone="success"
      title="Email Verification"
      description="Verified emails get college updates and account notices reliably."
      action={
        data ? (
          <Badge
            dot
            tone={verified ? 'success' : 'warning'}
            label={verified ? 'Verified' : 'Not verified'}
          />
        ) : undefined
      }
    >
      {status.isPending ? (
        <Skeleton height={44} />
      ) : status.isError ? (
        <ErrorState message={errorMessage(status.error)} onRetry={() => void status.refetch()} />
      ) : data ? (
        <>
          <T>
            Registered email: <T variant="strong">{data.email}</T>
          </T>
          {verified ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ paddingTop: 2 }}>
                <Icon name="circle-check" size={16} color={c.success} />
              </View>
              <T color={c.success} style={{ flex: 1 }}>
                {justVerified
                  ? 'Your email address has been verified successfully!'
                  : `Verified on ${formatDateTime(data.verified_at)}.`}
              </T>
            </View>
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ paddingTop: 2 }}>
                  <Icon name="mail-warning" size={16} color={c.warning} />
                </View>
                <View style={{ flex: 1 }}>
                  <T variant="label">Your email address is not verified.</T>
                  <T variant="muted">
                    Verify your email to help ensure you receive important college updates and
                    account notifications.
                  </T>
                </View>
              </View>
              {sent ? <Callout tone="success" detail={sent} /> : null}
              {send.isError ? <Callout tone="danger" detail={errorMessage(send.error)} /> : null}
              <Button
                label={sent ? 'Send the link again' : 'Verify Email'}
                busy={send.isPending}
                onPress={() => send.mutate()}
              />
            </>
          )}
          {data.pending_email ? (
            <Callout title="New email waiting for confirmation">
              <T variant="muted">
                Open the link we sent to <T variant="strong">{data.pending_email}</T>. Until then
                you keep logging in with {data.email}.
              </T>
              <TextLink
                label="Keep my current email"
                disabled={cancel.isPending}
                onPress={() => cancel.mutate()}
              />
            </Callout>
          ) : changing ? (
            <ChangeEmailForm onDone={() => setChanging(false)} />
          ) : (
            <TextLink label="Change email address" onPress={() => setChanging(true)} />
          )}
        </>
      ) : null}
    </Card>
  );
}

function ChangeEmailForm({ onDone }: { onDone: () => void }) {
  const { c, radius } = useTheme();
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
    <View
      style={{
        gap: 12,
        padding: 16,
        borderWidth: 1,
        borderColor: c.line,
        borderRadius: radius.control,
      }}
    >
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
      {general ? <Callout tone="danger" detail={general} /> : null}
      <T variant="small">
        We send a link to the new address. Your email changes only when you open it.
      </T>
      <Row style={{ gap: 8 }}>
        <Button label="Send confirmation link" busy={change.isPending} onPress={submit} />
        <Button label="Cancel" variant="secondary" onPress={onDone} />
      </Row>
    </View>
  );
}
