/** Shared by the email verification screens, the route guard and the app layouts. */

export const emailStatusQueryKey = ['auth', 'email-status'] as const;

/** Pages an account waiting for approval may open (the API allows nothing else). */
export const LIMITED_PATHS = ['/', '/account', '/inbox', '/messages'];

export function isLimitedPath(pathname: string): boolean {
  return LIMITED_PATHS.includes(pathname.replace(/\/+$/, '') || '/');
}

/** Router state for the home page right after sign-up. */
export const WELCOME_STATE = { welcome: 'Account Created Successfully! Welcome to EduConnect!' };

/** The account status in the words students and parents see (spec S-09). */
export const ACCOUNT_STATUS_WORDS: Record<string, string> = {
  pending: 'Waiting for College Approval',
  active: 'Approved',
  rejected: 'Not approved',
  disabled: 'Suspended',
  invited: 'Invited',
};

export function accountStatusWord(status: string): string {
  return ACCOUNT_STATUS_WORDS[status] ?? status;
}

/** The student's class choice (A-195). */
export const myClassQueryKey = ['me', 'class'] as const;
