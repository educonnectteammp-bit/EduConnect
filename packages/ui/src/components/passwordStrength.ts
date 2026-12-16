export type PasswordStrength = 'weak' | 'fair' | 'strong';

/** A rough strength guide for the meter (the API enforces the actual rule). */
export function passwordStrength(value: string): PasswordStrength | null {
  if (!value) return null;
  let score = 0;
  if (value.length >= 10) score += 1;
  if (value.length >= 14) score += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
  if (/\d/.test(value)) score += 1;
  if (/[^A-Za-z0-9]/.test(value)) score += 1;
  if (value.length < 10 || !/[A-Za-z]/.test(value) || !/\d/.test(value)) return 'weak';
  return score >= 4 ? 'strong' : 'fair';
}
