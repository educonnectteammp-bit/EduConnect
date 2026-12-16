/** Account creation and login form rules shared by the web apps (ADR-055, design v2). */
import type {
  GuardianRelationship,
  SignupApplication,
  SignupChild,
  SignupRole,
} from '@educonnect/api-client';
import { passwordProblem } from './password';

export const ROLE_TITLES: Record<SignupRole, string> = {
  student: 'Student',
  parent: 'Parent',
  teacher: 'Teacher',
};

/** Words for the welcome cards and each role's login screen. */
export const ROLE_WORDS: Record<
  SignupRole,
  { card: string; login: string; description: string; create: string }
> = {
  student: {
    card: "I'm a Student",
    login: 'Student Login',
    description: 'See your attendance, results, notices and college updates.',
    create: 'Create student account',
  },
  parent: {
    card: "I'm a Parent",
    login: 'Parent Login',
    description: "Follow your child's attendance, results, fees and college notices.",
    create: 'Create parent account',
  },
  teacher: {
    card: "I'm a Teacher",
    login: 'Teacher Login',
    description: 'Manage your classes, attendance, marks and student updates.',
    create: 'Create teacher account',
  },
};

export const SIGNUP_ROLES: SignupRole[] = ['student', 'parent', 'teacher'];

export function asSignupRole(value: string | null | undefined): SignupRole | null {
  return value === 'student' || value === 'parent' || value === 'teacher' ? value : null;
}

/** The relationships offered when a parent links a child. */
export const RELATIONSHIP_OPTIONS: { value: GuardianRelationship; label: string }[] = [
  { value: 'father', label: 'Father' },
  { value: 'mother', label: 'Mother' },
  { value: 'guardian', label: 'Guardian' },
  { value: 'other', label: 'Other' },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_PATTERN = /^[1-9][0-9]{5}$/;

/** Login with an email or a 10-digit mobile number (A-164). */
export function loginProblem(value: string): string | null {
  const typed = value.trim();
  if (!typed) return 'Enter your email or mobile number.';
  if (typed.includes('@')) {
    return EMAIL_PATTERN.test(typed) ? null : 'Enter an email address like name@example.com.';
  }
  if (/[^0-9+\-\s()]/.test(typed) || typed.replace(/\D/g, '').length < 10) {
    return 'Enter your email or 10-digit mobile number.';
  }
  return null;
}

export function mobileProblem(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  if (!digits) return 'Enter your mobile number.';
  if (digits.length < 10 || /[^0-9+\-\s()]/.test(value)) return 'Enter a 10-digit mobile number.';
  return null;
}

export interface SignupFields {
  full_name: string;
  email: string;
  phone: string;
  password: string;
  confirm: string;
  enrollment_no: string;
  employee_no: string;
  department_id: string;
  designation: string;
}

export const EMPTY_SIGNUP_FIELDS: SignupFields = {
  full_name: '',
  email: '',
  phone: '',
  password: '',
  confirm: '',
  enrollment_no: '',
  employee_no: '',
  department_id: '',
  designation: '',
};

export interface ChildEntry {
  /** The parent names the child by admission number, or by the child's 6-digit code. */
  method: 'admission_no' | 'code';
  value: string;
  relationship: GuardianRelationship | '';
}

export const EMPTY_CHILD: ChildEntry = { method: 'admission_no', value: '', relationship: '' };
export const MAX_CHILDREN = 4;

/** Step 1 checks, the same for every role; the API validates everything again. */
export function detailsProblems(f: SignupFields): Partial<Record<string, string>> {
  const problems: Partial<Record<string, string>> = {};
  if (!f.full_name.trim()) problems.full_name = 'Enter your full name.';
  if (!EMAIL_PATTERN.test(f.email.trim())) problems.email = 'Enter a valid email address.';
  const phone = mobileProblem(f.phone);
  if (phone) problems.phone = phone;
  // Only name, mobile number, email and password are required (A-174); an admission
  // number or employee ID helps the college find the record but can be left out.
  const password = passwordProblem(f.password);
  if (password)
    problems.password = password === 'Enter a new password.' ? 'Choose a password.' : password;
  if (f.confirm !== f.password) problems.confirm = 'The passwords do not match.';
  else if (!f.confirm) problems.confirm = 'Type the password again.';
  return problems;
}

/** Step 2 (parents) checks, one entry per child; empty entries are skipped. */
export function childProblems(children: ChildEntry[]): Partial<Record<number, string>> {
  const problems: Partial<Record<number, string>> = {};
  children.forEach((child, index) => {
    const value = child.value.trim();
    if (!value && !child.relationship) return;
    if (!value) {
      problems[index] =
        child.method === 'code' ? "Enter the child's 6-digit code." : 'Enter the admission number.';
    } else if (child.method === 'code' && !CODE_PATTERN.test(value)) {
      problems[index] = 'The code has 6 digits.';
    } else if (!child.relationship) {
      problems[index] = 'Choose how you are related to this child.';
    }
  });
  return problems;
}

export function buildApplication(
  collegeId: string,
  role: SignupRole,
  f: SignupFields,
  children: ChildEntry[] = [],
  app?: SignupApplication['app'],
): SignupApplication {
  const base: SignupApplication = {
    college_id: collegeId,
    role,
    ...(app ? { app } : {}),
    full_name: f.full_name.trim(),
    email: f.email.trim(),
    phone: f.phone.trim(),
    password: f.password,
  };
  if (role === 'student') {
    if (f.enrollment_no.trim()) base.enrollment_no = f.enrollment_no.trim();
  } else if (role === 'teacher') {
    if (f.employee_no.trim()) base.employee_no = f.employee_no.trim();
    if (f.department_id) base.department_id = f.department_id;
    if (f.designation.trim()) base.designation = f.designation.trim();
  } else {
    const named: SignupChild[] = children
      .filter((c) => c.value.trim() && c.relationship)
      .map((c) =>
        c.method === 'code'
          ? { code: c.value.trim(), relationship: c.relationship as GuardianRelationship }
          : { admission_no: c.value.trim(), relationship: c.relationship as GuardianRelationship },
      );
    if (named.length) base.children = named;
  }
  return base;
}

/** "0:42" for a countdown in seconds. */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
