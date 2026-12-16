/**
 * Fee management (Phase 5). These mirror the JSON from /admin/fees/* and /fees/*.
 * Every amount and status is computed by the server; the client never calculates a
 * balance. Amounts are rupees as numbers with up to two decimals.
 */

export type FeeCategory =
  'tuition' | 'exam' | 'laboratory' | 'development' | 'library' | 'hostel' | 'transport' | 'other';
/** Stored status. "overdue" is derived (display_status) from the due date. */
export type FeeStatus = 'unpaid' | 'partial' | 'paid' | 'waived';
export type FeeDisplayStatus = FeeStatus | 'overdue';
export type FeeStatusFilter = FeeStatus | 'overdue' | 'pending';
export type PaymentMethod = 'cash' | 'upi' | 'card' | 'netbanking' | 'cheque' | 'dd' | 'other';
export type VerificationStatus = 'verified' | 'pending_clearance' | 'bounced';
export type PaymentState = VerificationStatus | 'reversed';
export type AdjustmentKind = 'concession' | 'scholarship' | 'waiver';
export type StudentFeeVisibility = 'full' | 'status' | 'hidden';

export interface FeeStructure {
  id: string;
  academic_year_id: string;
  academic_year: string;
  course_id: string;
  course_code: string;
  course_name: string;
  semester_number: number | null;
  name: string;
  category: FeeCategory;
  amount: number;
  due_date: string | null;
  description: string | null;
  late_fee_amount: number | null;
  late_fee_grace_days: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  assigned_count: number;
  paid_count: number;
  collected: number;
  outstanding: number;
  overdue_count: number;
  applied_to_assigned?: number;
}

export interface FeeStructureInput {
  academic_year_id?: string;
  course_id?: string;
  semester_number?: number | null;
  name?: string;
  category?: FeeCategory;
  amount?: string;
  due_date?: string | null;
  description?: string | null;
  late_fee_amount?: string | null;
  late_fee_grace_days?: number | null;
  is_active?: boolean;
  apply_to_assigned?: boolean;
}

export interface AssignmentTarget {
  division_ids?: string[];
  student_ids?: string[];
}

export interface AssignmentPreview {
  structure: FeeStructure;
  students: {
    student_id: string;
    full_name: string;
    enrollment_no: string;
    roll_no: number | null;
    division_id: string;
    division_code: string;
    semester_number: number;
    already_assigned: boolean;
  }[];
  to_assign: number;
  already_assigned: number;
  total_amount: number;
}

export interface AssignmentResult {
  assigned: number;
  already_assigned: number;
  student_fee_ids: string[];
}

/** Amounts every fee row carries (server-computed). */
export interface FeeAmounts {
  amount_due: number;
  late_fee_total: number;
  concession: number;
  waived_amount: number;
  amount_paid: number;
  pending_clearance: number;
  balance: number;
  total_assigned: number;
  adjustments_total: number;
  payable_now: number;
  is_overdue: boolean;
  days_overdue: number;
  display_status: FeeDisplayStatus;
}

export interface StudentFee extends FeeAmounts {
  id: string;
  student_id: string;
  full_name: string;
  enrollment_no: string;
  course_id: string;
  course_code: string;
  division_id: string | null;
  division_code: string | null;
  fee_structure_id: string | null;
  name: string;
  category: FeeCategory;
  academic_year_id: string;
  academic_year: string;
  semester_number: number | null;
  due_date: string | null;
  status: FeeStatus;
  remarks: string | null;
  late_fee_amount: number | null;
  late_fee_grace_days: number;
  created_at: string;
  updated_at: string;
}

export interface FeePayment {
  id: string;
  student_fee_id: string;
  amount: number;
  paid_at: string;
  method: PaymentMethod;
  reference_no: string | null;
  receipt_no: string;
  status: 'completed' | 'reversed';
  verification_status: VerificationStatus;
  verified_at: string | null;
  bounce_reason: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
  /** Always "manual" for office entries; "gateway" is reserved for online payments. */
  source: 'manual' | 'gateway';
  payer_name: string | null;
  remarks?: string | null;
  created_at: string;
  fee_name: string;
  recorded_by_name?: string | null;
  verified_by_name?: string | null;
  reversed_by_name?: string | null;
  student_id?: string;
  full_name?: string;
  enrollment_no?: string;
  has_receipt?: boolean;
  /** The spec's word for families (S-37, A-201). */
  payment_status?: PortalPaymentStatus;
}

export interface FeeAdjustment {
  id: string;
  student_fee_id: string;
  kind: AdjustmentKind | 'late_fee';
  amount: number;
  reason: string;
  source?: 'manual' | 'late_fee_rule' | 'migration';
  status: 'approved' | 'reversed';
  approved_at: string;
  reversed_at?: string | null;
  reversal_reason?: string | null;
  approved_by_name?: string | null;
  reversed_by_name?: string | null;
  fee_name: string;
}

export interface FeeNotificationEvent {
  id: string;
  student_fee_id: string;
  kind: 'upcoming' | 'due_today' | 'overdue' | 'payment_confirmation' | 'balance_update';
  condition: Record<string, unknown>;
  notification_count: number;
  created_at: string;
}

export interface FeeTimelineItem {
  at: string;
  kind:
    | 'assigned'
    | 'payment'
    | 'cleared'
    | 'bounced'
    | 'reversed'
    | 'adjustment'
    | 'adjustment_reversed'
    | 'late_fee'
    | 'notification';
  text: string;
  by: string | null;
}

export interface StudentFeeDetail extends StudentFee {
  payments: FeePayment[];
  adjustments: FeeAdjustment[];
  notification_events: FeeNotificationEvent[];
  timeline: FeeTimelineItem[];
  can_cancel: boolean;
  today: string;
}

export type StudentFeeQuery = {
  status?: FeeStatusFilter | '';
  academic_year_id?: string;
  course_id?: string;
  semester_number?: number | string;
  division_id?: string;
  structure_id?: string;
  category?: FeeCategory | '';
  student_id?: string;
  q?: string;
  due_from?: string;
  due_to?: string;
  page?: number;
  page_size?: number;
};

export interface FeeListSummary {
  count: number;
  students: number;
  total_assigned: number;
  adjustments: number;
  collected: number;
  pending_clearance: number;
  outstanding: number;
  overdue_count: number;
  overdue_amount: number;
}

export interface FeePage<T, S> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
  summary: S;
  today?: string;
}

export interface ObligationInput {
  student_id: string;
  name: string;
  category: FeeCategory;
  amount: string;
  due_date?: string | null;
  academic_year_id?: string;
  semester_number?: number | null;
  remarks?: string | null;
  late_fee_amount?: string | null;
  late_fee_grace_days?: number | null;
}

export interface StudentFeeUpdate {
  due_date?: string | null;
  remarks?: string | null;
  name?: string;
  amount?: string;
  late_fee_amount?: string | null;
  late_fee_grace_days?: number | null;
}

export interface PaymentInput {
  amount: string;
  method: PaymentMethod;
  paid_on?: string;
  reference_no?: string;
  payer_name?: string;
  remarks?: string;
  /** One per submission: a retried submission returns the payment already recorded. */
  idempotency_key: string;
  confirm_duplicate?: boolean;
}

export interface PaymentResult {
  payment: FeePayment;
  fee: StudentFeeDetail;
  replayed: boolean;
}

export interface AdjustmentInput {
  kind: AdjustmentKind;
  /** Omit for a waiver of everything payable now. */
  amount?: string;
  reason: string;
}

export type PaymentQuery = {
  from?: string;
  to?: string;
  method?: PaymentMethod | '';
  state?: PaymentState | '';
  q?: string;
  student_id?: string;
  page?: number;
  page_size?: number;
};

export interface PaymentSummary {
  count: number;
  collected: number;
  pending_clearance: number;
  reversed_count: number;
  bounced_count: number;
}

export interface FeeReceipt {
  id: string;
  receipt_no: string;
  amount: number;
  paid_at: string;
  paid_on: string;
  method: PaymentMethod;
  method_label: string;
  reference_no: string | null;
  status: 'completed' | 'reversed';
  verification_status: VerificationStatus;
  state: 'valid' | 'pending_clearance' | 'bounced' | 'cancelled';
  note: string | null;
  amount_in_words: string;
  payer_name: string | null;
  received_by?: string | null;
  fee_name: string;
  academic_year: string;
  semester_number: number | null;
  student_name: string;
  enrollment_no: string;
  course_code: string;
  course_name: string;
  college_name: string;
  fee_total_assigned: number;
  fee_paid: number;
  fee_balance: number;
  as_of: string;
  recorded_at_office: boolean;
}

export interface PortalFeeSummary {
  total_assigned: number;
  adjustments: number;
  paid: number;
  pending_clearance: number;
  balance: number;
  overdue_amount: number;
  overdue_count: number;
  next_due_date: string | null;
}

export type PortalPaymentStatus = 'paid' | 'pending' | 'failed' | 'refunded';

export interface FeeCategoryTotal {
  category: FeeCategory;
  count: number;
  total: number;
  paid: number;
  balance: number;
}

export type PortalFeeView =
  | {
      visibility: 'full';
      student: { id: string; full_name: string; enrollment_no: string; course_code: string };
      today: string;
      summary: PortalFeeSummary;
      /** Totals per category (S-35). */
      by_category?: FeeCategoryTotal[];
      fees: StudentFee[];
      payments: FeePayment[];
      adjustments: FeeAdjustment[];
    }
  | {
      visibility: 'status';
      student: { id: string; full_name: string; enrollment_no: string; course_code: string };
      today: string;
      summary: { overdue_count: number; next_due_date: string | null; all_paid: boolean };
      fees: {
        id: string;
        name: string;
        category: FeeCategory;
        academic_year: string;
        due_date: string | null;
        display_status: FeeDisplayStatus;
      }[];
      payments: [];
    };

export interface PortalFeeChild {
  student_id: string;
  full_name: string;
  enrollment_no: string;
  visibility: StudentFeeVisibility;
  overdue_count: number;
  next_due_date: string | null;
  fee_count: number;
  total_assigned?: number;
  paid?: number;
  balance?: number;
}

export interface FeeReportTable {
  title: string;
  subtitle: string[];
  columns: string[];
  rows: (string | number | null)[][];
}

export interface OutstandingReport {
  kind: 'outstanding';
  today: string;
  status: string;
  fees: StudentFee[];
  totals: { count: number; outstanding: number; overdue: number };
  table: FeeReportTable;
}

export interface DefaulterRow {
  student_id: string;
  full_name: string;
  enrollment_no: string;
  course_code: string;
  division_code: string | null;
  overdue_fees: number;
  overdue_amount: number;
  pending_clearance: number;
  oldest_due_date: string;
  days_overdue: number;
  fee_names: string;
  guardian_name: string | null;
  guardian_phone: string | null;
  guardian_relationship: string | null;
}

export interface DefaultersReport {
  kind: 'defaulters';
  today: string;
  min_days: number;
  students: DefaulterRow[];
  totals: { students: number; overdue: number };
  table: FeeReportTable;
}

export interface CollectionsReport {
  kind: 'collections';
  from: string;
  to: string;
  method: PaymentMethod | null;
  payments: (FeePayment & { paid_on: string; state: string })[];
  by_method: { method: PaymentMethod; label: string; count: number; amount: number }[];
  totals: { collected: number; pending_clearance: number; count: number };
  table: FeeReportTable;
}

export interface StructuresReport {
  kind: 'structures';
  today: string;
  structures: {
    id: string;
    name: string;
    academic_year: string;
    course_code: string;
    semester_number: number | null;
    amount: number;
    due_date: string | null;
    is_active: boolean;
    assigned: number;
    total_assigned: number;
    adjustments: number;
    collected: number;
    outstanding: number;
    overdue: number;
  }[];
  table: FeeReportTable;
}

export type FeeReportKind = 'outstanding' | 'defaulters' | 'collections' | 'structures';

export interface DailyRunResult {
  date: string;
  late_fees_applied: number;
  reminders: { upcoming: number; due_today: number; overdue: number };
  notifications: number;
  reminders_enabled: boolean;
}
