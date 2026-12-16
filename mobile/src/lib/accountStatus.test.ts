import { describe, expect, it } from 'vitest';
import { accountStatusWord } from './accountStatus';

describe('account status words', () => {
  it('uses the words students see', () => {
    expect(accountStatusWord('pending')).toBe('Waiting for College Approval');
    expect(accountStatusWord('active')).toBe('Approved');
    expect(accountStatusWord('rejected')).toBe('Not approved');
    expect(accountStatusWord('disabled')).toBe('Suspended');
  });
});
