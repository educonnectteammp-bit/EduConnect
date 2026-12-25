import { ApiClientError, type SignupRole } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  AuthShell,
  Button,
  PasswordField,
  SelectField,
  Steps,
  TextField,
  type BrandProps,
  ErrorState,
  Skeleton,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, type MouseEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { WELCOME_STATE } from './accountState';
import { useLeaveWarning } from './authHooks';
import { errorMessage } from './format';
import {
  asSignupRole,
  buildApplication,
  childProblems,
  detailsProblems,
  EMPTY_CHILD,
  EMPTY_SIGNUP_FIELDS,
  MAX_CHILDREN,
  RELATIONSHIP_OPTIONS,
  ROLE_TITLES,
  ROLE_WORDS,
  type ChildEntry,
  type SignupFields,
} from './signupForm';
import { aloneLinkClass } from './links';

const textButton =
  'inline-flex min-h-6 items-center text-sm font-medium text-brand-700 hover:underline disabled:text-ink-faint disabled:no-underline pointer-coarse:min-h-11 text-left';

export interface SignUpPageProps {
  brand: BrandProps;
  /** Who may create an account in this app: the portal offers student and parent, the staff app teacher. */
  roles: SignupRole[];
}

type Stage = 'details' | 'child' | 'check_email';

export function SignUpPage({ brand, roles }: SignUpPageProps) {
  const { api, app, reload } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const asked = asSignupRole(params.get('role'));
  const colleges = useQuery({
    queryKey: ['signup', 'colleges'],
    queryFn: ({ signal }) => api.auth.signupColleges(signal),
  });
  const [role, setRole] = useState<SignupRole>(
    asked && roles.includes(asked) ? asked : (roles[0] ?? 'student'),
  );
  const [chosenCollege, setChosenCollege] = useState('');
  const list = colleges.data ?? [];
  const college = list.length === 1 ? list[0] : list.find((c) => c.id === chosenCollege);

  const [stage, setStage] = useState<Stage>('details');
  const [fields, setFields] = useState<SignupFields>(EMPTY_SIGNUP_FIELDS);
  const [children, setChildren] = useState<ChildEntry[]>([{ ...EMPTY_CHILD }]);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<string | null>(null);

  // Each step starts at the top of the page.
  useEffect(() => {
    if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0 });
  }, [stage]);

  const dirty =
    (stage === 'details' || stage === 'child') &&
    Object.values(fields).some((v) => v.trim() !== '');
  const confirmLeave = useLeaveWarning(dirty);
  const guard = (event: MouseEvent) => {
    if (!confirmLeave()) event.preventDefault();
  };

  const isParent = role === 'parent';
  const stepNames = ['Your details', 'Your child'];
  const stepIndex = stage === 'details' ? 0 : 1;

  const problems = detailsProblems(fields);
  const kidProblems = childProblems(children);
  const show = (name: string): string | null => {
    const server = serverErrors[name]?.join(' ');
    if (server) return server;
    return submitted ? (problems[name] ?? null) : null;
  };
  const set = (name: keyof SignupFields) => (value: string) => {
    setFields((f) => ({ ...f, [name]: value }));
    setServerErrors((e) => {
      const rest = { ...e };
      delete rest[name];
      return rest;
    });
  };
  const setChild = (index: number, change: Partial<ChildEntry>) => {
    setChildren((list) => list.map((c, i) => (i === index ? { ...c, ...change } : c)));
    setServerErrors((e) => {
      const rest = { ...e };
      delete rest.children;
      return rest;
    });
  };

  async function submitApplication() {
    if (!college) return;
    setBusy(true);
    setFailure(null);
    try {
      const answer = await api.auth.signup(
        buildApplication(college.id, role, fields, children, app),
      );
      if (answer.user) {
        // Signed in at once: straight to the dashboard (email verification is for later).
        setDone(true);
        await reload();
        navigate('/', { replace: true, state: WELCOME_STATE });
        return;
      }
      setResult(answer.message);
      setStage('check_email');
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 422) {
        const details = error.fieldErrors;
        setServerErrors(details);
        setFailure(details.college_id?.join(' ') ?? 'Please check the details marked below.');
        const detailFields = Object.keys(details).filter((k) => k !== 'children');
        if (detailFields.length) setStage('details');
      } else {
        setFailure(errorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  }

  async function onDetails(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setFailure(null);
    if (!college) {
      setFailure('Choose your college.');
      return;
    }
    if (Object.keys(problems).length) return;
    if (isParent) {
      setStage('child');
      return;
    }
    await submitApplication();
  }

  async function onChildren(event: FormEvent) {
    event.preventDefault();
    if (Object.keys(kidProblems).length) return;
    await submitApplication();
  }

  const loginPath = `/login?role=${role}`;
  const footer = (
    <span>
      Already have an account?{' '}
      <Link to={loginPath} viewTransition className={aloneLinkClass} onClick={guard}>
        Log in
      </Link>
    </span>
  );
  const title = roles.length === 1 || asked ? ROLE_WORDS[role].create : 'Create account';

  if (stage === 'check_email') {
    return (
      <AuthShell brand={brand} title="Account created" footer={footer}>
        <Alert tone="success" title="Verify your email to log in">
          {result}
        </Alert>
      </AuthShell>
    );
  }

  if (!colleges.data) {
    return (
      <AuthShell brand={brand} title={title} footer={footer}>
        {colleges.isError ? (
          <ErrorState
            compact
            message={errorMessage(colleges.error)}
            onRetry={() => void colleges.refetch()}
          />
        ) : (
          <div role="status" aria-label="Loading the form" className="space-y-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-11 w-full" />
              </div>
            ))}
          </div>
        )}
      </AuthShell>
    );
  }

  if (!list.length) {
    return (
      <AuthShell brand={brand} title={title} footer={footer}>
        <Alert tone="info" title="Not open yet">
          Your college is not taking new accounts here yet. Please ask the college office.
        </Alert>
      </AuthShell>
    );
  }

  if (stage === 'child') {
    return (
      <AuthShell
        brand={brand}
        title="Link your child"
        description="Optional: use the admission number from your child's college ID card or fee receipt. You can also skip this and add children later."
        footer={footer}
      >
        <Steps steps={stepNames} current={stepIndex} />
        <form noValidate onSubmit={onChildren} className="flex flex-col gap-5">
          {failure ? (
            <Alert tone="danger" className="animate-rise">
              {failure}
            </Alert>
          ) : null}
          {serverErrors.children ? (
            <Alert tone="danger" className="animate-rise">
              {serverErrors.children.join(' ')}
            </Alert>
          ) : null}
          {children.map((child, index) => (
            <fieldset
              key={index}
              className="flex flex-col gap-3 rounded-control border border-line p-4"
            >
              <legend className="px-1 text-sm font-medium text-ink">Child {index + 1}</legend>
              <TextField
                label={child.method === 'code' ? "Child's 6-digit code" : 'Admission number'}
                inputMode={child.method === 'code' ? 'numeric' : 'text'}
                maxLength={child.method === 'code' ? 6 : 50}
                hint={
                  child.method === 'code'
                    ? 'Your child finds this code in their EduConnect settings.'
                    : undefined
                }
                value={child.value}
                onChange={(event) =>
                  setChild(index, {
                    value:
                      child.method === 'code'
                        ? event.target.value.replace(/\D/g, '')
                        : event.target.value,
                  })
                }
                error={kidProblems[index] ?? null}
              />
              <SelectField
                label="You are the child's"
                placeholder="Choose one"
                value={child.relationship}
                onChange={(event) =>
                  setChild(index, {
                    relationship: event.target.value as ChildEntry['relationship'],
                  })
                }
                options={RELATIONSHIP_OPTIONS}
              />
              <div className="flex flex-wrap justify-between gap-2">
                <button
                  type="button"
                  className={textButton}
                  onClick={() =>
                    setChild(index, {
                      method: child.method === 'code' ? 'admission_no' : 'code',
                      value: '',
                    })
                  }
                >
                  {child.method === 'code'
                    ? 'Use the admission number instead'
                    : "Use the child's 6-digit code instead"}
                </button>
                {children.length > 1 ? (
                  <button
                    type="button"
                    className={textButton}
                    onClick={() => setChildren((list) => list.filter((_, i) => i !== index))}
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            </fieldset>
          ))}
          {children.length < MAX_CHILDREN ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setChildren((list) => [...list, { ...EMPTY_CHILD }])}
            >
              Add another child
            </Button>
          ) : null}
          <p className="text-xs text-ink-muted">
            The college checks each link before you see your child&apos;s details. You can also add
            children later in Account Settings.
          </p>
          <div className="flex gap-3">
            <Button
              type="button"
              variant="secondary"
              className="h-11 flex-1"
              onClick={() => setStage('details')}
            >
              Back
            </Button>
            <Button type="submit" loading={busy} done={done} className="h-11 flex-1">
              {done ? 'Account created' : 'Create account'}
            </Button>
          </div>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      brand={brand}
      title={title}
      description="Only your name, email, mobile number and a password are needed. You can log in straight away."
      footer={footer}
    >
      {isParent ? <Steps steps={stepNames} current={stepIndex} /> : null}
      <form noValidate onSubmit={onDetails} className="flex flex-col gap-4">
        {failure ? (
          <Alert tone="danger" className="animate-rise">
            {failure}
          </Alert>
        ) : null}
        {roles.length > 1 && !asked ? (
          <SelectField
            label="I am a"
            value={role}
            onChange={(event) => setRole(event.target.value as SignupRole)}
            options={roles.map((r) => ({ value: r, label: ROLE_TITLES[r] }))}
          />
        ) : null}
        {list.length > 1 ? (
          <SelectField
            label="Your college"
            placeholder="Choose your college"
            value={chosenCollege}
            onChange={(event) => setChosenCollege(event.target.value)}
            options={list.map((c) => ({ value: c.id, label: c.name }))}
            error={
              submitted && !college
                ? 'Choose your college.'
                : (serverErrors.college_id?.join(' ') ?? null)
            }
          />
        ) : (
          <p className="text-sm text-ink-muted">College: {list[0]?.name}</p>
        )}
        <TextField
          label="Full name"
          name="name"
          autoComplete="name"
          value={fields.full_name}
          onChange={(event) => set('full_name')(event.target.value)}
          error={show('full_name')}
        />
        {role === 'student' ? (
          <TextField
            label="Admission number or student ID (optional)"
            name="enrollment"
            hint="As printed on your college ID card. It helps the college find your record."
            value={fields.enrollment_no}
            onChange={(event) => set('enrollment_no')(event.target.value)}
            error={show('enrollment_no')}
          />
        ) : null}
        {role === 'teacher' ? (
          <>
            <TextField
              label="Employee ID (optional)"
              name="employee-no"
              value={fields.employee_no}
              onChange={(event) => set('employee_no')(event.target.value)}
              error={show('employee_no')}
            />
            {college?.departments.length ? (
              <SelectField
                label="Department (optional)"
                placeholder="Choose a department"
                value={fields.department_id}
                onChange={(event) => set('department_id')(event.target.value)}
                options={college.departments.map((d) => ({ value: d.id, label: d.name }))}
                error={show('department_id')}
              />
            ) : null}
            <TextField
              label="Designation (optional)"
              name="designation"
              value={fields.designation}
              onChange={(event) => set('designation')(event.target.value)}
              error={show('designation')}
            />
          </>
        ) : null}
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          hint="You can verify it later in Account Settings."
          value={fields.email}
          onChange={(event) => set('email')(event.target.value)}
          error={show('email')}
        />
        <TextField
          label="Mobile number"
          type="tel"
          name="phone"
          autoComplete="tel"
          inputMode="tel"
          hint="You can log in with this number too."
          value={fields.phone}
          onChange={(event) => set('phone')(event.target.value)}
          error={show('phone')}
        />
        <PasswordField
          label="Password"
          name="new-password"
          autoComplete="new-password"
          hint="At least 10 characters, with a letter and a number."
          showStrength
          value={fields.password}
          onChange={(event) => set('password')(event.target.value)}
          error={show('password')}
        />
        <PasswordField
          label="Confirm password"
          name="confirm-password"
          autoComplete="new-password"
          value={fields.confirm}
          onChange={(event) => set('confirm')(event.target.value)}
          error={show('confirm')}
        />
        <Button type="submit" loading={busy} done={done} className="mt-2 h-11 w-full">
          {done ? 'Account created' : isParent ? 'Continue' : 'Create account'}
        </Button>
      </form>
    </AuthShell>
  );
}
