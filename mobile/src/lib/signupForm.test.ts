import { describe, expect, it } from 'vitest';
import {
  asLoginRole,
  buildApplication,
  childProblems,
  countdown,
  EMPTY_CHILD,
  EMPTY_FORM,
  loginProblem,
  passwordStrength,
  signupProblems,
} from './signupForm';

describe('login role', () => {
  it('accepts only the three roles', () => {
    expect(asLoginRole('student')).toBe('student');
    expect(asLoginRole(['teacher'])).toBe('teacher');
    expect(asLoginRole('admin')).toBeNull();
    expect(asLoginRole(undefined)).toBeNull();
  });
});

describe('login with email or mobile number', () => {
  it('accepts an email or a 10-digit number', () => {
    expect(loginProblem('neha@example.org')).toBeNull();
    expect(loginProblem('98765 43210')).toBeNull();
    expect(loginProblem('+91 98765-43210')).toBeNull();
    expect(loginProblem('')).toBe('Enter your email or mobile number.');
    expect(loginProblem('98765')).toBe('Enter your email or 10-digit mobile number.');
    expect(loginProblem('neha@')).toBe('Enter a valid email address.');
  });
});

describe('create account form', () => {
  it('needs only name, mobile number, email and password for every role', () => {
    const required = ['confirm', 'email', 'full_name', 'password', 'phone'];
    for (const role of ['student', 'parent', 'teacher'] as const) {
      expect(Object.keys(signupProblems(role, EMPTY_FORM)).sort()).toEqual(required);
    }
  });

  it('checks the password and its confirmation', () => {
    const form = { ...EMPTY_FORM, password: 'short', confirm: 'other' };
    expect(signupProblems('parent', form).password).toBe('Use at least 10 characters.');
    expect(signupProblems('parent', form).confirm).toBe('The passwords do not match.');
    expect(passwordStrength('short')).toBe('Weak');
    expect(passwordStrength('goodpassword1')).toBe('Okay');
    expect(passwordStrength('Good-Password-12')).toBe('Strong');
  });

  it('builds what the API expects, with children by admission number or code', () => {
    const form = {
      ...EMPTY_FORM,
      full_name: ' Sunil Patil ',
      email: 'sunil@example.org',
      phone: '9811122233',
      password: 'Good-passw0rd',
      confirm: 'Good-passw0rd',
    };
    expect(signupProblems('parent', form)).toEqual({});
    const children = [
      { ...EMPTY_CHILD, value: '2501002' },
      { method: 'code' as const, value: '731005', relationship: 'mother' as const },
      { ...EMPTY_CHILD, value: '  ' },
    ];
    expect(childProblems(children)).toEqual({});
    expect(childProblems([{ ...EMPTY_CHILD, method: 'code', value: '123' }])).toEqual({
      0: 'The code has 6 digits.',
    });
    expect(buildApplication('col-a', 'parent', form, children)).toEqual({
      college_id: 'col-a',
      role: 'parent',
      // The phone app signs in with app "mobile" straight after creating the account.
      app: 'mobile',
      full_name: 'Sunil Patil',
      email: 'sunil@example.org',
      phone: '9811122233',
      password: 'Good-passw0rd',
      children: [
        { admission_no: '2501002', relationship: 'father' },
        { code: '731005', relationship: 'mother' },
      ],
    });
    expect(
      buildApplication('col-a', 'student', { ...form, enrollment_no: '2501002' }),
    ).toMatchObject({ role: 'student', enrollment_no: '2501002' });
    // Left out when not given.
    expect(buildApplication('col-a', 'teacher', form)).not.toHaveProperty('employee_no');
    expect(buildApplication('col-a', 'student', form)).not.toHaveProperty('enrollment_no');
  });

  it('shows the resend countdown as minutes and seconds', () => {
    expect(countdown(60)).toBe('1:00');
    expect(countdown(9)).toBe('0:09');
    expect(countdown(-3)).toBe('0:00');
  });
});
