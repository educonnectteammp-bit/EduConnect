/** Create account on the phone (ADR-055, design v3: signed in at once). The same steps,
 * words and API as the website. */
import { ApiClientError, type GuardianRelationship } from '@educonnect/api-client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { AuthFrame } from '@/components/AuthFrame';
import { PasswordField, Steps } from '@/components/authInputs';
import {
  Button,
  Callout,
  ConfirmDialog,
  ErrorState,
  Field,
  Row,
  SelectField,
  Skeleton,
  T,
  TextLink,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/format';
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

type Stage = 'details' | 'child' | 'check_email';

/** Asks before leaving the screen while the form is half filled. */
function useLeaveWarning(dirty: boolean): ReactNode {
  const [leaving, setLeaving] = useState(false);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  usePreventRemove(dirty && !leaving, ({ repeat }) => setLeave(() => repeat));
  return (
    <ConfirmDialog
      open={leave !== null}
      title="Leave this page?"
      detail="What you typed will be lost."
      confirmLabel="Leave"
      onCancel={() => setLeave(null)}
      onConfirm={() => {
        setLeaving(true);
        setLeave(null);
        leave?.();
      }}
    />
  );
}

export function SignUpScreen() {
  const role = asLoginRole(useLocalSearchParams().role) ?? 'parent';
  const { signedUp } = useAuth();
  const { c, radius } = useTheme();
  const colleges = useQuery({
    queryKey: ['signup', 'colleges'],
    queryFn: ({ signal }) => api().auth.signupColleges(signal),
  });
  const [chosen, setChosen] = useState<string>('');
  const [stage, setStage] = useState<Stage>('details');
  const [form, setForm] = useState<MobileSignupForm>(EMPTY_FORM);
  const [children, setChildren] = useState<ChildEntry[]>([{ ...EMPTY_CHILD }]);
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const list = colleges.data ?? [];
  const college = list.length === 1 ? list[0] : list.find((item) => item.id === chosen);
  const isParent = role === 'parent';
  const stepNames = ['Your details', 'Your child'];
  const warning = useLeaveWarning(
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
  const refused = apply.error instanceof ApiClientError && apply.error.status === 422;
  const server = apply.error instanceof ApiClientError ? apply.error.fieldErrors : {};
  const failure = !apply.error
    ? null
    : refused
      ? (server.college_id?.join(' ') ?? 'Please check the details marked below.')
      : errorMessage(apply.error);
  const err = (name: string): string | null =>
    server[name]?.join(' ') ?? (submitted ? (problems[name] ?? null) : null);
  const set = (name: keyof MobileSignupForm) => (value: string) =>
    setForm((f) => ({ ...f, [name]: value }));
  const setChild = (index: number, change: Partial<ChildEntry>) =>
    setChildren((all) => all.map((child, i) => (i === index ? { ...child, ...change } : child)));

  const title = ROLE_WORDS[role].create;
  const toLogin = () =>
    router.canGoBack() ? router.back() : router.replace({ pathname: '/sign-in', params: { role } });
  const footer = (
    <Row style={{ gap: 5, minHeight: 40, justifyContent: 'center' }}>
      <T variant="muted">Already have an account?</T>
      <TextLink tight label="Log in" onPress={toLogin} />
    </Row>
  );

  if (stage === 'check_email') {
    return (
      <AuthFrame title="Account created" footer={footer}>
        <Callout tone="success" title="Verify your email to log in" detail={result ?? undefined} />
      </AuthFrame>
    );
  }

  if (!colleges.data) {
    return (
      <AuthFrame title={title} footer={footer}>
        {colleges.isError ? (
          <ErrorState
            message={errorMessage(colleges.error)}
            onRetry={() => void colleges.refetch()}
          />
        ) : (
          <View accessibilityLabel="Loading the form" style={{ gap: 20 }}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={{ gap: 8 }}>
                <Skeleton height={14} width={96} />
                <Skeleton height={44} />
              </View>
            ))}
          </View>
        )}
      </AuthFrame>
    );
  }

  if (!list.length) {
    return (
      <AuthFrame title={title} footer={footer}>
        <Callout
          title="Not open yet"
          detail="Your college is not taking new accounts in the app yet. Please ask the college office."
        />
      </AuthFrame>
    );
  }

  if (stage === 'child') {
    return (
      <AuthFrame
        title="Link your child"
        description="Optional: use the admission number from your child's college ID card or fee receipt. You can also skip this and add children later."
        footer={footer}
      >
        <Steps steps={stepNames} current={1} />
        {failure && !server.children ? <Callout tone="danger" detail={failure} /> : null}
        {server.children ? <Callout tone="danger" detail={server.children.join(' ')} /> : null}
        {children.map((child, index) => (
          <View
            key={index}
            style={{
              gap: 12,
              padding: 16,
              borderWidth: 1,
              borderColor: c.line,
              borderRadius: radius.control,
            }}
          >
            <T variant="label" accessibilityRole="header">
              Child {index + 1}
            </T>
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
                  ? 'Your child finds this code in their EduConnect settings.'
                  : undefined
              }
              error={kidProblems[index] ?? null}
            />
            <SelectField<GuardianRelationship>
              label="You are the child's"
              value={child.relationship}
              onChange={(relationship) => setChild(index, { relationship })}
              options={RELATIONSHIPS}
            />
            <Row style={{ justifyContent: 'space-between', columnGap: 16 }}>
              <TextLink
                label={
                  child.method === 'code'
                    ? 'Use the admission number instead'
                    : "Use the child's 6-digit code instead"
                }
                onPress={() =>
                  setChild(index, {
                    method: child.method === 'code' ? 'admission_no' : 'code',
                    value: '',
                  })
                }
              />
              {children.length > 1 ? (
                <TextLink
                  label="Remove"
                  accessibilityLabel={`Remove child ${index + 1}`}
                  onPress={() => setChildren((all) => all.filter((_, i) => i !== index))}
                />
              ) : null}
            </Row>
          </View>
        ))}
        {children.length < MAX_CHILDREN ? (
          <Button
            label="Add another child"
            variant="secondary"
            block
            onPress={() => setChildren((all) => [...all, { ...EMPTY_CHILD }])}
          />
        ) : null}
        <T variant="small">
          The college checks each link before you see your child&apos;s details. You can also add
          children later in Account Settings.
        </T>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Button label="Back" variant="secondary" block onPress={() => setStage('details')} />
          </View>
          <View style={{ flex: 1.4 }}>
            <Button
              label="Create account"
              block
              busy={apply.isPending}
              onPress={() => {
                if (!Object.keys(kidProblems).length) apply.mutate();
              }}
            />
          </View>
        </View>
        {warning}
      </AuthFrame>
    );
  }

  const next = () => {
    setSubmitted(true);
    if (!college || Object.keys(problems).length) return;
    if (isParent) setStage('child');
    else apply.mutate();
  };

  return (
    <AuthFrame
      title={title}
      description="Only your name, email, mobile number and a password are needed. You can log in straight away."
      footer={footer}
    >
      {isParent ? <Steps steps={stepNames} current={0} /> : null}
      {failure ? <Callout tone="danger" detail={failure} /> : null}
      {list.length > 1 ? (
        <SelectField
          label="Your college"
          placeholder="Choose your college"
          value={chosen}
          onChange={setChosen}
          options={list.map((item) => ({ value: item.id, label: item.name }))}
          error={
            submitted && !college ? 'Choose your college.' : (server.college_id?.join(' ') ?? null)
          }
        />
      ) : (
        <T variant="muted">College: {list[0]?.name}</T>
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
          hint="As printed on your college ID card. It helps the college find your record."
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
        hint="You can verify it later in Account Settings."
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
      <Button
        label={isParent ? 'Continue' : 'Create account'}
        block
        busy={apply.isPending}
        onPress={next}
      />
      {warning}
    </AuthFrame>
  );
}
