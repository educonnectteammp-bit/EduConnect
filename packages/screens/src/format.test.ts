import { ApiClientError } from '@educonnect/api-client';
import { describe, expect, it } from 'vitest';
import {
  describeUserAgent,
  errorMessage,
  roleLabel,
  safeNextPath,
  sessionEndMessage,
  statusTone,
  titleCase,
} from './format';
import { passwordProblem } from './password';

describe('safeNextPath', () => {
  it.each([
    ['/students/1?tab=fees', '/students/1?tab=fees'],
    ['/users', '/users'],
  ])('keeps in-app path %s', (next, expected) => {
    expect(safeNextPath(next)).toBe(expected);
  });

  it.each([
    null,
    '',
    'https://evil.example',
    '//evil.example/x',
    String.raw`/\evil.example`,
    'javascript:alert(1)',
    '/login?next=/users',
    '/reset-password',
  ])('falls back to home for %s', (next) => {
    expect(safeNextPath(next)).toBe('/');
  });
});

describe('passwordProblem (mirrors the API policy)', () => {
  it.each([
    ['', 'Enter a new password.'],
    ['short1', 'Use at least 10 characters.'],
    ['onlyletterss', 'Include at least one letter and one number.'],
    ['1234567890', 'Include at least one letter and one number.'],
    [`a1${'x'.repeat(127)}`, 'Use at most 128 characters.'],
  ])('rejects %j', (value, message) => {
    expect(passwordProblem(value)).toBe(message);
  });

  it('accepts a compliant password', () => {
    expect(passwordProblem('Correct-pass1')).toBeNull();
  });
});

describe('labels', () => {
  it('names roles, statuses and devices for people', () => {
    expect(roleLabel('COLLEGE_ADMIN')).toBe('College administrator');
    expect(titleCase('class_teacher')).toBe('Class teacher');
    expect(statusTone('active')).toBe('success');
    expect(statusTone('disabled')).toBe('danger');
    expect(statusTone('graduated')).toBe('neutral');
    expect(
      describeUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
      ),
    ).toBe('Chrome on Windows');
    expect(describeUserAgent(null)).toBe('Unknown device');
  });

  it('explains why a session ended without exposing internals', () => {
    expect(sessionEndMessage(null)).toBeNull();
    expect(sessionEndMessage('signed_out_by_user')).toBe('You have signed out.');
    expect(sessionEndMessage('account_disabled')).toMatch(/deactivated/);
    expect(sessionEndMessage('invalid_refresh_token')).toMatch(/expired/);
    expect(errorMessage(new ApiClientError('Nope.', { code: 'x', status: 400 }))).toBe('Nope.');
    expect(errorMessage(new Error('stack details'))).toBe(
      'Something went wrong. Please try again.',
    );
  });
});
