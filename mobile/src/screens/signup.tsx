/** Create account and parent link codes on the phone (ADR-055, design v3: signed in at once).
 * Same API as the web. */
import { ApiClientError, type GuardianRelationship } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Share, View } from 'react-native';
import { PasswordField, Steps } from '@/components/authInputs';
import {
  Badge,
  Button,
  Card,
  Divider,
  ErrorState,
  Field,
  ListRow,
  LoadingCards,
  Screen,
  Segmented,
  StatusNote,
  T,
  useToast,
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage, formatDateTime } from '@/lib/format';
import {
  asLoginRole,
  buildApplication,
  childProblems,
  EMPTY_CHILD,
  EMPTY_FORM,
  MAX_CHILDREN,
  RELATIONSHIPS,
  ROLE_WORDS,
  signupProblems,
  type ChildEntry,
  type MobileSignupForm,
} from '@/lib/signupForm';
import { useTheme } from '@/lib/theme';

const CODE = /^[1-9][0-9]{5}$/;

type Stage = 'details' | 'child' | 'check_email';

/** Asks before leaving the screen while the form is half filled. */
function useLeaveWarning(dirty: boolean) {
  const [leaving, setLeaving] = useState(false);
  usePreventRemove(dirty && !leaving, ({ repeat }) => {
    Alert.alert('Leave this page?', 'What you typed will be lost.', [
      { text: 'Stay', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: () => {
          setLeaving(true);
          repeat();
        },
      },
    ]);
  });
}

export function SignUpScreen() {
  const role = asLoginRole(useLocalSearchParams().role) ?? 'parent';
  const words = ROLE_WORDS[role];
  const { signedUp } = useAuth();
  const colleges = useQuery({
    queryKey: ['signup', 'colleges'],
    queryFn: ({ signal }) => api().auth.signupColleges(signal),
  });
  const [chosen, setChosen] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>('details');
  const [form, setForm] = useState<MobileSignupForm>(EMPTY_FORM);
  const [children, setChildren] = useState<ChildEntry[]>([{ ...EMPTY_CHILD }]);
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const list = colleges.data ?? [];
  const college = list.length === 1 ? list[0] : list.find((c) => c.id === chosen);
  const isParent = role === 'parent';
  const stepNames = ['Your details', 'Your child'];
  const stepIndex = stage === 'details' ? 0 : 1;
  useLeaveWarning(
    (stage === 'details' || stage === 'child') && Object.values(form).some((v) => v.trim() !== ''),
  );

  const apply = useMutation({
    mutationFn: () => api().auth.signup(buildApplication(college!.id, role, form, children)),
    onSuccess: async (r) => {
      if (r.user) {
        await signedUp(r.user, r.message); // the signed-in guard opens the app
        return;
      }
      // The sign-in service wants a verified email first (register A-176).
      setResult(r.message);
      setStage('check_email');
    },
    onError: (e) => {
      if (e instanceof ApiClientError && e.status === 422) {
        const fields = Object.keys(e.fieldErrors).filter((k) => k !== 'children');
        if (fields.length) setStage('details');
      }
    },
  });
  const problems = signupProblems(role, form);
  const kidProblems = childProblems(children);
  const server = apply.error instanceof ApiClientError ? apply.error.fieldErrors : {};
  const err = (name: string): string | null =>
    server[name]?.join(' ') ?? (submitted ? (problems[name] ?? null) : null);
  const set = (name: keyof MobileSignupForm) => (value: string) =>
    setForm((f) => ({ ...f, [name]: value }));
  const setChild = (index: number, change: Partial<ChildEntry>) =>
    setChildren((all) => all.map((c, i) => (i === index ? { ...c, ...change } : c)));

  if (stage === 'check_email') {
    return (
      <Screen edges={[]}>
        <T variant="title">Account created</T>
        <StatusNote
          tone="success"
          icon="mail-outline"
          title="Verify your email to log in"
          detail={result ?? undefined}
        />
        <Button
          label="Back to login"
          onPress={() => router.replace({ pathname: '/sign-in', params: { role } })}
        />
      </Screen>
    );
  }

  if (colleges.isPending) return <LoadingCards label="Loading" count={1} />;
  if (colleges.isError) {
    return (
      <Screen edges={[]}>
        <ErrorState
          message={errorMessage(colleges.error)}
          onRetry={() => void colleges.refetch()}
        />
      </Screen>
    );
  }
  if (!list.length) {
    return (
      <Screen edges={[]}>
        <StatusNote
          tone="info"
          title="Not open yet"
          detail="Your college is not taking new accounts in the app yet. Please ask the college office."
        />
      </Screen>
    );
  }

  const generalError =
    apply.error && !(apply.error instanceof ApiClientError && apply.error.status === 422)
      ? errorMessage(apply.error)
      : null;

  if (stage === 'child') {
    return (
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Screen edges={[]}>
          <Steps steps={stepNames} current={stepIndex} />
          <T variant="title">Link your child</T>
          <T variant="muted">
            Optional: use the admission number from your child&apos;s college ID card or fee
            receipt. You can also skip this and add children later in Settings.
          </T>
          {server.children ? <StatusNote tone="danger" title={server.children.join(' ')} /> : null}
          {generalError ? <StatusNote tone="danger" title={generalError} /> : null}
          {children.map((child, index) => (
            <Card key={index} title={`Child ${index + 1}`} icon="person-outline">
              <Field
                label={child.method === 'code' ? "Child's 6-digit code" : 'Admission number'}
                value={child.value}
                onChangeText={(v) =>
                  setChild(index, {
                    value: child.method === 'code' ? v.replace(/\D/g, '').slice(0, 6) : v,
                  })
                }
                keyboardType={child.method === 'code' ? 'number-pad' : 'default'}
                autoCapitalize="characters"
                hint={
                  child.method === 'code'
                    ? 'Your child sees this code in their app under Settings.'
                    : undefined
                }
                error={kidProblems[index] ?? null}
              />
              <Segmented<GuardianRelationship>
                label="You are the child's"
                value={child.relationship}
                onChange={(relationship) => setChild(index, { relationship })}
                options={RELATIONSHIPS}
              />
              <Button
                label={
                  child.method === 'code'
                    ? 'Use the admission number instead'
                    : "Use the child's 6-digit code instead"
                }
                variant="ghost"
                onPress={() =>
                  setChild(index, {
                    method: child.method === 'code' ? 'admission_no' : 'code',
                    value: '',
                  })
                }
              />
              {children.length > 1 ? (
                <Button
                  label="Remove"
                  variant="ghost"
                  onPress={() => setChildren((all) => all.filter((_, i) => i !== index))}
                />
              ) : null}
            </Card>
          ))}
          {children.length < MAX_CHILDREN ? (
            <Button
              label="Add another child"
              variant="secondary"
              icon="add-outline"
              onPress={() => setChildren((all) => [...all, { ...EMPTY_CHILD }])}
            />
          ) : null}
          <T variant="small">
            The college checks each link before you see your child&apos;s details. You can also add
            children later in Settings.
          </T>
          <Button
            label="Create account"
            busy={apply.isPending}
            onPress={() => {
              if (!Object.keys(kidProblems).length) apply.mutate();
            }}
          />
          <Button label="Back" variant="secondary" onPress={() => setStage('details')} />
        </Screen>
      </KeyboardAvoidingView>
    );
  }

  const next = () => {
    setSubmitted(true);
    if (!college || Object.keys(problems).length) return;
    if (isParent) setStage('child');
    else apply.mutate();
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen edges={[]}>
        {isParent ? <Steps steps={stepNames} current={stepIndex} /> : null}
        <View style={{ gap: 4 }}>
          <T variant="title">{words.create}</T>
          <T variant="muted">
            Only your name, email, mobile number and a password are needed. You can log in straight
            away.
          </T>
        </View>
        <Card>
          {list.length > 1 ? (
            <View style={{ gap: 6 }}>
              <T variant="label">Your college</T>
              {list.map((c) => (
                <ListRow
                  key={c.id}
                  icon={c.id === chosen ? 'radio-button-on' : 'radio-button-off'}
                  title={c.name}
                  onPress={() => setChosen(c.id)}
                />
              ))}
              {submitted && !college ? (
                <StatusNote tone="danger" title="Choose your college." />
              ) : null}
            </View>
          ) : (
            <T variant="small">College: {list[0]?.name}</T>
          )}
          <Field
            label="Full name"
            value={form.full_name}
            onChangeText={set('full_name')}
            autoComplete="name"
            error={err('full_name')}
          />
          {role === 'student' ? (
            <Field
              label="Admission number or student ID (optional)"
              value={form.enrollment_no}
              onChangeText={set('enrollment_no')}
              autoCapitalize="characters"
              hint="As on your college ID card. It helps the college find your record."
              error={err('enrollment_no')}
            />
          ) : null}
          {role === 'teacher' ? (
            <Field
              label="Employee ID (optional)"
              value={form.employee_no}
              onChangeText={set('employee_no')}
              autoCapitalize="characters"
              error={err('employee_no')}
            />
          ) : null}
          <Field
            label="Email"
            value={form.email}
            onChangeText={set('email')}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
            hint="You can verify it later in Settings."
            error={err('email')}
          />
          <Field
            label="Mobile number"
            value={form.phone}
            onChangeText={set('phone')}
            keyboardType="phone-pad"
            autoComplete="tel"
            hint="You can log in with this number too."
            error={err('phone')}
          />
          <PasswordField
            label="Password"
            value={form.password}
            onChangeText={set('password')}
            autoComplete="new-password"
            textContentType="newPassword"
            hint="At least 10 characters, with a letter and a number."
            showStrength
            error={err('password')}
          />
          <PasswordField
            label="Confirm password"
            value={form.confirm}
            onChangeText={set('confirm')}
            autoComplete="new-password"
            textContentType="newPassword"
            error={err('confirm')}
          />
          {generalError ? <StatusNote tone="danger" title={generalError} /> : null}
          {server.college_id ? (
            <StatusNote tone="danger" title={server.college_id.join(' ')} />
          ) : null}
          <Button
            label={isParent ? 'Continue' : 'Create account'}
            busy={apply.isPending}
            onPress={next}
          />
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  );
}

// ------------------------------------------------------------- settings cards

export function LinkCodeCard() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { c } = useTheme();
  const code = useQuery({
    queryKey: ['me', 'link-code'],
    queryFn: ({ signal }) => api().linkCode.get(signal),
  });
  const regenerate = useMutation({
    mutationFn: () => api().linkCode.regenerate(),
    onSuccess: (data) => {
      queryClient.setQueryData(['me', 'link-code'], data);
      toast('New code made. The old one no longer works.');
    },
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  const confirmNew = () =>
    Alert.alert('Make a new code?', 'Your current code stops working.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Generate new code', onPress: () => regenerate.mutate() },
    ]);
  const data = code.data;
  const live = data?.status === 'active' ? data.code : null;
  return (
    <Card title="Parent / Guardian Access" icon="link-outline">
      <T variant="muted">
        Give your code to a parent or guardian so they can link their account to yours. The college
        approves every link.
      </T>
      {code.isPending ? (
        <LoadingCards label="Loading your code" count={1} />
      ) : code.isError || !data ? (
        <ErrorState message={errorMessage(code.error)} onRetry={() => void code.refetch()} />
      ) : (
        <>
          {live ? (
            <>
              <T
                variant="title"
                color={c.ink}
                style={{ letterSpacing: 8, fontVariant: ['tabular-nums'] }}
                accessibilityLabel={`Your code is ${live.split('').join(' ')}`}
              >
                {live}
              </T>
              <T variant="small">Works until {formatDateTime(data.expires_at)}.</T>
            </>
          ) : (
            <StatusNote
              tone="warning"
              title="Your code has expired"
              detail={`Make a new one. Codes work for ${data.valid_hours} hours.`}
            />
          )}
          <T variant="small">
            {data.linked_guardians} of {data.max_guardians} guardians linked. You can make{' '}
            {data.generations_left} more codes today.
          </T>
          {live ? (
            <Button
              label="Share code"
              variant="secondary"
              icon="share-outline"
              onPress={() =>
                void Share.share({ message: `My EduConnect parent link code is ${live}` })
              }
            />
          ) : null}
          <Button
            label="Generate new code"
            variant={live ? 'ghost' : 'primary'}
            busy={regenerate.isPending}
            disabled={data.generations_left === 0}
            accessibilityHint="Your current code stops working"
            onPress={() => (live ? confirmNew() : regenerate.mutate())}
          />
        </>
      )}
      <GuardianList />
    </Card>
  );
}

/** Who is linked; ask the college to remove one (S-70). */
function GuardianList() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const mine = useQuery({
    queryKey: ['me', 'guardians'],
    queryFn: ({ signal }) => api().guardians.mine(signal),
  });
  const request = useMutation({
    mutationFn: () => api().guardians.requestRemoval(removing as string, reason),
    onSuccess: (data) => {
      queryClient.setQueryData(['me', 'guardians'], data);
      setRemoving(null);
      setReason('');
      toast('Request sent. The college office will decide.');
    },
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api().guardians.withdrawRemoval(id),
    onSuccess: (data) => queryClient.setQueryData(['me', 'guardians'], data),
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  if (!mine.data) return null;
  return (
    <>
      <Divider />
      <T variant="label">Linked guardians</T>
      {mine.data.guardians.length === 0 ? (
        <T variant="small">No guardian is linked to you yet.</T>
      ) : null}
      {mine.data.guardians.map((g) => (
        <View key={g.parent_id} style={{ gap: 8 }}>
          <ListRow
            icon="person-outline"
            title={`${g.name} (${g.relationship})`}
            subtitle={`Linked ${formatDateTime(g.linked_at)}${g.is_primary ? ' · Main contact' : ''}`}
            right={
              g.removal_request_id ? (
                <Button
                  label="Withdraw"
                  variant="ghost"
                  busy={withdraw.isPending}
                  onPress={() => withdraw.mutate(g.removal_request_id as string)}
                />
              ) : (
                <Button
                  label="Ask to remove"
                  variant="ghost"
                  onPress={() => setRemoving(removing === g.parent_id ? null : g.parent_id)}
                />
              )
            }
          />
          {g.removal_request_id ? <Badge label="Removal asked" tone="warning" /> : null}
          {removing === g.parent_id ? (
            <>
              <Field
                label="Why should they be removed?"
                value={reason}
                onChangeText={setReason}
                multiline
                maxLength={500}
                hint="The college office checks every request. Until then the link stays."
              />
              <Button
                label="Send request"
                busy={request.isPending}
                disabled={!reason.trim()}
                onPress={() => request.mutate()}
              />
            </>
          ) : null}
        </View>
      ))}
    </>
  );
}

const LINK_TONE: Record<string, Tone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};
const LINK_LABEL: Record<string, string> = {
  pending: 'Waiting',
  approved: 'Linked',
  rejected: 'Not approved',
  withdrawn: 'Withdrawn',
};

/** "Add another child" in Settings: admission number or the child's code. */
export function LinkChildCard() {
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<'admission_no' | 'code'>('admission_no');
  const [code, setCode] = useState('');
  const [relationship, setRelationship] = useState<GuardianRelationship>('father');
  const [sent, setSent] = useState(false);
  const requests = useQuery({
    queryKey: ['me', 'link-requests'],
    queryFn: ({ signal }) => api().linkRequests.mine(signal),
  });
  const submit = useMutation({
    mutationFn: () =>
      api().linkRequests.submit(
        method === 'code' ? code : { admission_no: code.trim() },
        relationship,
      ),
    onSuccess: () => {
      setCode('');
      setSent(true);
      void queryClient.invalidateQueries({ queryKey: ['me', 'link-requests'] });
    },
  });
  const fieldError =
    submit.error instanceof ApiClientError
      ? (submit.error.fieldErrors.code ?? submit.error.fieldErrors.admission_no)?.join(' ')
      : undefined;
  const ready = method === 'code' ? CODE.test(code) : code.trim().length > 0;
  return (
    <Card title="Add a child" icon="people-outline">
      <T variant="muted">
        Use the admission number from your child&apos;s college ID card, or the 6-digit code in your
        child&apos;s EduConnect settings. The college checks each link.
      </T>
      {sent ? <StatusNote tone="success" title="Request sent" /> : null}
      <Field
        label={method === 'code' ? "Child's 6-digit code" : 'Admission number'}
        value={code}
        onChangeText={(v) => {
          setSent(false);
          setCode(method === 'code' ? v.replace(/\D/g, '').slice(0, 6) : v);
        }}
        keyboardType={method === 'code' ? 'number-pad' : 'default'}
        autoCapitalize="characters"
        error={fieldError ?? null}
      />
      <Button
        label={
          method === 'code' ? 'Use the admission number instead' : 'Use the 6-digit code instead'
        }
        variant="ghost"
        onPress={() => {
          setMethod(method === 'code' ? 'admission_no' : 'code');
          setCode('');
          submit.reset();
        }}
      />
      <Segmented<GuardianRelationship>
        label="You are the child's"
        value={relationship}
        onChange={setRelationship}
        options={RELATIONSHIPS}
      />
      {submit.error && !fieldError ? (
        <StatusNote tone="danger" title={errorMessage(submit.error)} />
      ) : null}
      <Button
        label="Send request"
        busy={submit.isPending}
        disabled={!ready}
        onPress={() => submit.mutate()}
      />
      {requests.data?.length ? (
        <View>
          <Divider />
          {requests.data.map((r) => (
            <ListRow
              key={r.id}
              icon="person-outline"
              title={r.student_name ?? 'Student (shown once approved)'}
              subtitle={`Sent ${formatDateTime(r.created_at)}${r.review_note ? ` · ${r.review_note}` : ''}`}
              right={<Badge label={LINK_LABEL[r.status] ?? r.status} tone={LINK_TONE[r.status]} />}
            />
          ))}
        </View>
      ) : null}
    </Card>
  );
}
