/** Rules for the phone's welcome, login and "Create account" screens (ADR-055, design v2). */
import type { GuardianRelationship, SignupApplication, SignupChild } from '@educonnect/api-client';

export type LoginRole = 'student' | 'parent' | 'teacher';

export const LOGIN_ROLES: LoginRole[] = ['student', 'parent', 'teacher'];

export const ROLE_WORDS: Record<
  LoginRole,
  { card: string; login: string; create: string; hint: string }
> = {
  student: {
    card: "I'm a Student",
    login: 'Student Login',
    create: 'Create student account',
    hint: 'See your attendance, results, notices and college updates.',
  },
  parent: {
    card: "I'm a Parent",
    login: 'Parent Login',
    create: 'Create parent account',
    hint: "Follow your child's attendance, results, fees and college notices.",
  },
  teacher: {
    card: "I'm a Teacher",
    login: 'Teacher Login',
    create: 'Create teacher account',
    hint: 'Manage your classes, attendance, marks and student updates.',
  },
};

/** The role in a route parameter, or null when it is missing or unknown. */
export function asLoginRole(value: unknown): LoginRole | null {
  const text = Array.isArray(value) ? value[0] : value;
  return LOGIN_ROLES.includes(text as LoginRole) ? (text as LoginRole) : null;
}

export const RELATIONSHIPS: { value: GuardianRelationship; label: string }[] = [
  { value: 'father', label: 'Father' },
  { value: 'mother', label: 'Mother' },
  { value: 'guardian', label: 'Guardian' },
  { value: 'other', label: 'Other' },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CHILD_CODE = /^[1-9][0-9]{5}$/;

/** Login with an email or a 10-digit mobile number (A-164). */
export function loginProblem(value: string): string | null {
  const typed = value.trim();
  if (!typed) return 'Enter your email or mobile number.';
  if (typed.includes('@')) return EMAIL.test(typed) ? null : 'Enter a valid email address.';
  if (/[^0-9+\-\s()]/.test(typed) || typed.replace(/\D/g, '').length < 10) {
    return 'Enter your email or 10-digit mobile number.';
  }
  return null;
}

/** Mirrors the API's password rule (backend/utils/validation.py). */
export function passwordProblem(value: string): string | null {
  if (!value) return 'Choose a password.';
  if (value.length < 10) return 'Use at least 10 characters.';
  if (value.length > 128) return 'Use at most 128 characters.';
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return 'Include at least one letter and one number.';
  }
  return null;
}

export type Strength = 'Weak' | 'Okay' | 'Strong';

export function passwordStrength(value: string): Strength | null {
  if (!value) return null;
  if (passwordProblem(value)) return 'Weak';
  let score = 0;
  if (value.length >= 14) score += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
  if (/[^A-Za-z0-9]/.test(value)) score += 1;
  return score >= 2 ? 'Strong' : 'Okay';
}

export interface MobileSignupForm {
  full_name: string;
  email: string;
  phone: string;
  password: string;
  confirm: string;
  enrollment_no: string;
  employee_no: string;
}

export const EMPTY_FORM: MobileSignupForm = {
  full_name: '',
  email: '',
  phone: '',
  password: '',
  confirm: '',
  enrollment_no: '',
  employee_no: '',
};

export interface ChildEntry {
  method: 'admission_no' | 'code';
  value: string;
  relationship: GuardianRelationship;
}

export const EMPTY_CHILD: ChildEntry = {
  method: 'admission_no',
  value: '',
  relationship: 'father',
};
export const MAX_CHILDREN = 4;

/** Step 1: the first problem per field, in plain words; empty when the form can go on. */
export function signupProblems(role: LoginRole, f: MobileSignupForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (!f.full_name.trim()) p.full_name = 'Enter your full name.';
  if (!EMAIL.test(f.email.trim())) p.email = 'Enter a valid email address.';
  if (f.phone.replace(/\D/g, '').length < 10) p.phone = 'Enter your 10-digit mobile number.';
  // Only name, mobile number, email and password are required (A-174).
  const password = passwordProblem(f.password);
  if (password) p.password = password;
  if (!f.confirm) p.confirm = 'Type the password again.';
  else if (f.confirm !== f.password) p.confirm = 'The passwords do not match.';
  return p;
}

/** Step 2 (parents): problem per child; empty entries are skipped. */
export function childProblems(children: ChildEntry[]): Record<number, string> {
  const p: Record<number, string> = {};
  children.forEach((child, i) => {
    const value = child.value.trim();
    if (!value) return;
    if (child.method === 'code' && !CHILD_CODE.test(value)) p[i] = 'The code has 6 digits.';
  });
  return p;
}

export function buildApplication(
  collegeId: string,
  role: LoginRole,
  f: MobileSignupForm,
  children: ChildEntry[] = [],
): SignupApplication {
  const a: SignupApplication = {
    college_id: collegeId,
    role,
    app: 'mobile',
    full_name: f.full_name.trim(),
    email: f.email.trim(),
    phone: f.phone.trim(),
    password: f.password,
  };
  if (role === 'student') {
    if (f.enrollment_no.trim()) a.enrollment_no = f.enrollment_no.trim();
  } else if (role === 'teacher') {
    if (f.employee_no.trim()) a.employee_no = f.employee_no.trim();
  } else {
    const named: SignupChild[] = children
      .filter((c) => c.value.trim())
      .map((c) =>
        c.method === 'code'
          ? { code: c.value.trim(), relationship: c.relationship }
          : { admission_no: c.value.trim(), relationship: c.relationship },
      );
    if (named.length) a.children = named;
  }
  return a;
}

/** "0:42" for a countdown in seconds. */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The moment `seconds` from now, for a resend countdown. */
export function secondsFromNow(seconds: number): number {
  return Date.now() + seconds * 1000;
}
