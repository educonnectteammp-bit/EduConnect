import { ApiClientError, type Role, type SignInApp } from '@educonnect/api-client';

const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: 'Super administrator',
  COLLEGE_ADMIN: 'College administrator',
  TEACHER: 'Teacher',
  STUDENT: 'Student',
  PARENT: 'Parent',
};

export function roleLabel(role: Role): string {
  return ROLE_LABELS[role] ?? role;
}

const APP_LABELS: Record<SignInApp, string> = {
  staff: 'Staff dashboard',
  portal: 'Parent & student portal',
  mobile: 'Mobile app',
};

export function appLabel(app: SignInApp): string {
  return APP_LABELS[app] ?? app;
}

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const dateOnly = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' });

export function formatDateTime(value: string | null | undefined, empty = 'Never'): string {
  if (!value) return empty;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTime.format(date);
}

export function formatDate(value: string | null | undefined, empty = '–'): string {
  if (!value) return empty;
  // Plain dates ("2026-06-01") are calendar days, not instants: avoid timezone shifts.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateOnly.format(date);
}

/** "Chrome on Windows"-style summary of a user agent string. */
export function describeUserAgent(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\//.test(userAgent)
      ? 'Opera'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Firefox\//.test(userAgent)
          ? 'Firefox'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : null;
  const os = /Windows/.test(userAgent)
    ? 'Windows'
    : /Android/.test(userAgent)
      ? 'Android'
      : /iPhone|iPad/.test(userAgent)
        ? 'iOS'
        : /Mac OS X/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? 'Unknown device';
}

/**
 * Where to go after signing in. Only same-app paths are accepted, so a crafted
 * ?next= link cannot send someone to another site.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return fallback;
  }
  if (/^\/(login|forgot-password|reset-password)\b/.test(next)) return fallback;
  return next;
}

/** Message to show for a failed request (the API's messages are written for people). */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  return 'Something went wrong. Please try again.';
}

/** Why the previous session ended, for the sign-in screen. */
export function sessionEndMessage(reason: string | null): string | null {
  switch (reason) {
    case null:
    case undefined:
      return null;
    case 'signed_out_by_user':
      return 'You have signed out.';
    case 'session_ended':
      return 'You were signed out. Sign in again to continue.';
    case 'session_revoked':
      return 'This session was ended from another device or by an administrator. Sign in again to continue.';
    case 'account_disabled':
      return 'This account has been deactivated. Contact the college office.';
    case 'institution_inactive':
      return "Your institution's EduConnect access is currently inactive.";
    default:
      return 'Your session has expired. Sign in again to continue.';
  }
}

/** Badge tone for a record status (active, disabled, invited…). */
export function statusTone(status: string): 'success' | 'danger' | 'info' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'disabled' || status === 'inactive' || status === 'suspended') return 'danger';
  if (status === 'invited') return 'info';
  return 'neutral';
}

/** "class_teacher" -> "Class teacher". */
export function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ');
}

/** Divisions are named within their semester ("A", "B"): show them as "Division A". */
export function divisionLabel(name: string): string {
  return /^div/i.test(name) ? name : `Division ${name}`;
}
