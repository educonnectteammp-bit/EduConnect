/** The account status in the words students and parents see (spec S-09); the same words
 * as the web (packages/screens/src/accountState.ts). */
const WORDS: Record<string, string> = {
  pending: 'Waiting for College Approval',
  active: 'Approved',
  rejected: 'Not approved',
  disabled: 'Suspended',
  invited: 'Invited',
};

export function accountStatusWord(status: string): string {
  return WORDS[status] ?? status;
}
