import type {
  FeeCategory,
  FeeDisplayStatus,
  FeePayment,
  PaymentMethod,
} from '@educonnect/api-client';
import type { Tone } from '@educonnect/ui';

/**
 * Fee labels shared by the admin app and the portal. Every amount and status comes
 * from the server; these only name and format them.
 */

export const CATEGORY_LABEL: Record<FeeCategory, string> = {
  tuition: 'Tuition',
  exam: 'Examination',
  laboratory: 'Laboratory',
  development: 'Development',
  library: 'Library',
  hostel: 'Hostel',
  transport: 'Transport',
  other: 'Other',
};

export const FEE_STATUS_LABEL: Record<FeeDisplayStatus, string> = {
  unpaid: 'Unpaid',
  partial: 'Partially paid',
  paid: 'Paid',
  waived: 'Waived',
  overdue: 'Overdue',
};

export const FEE_STATUS_TONE: Record<FeeDisplayStatus, Tone> = {
  unpaid: 'warning',
  partial: 'info',
  paid: 'success',
  waived: 'neutral',
  overdue: 'danger',
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  netbanking: 'Bank transfer',
  cheque: 'Cheque',
  dd: 'Demand draft',
  other: 'Other',
};

export function paymentState(p: Pick<FeePayment, 'status' | 'verification_status'>): {
  label: string;
  tone: Tone;
} {
  if (p.status === 'reversed') return { label: 'Reversed', tone: 'neutral' };
  if (p.verification_status === 'bounced') return { label: 'Bounced', tone: 'danger' };
  if (p.verification_status === 'pending_clearance')
    return { label: 'Awaiting clearance', tone: 'warning' };
  return { label: 'Received', tone: 'success' };
}

/** ₹1,23,456.50 (paise shown only when present). */
export function rupees(value: number | string | null | undefined): string {
  const amount = Number(value ?? 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** Saves a downloaded file (receipt, report) through a temporary link. */
export function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
