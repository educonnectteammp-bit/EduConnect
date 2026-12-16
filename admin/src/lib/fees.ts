import type {
  FeeCategory,
  FeeStatusFilter,
  PaymentMethod,
  StudentFeeQuery,
} from '@educonnect/api-client';

export {
  CATEGORY_LABEL,
  FEE_STATUS_LABEL,
  FEE_STATUS_TONE,
  METHOD_LABEL,
  paymentState,
  rupees,
} from '@educonnect/screens';

/** Labels and query keys for the fee screens. Amounts always come from the server. */

export const FEE_CATEGORIES: FeeCategory[] = [
  'tuition',
  'exam',
  'laboratory',
  'development',
  'library',
  'hostel',
  'transport',
  'other',
];

export const PAYMENT_METHODS: PaymentMethod[] = [
  'cash',
  'upi',
  'card',
  'netbanking',
  'cheque',
  'dd',
  'other',
];

/** Status filters for fee lists and reports (overdue is derived from the due date). */
export const STATUS_FILTERS: { value: FeeStatusFilter; label: string }[] = [
  { value: 'pending', label: 'Pending (unpaid or part paid)' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'partial', label: 'Partially paid' },
  { value: 'paid', label: 'Paid' },
  { value: 'waived', label: 'Waived' },
];

/** Methods whose money counts only after the bank clears it. */
export const CLEARANCE_METHODS: PaymentMethod[] = ['cheque', 'dd'];
/** Methods that need a transaction / instrument number. */
export const REFERENCE_METHODS: PaymentMethod[] = ['upi', 'card', 'netbanking', 'cheque', 'dd'];

export function referenceLabel(method: PaymentMethod): string {
  if (method === 'cheque') return 'Cheque number';
  if (method === 'dd') return 'Demand draft number';
  if (method === 'upi') return 'UPI transaction ID (UTR)';
  if (method === 'card') return 'Card transaction ID';
  return 'Bank reference';
}

/** A fresh key per payment submission so a retried request is not recorded twice. */
export function newSubmissionKey(): string {
  return crypto.randomUUID();
}

export const feeKeys = {
  all: ['fees'] as const,
  structures: (query: object) => ['fees', 'structures', query] as const,
  structure: (id: string) => ['fees', 'structure', id] as const,
  studentFees: (query: StudentFeeQuery) => ['fees', 'student-fees', query] as const,
  studentFee: (id: string) => ['fees', 'student-fee', id] as const,
  payments: (query: object) => ['fees', 'payments', query] as const,
  report: (kind: string, query: object) => ['fees', 'report', kind, query] as const,
  portalOverview: ['fees', 'portal'] as const,
  portalStudent: (id: string) => ['fees', 'portal', id] as const,
};
