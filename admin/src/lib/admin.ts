import { ApiClientError, type Permission, type StudentStatus } from '@educonnect/api-client';
import { errorMessage, titleCase } from '@educonnect/screens';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

export const PAGE_SIZE = 25;

/** First message per field from a 422/409 response (for inline form errors). */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  if (!(error instanceof ApiClientError)) return {};
  const out: Record<string, string> = {};
  for (const [field, messages] of Object.entries(error.fieldErrors)) {
    if (messages[0]) out[field] = messages[0];
  }
  return out;
}

/** Error text for a toast or an alert, without repeating per-field messages. */
export function problemText(error: unknown): string {
  if (error instanceof ApiClientError && error.code === 'in_use') {
    const reasons = (error.details as { reasons?: string[] } | undefined)?.reasons ?? [];
    // The server's message may already list the reasons; add only the missing ones.
    return [error.message, ...reasons.filter((r) => !error.message.includes(r))].join(' ');
  }
  return errorMessage(error);
}

export function isPossibleDuplicate(error: unknown): error is ApiClientError {
  return error instanceof ApiClientError && error.code === 'possible_duplicate';
}

export function duplicateMatches<T = Record<string, unknown>>(error: ApiClientError): T[] {
  const details = error.details as { matches?: T[] } | undefined;
  return Array.isArray(details?.matches) ? details.matches : [];
}

/** Turns "" into null so optional fields are cleared rather than sent as empty text. */
export function blankToNull<T extends Record<string, unknown>>(values: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    out[key] = typeof value === 'string' && value.trim() === '' ? null : value;
  }
  return out as T;
}

/**
 * List state kept in the URL (?q=&page=&sort=&<filter>=) so it survives reloads and
 * can be shared. Changing a search, filter or sort goes back to page 1.
 */
export function useListState(defaultSort: string, filterNames: readonly string[] = []) {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const sort = params.get('sort') ?? defaultSort;
  const filterKey = filterNames.map((name) => `${name}=${params.get(name) ?? ''}`).join('&');
  const filters = useMemo(() => {
    const out: Record<string, string> = {};
    for (const name of filterNames) out[name] = params.get(name) ?? '';
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterKey captures the values
  }, [filterKey]);

  const update = useCallback(
    (changes: Record<string, string | number | null>, keepPage = false) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(changes)) {
            if (value === null || value === '') next.delete(key);
            else next.set(key, String(value));
          }
          if (!keepPage) next.delete('page');
          return next;
        },
        { replace: false },
      );
    },
    [setParams],
  );

  return {
    q,
    page,
    sort,
    filters,
    setQuery: (value: string) => update({ q: value.trim() }),
    setSort: (value: string) => update({ sort: value === defaultSort ? null : value }),
    setPage: (value: number) => update({ page: value === 1 ? null : value }, true),
    setFilter: (name: string, value: string) => update({ [name]: value }),
    setFilters: (changes: Record<string, string>) => update(changes),
    clear: () => setParams(new URLSearchParams()),
    /** Query for the API: only the values that are set. */
    query: { q: q || undefined, sort, page, page_size: PAGE_SIZE, ...nonEmpty(filters) },
    isFiltered: q !== '' || Object.values(filters).some(Boolean),
  };
}

function nonEmpty(values: Record<string, string>) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ''));
}

export function formatMoney(value: number | string | null | undefined): string {
  const amount = Number(value ?? 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatNumber(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : new Intl.NumberFormat('en-IN').format(value);
}

export const STUDENT_STATUSES: StudentStatus[] = [
  'active',
  'inactive',
  'suspended',
  'graduated',
  'dropped',
];

const PERMISSION_LABELS: Partial<Record<Permission, string>> = {
  'announcements.manage': 'Publish announcements',
  'attendance.correct': 'Correct attendance after the edit window',
  'forms.read': 'View forms and submissions',
  'forms.manage': 'Create and manage forms',
  'fees.read': 'View fee records',
  'marks.publish': 'Publish results',
  'parents.read': 'View parent contacts',
  'signups.approve': 'Approve sign-up requests',
};

/** Plain-language names for the permissions that can be granted to teachers. */
export const permissionLabel = (permission: Permission) =>
  PERMISSION_LABELS[permission] ?? permission;

const AUDIT_ACTIONS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
};

/** "exam.results_published" → "Exam: results published" for the audit log. */
export function auditActionLabel(action: string): string {
  const known = AUDIT_ACTIONS[action];
  if (known) return known;
  const [area = '', ...rest] = action.split('.');
  return [titleCase(area), rest.join(' ').replace(/_/g, ' ')].filter(Boolean).join(': ');
}
