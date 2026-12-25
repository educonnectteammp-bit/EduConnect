import {
  ApiClientError,
  type AdjustmentKind,
  type FeeAdjustment,
  type FeePayment,
  type PaymentMethod,
  type StudentFeeDetail,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DescriptionList,
  DialogPresence,
  EmptyState,
  SelectField,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BadgePercent,
  FileDown,
  Pencil,
  Wallet,
  XCircle,
  History,
  IndianRupee,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import { fieldErrorsOf, isPossibleDuplicate, problemText } from '../../lib/admin';
import { saveFile } from '../../lib/attendance';
import {
  CATEGORY_LABEL,
  CLEARANCE_METHODS,
  FEE_STATUS_LABEL,
  FEE_STATUS_TONE,
  METHOD_LABEL,
  PAYMENT_METHODS,
  REFERENCE_METHODS,
  feeKeys,
  newSubmissionKey,
  paymentState,
  referenceLabel,
  rupees,
} from '../../lib/fees';

const ADJUSTMENT_LABEL: Record<FeeAdjustment['kind'], string> = {
  concession: 'Concession',
  scholarship: 'Scholarship',
  waiver: 'Waiver',
  late_fee: 'Late fee',
};

type Dialog =
  | { kind: 'pay' }
  | { kind: 'adjust' }
  | { kind: 'edit' }
  | { kind: 'cancel' }
  | { kind: 'bounce'; payment: FeePayment }
  | { kind: 'reverse-payment'; payment: FeePayment }
  | { kind: 'reverse-adjustment'; adjustment: FeeAdjustment }
  | null;

/** One student's fee: amounts, payments, adjustments and everything that happened. */
export function StudentFeeDetailPage() {
  const { feeId = '' } = useParams();
  const { api, can } = useAuth();
  const fee = useQuery({
    queryKey: feeKeys.studentFee(feeId),
    queryFn: ({ signal }) => api.fees.studentFees.get(feeId, signal),
  });
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);

  if (!fee.data) {
    return (
      <QueryBlock
        query={fee}
        label="fee"
        page={{ title: 'Student fee', crumbs: [{ label: 'Fees', to: '/fees' }] }}
      >
        {() => null}
      </QueryBlock>
    );
  }
  const data = fee.data;
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Fees', to: '/fees' }, { label: data.full_name }]}
        person={data.full_name}
        title={`${data.name} · ${data.full_name}`}
        description={`${data.enrollment_no} · ${data.course_code}${data.division_code ? ` ${data.division_code}` : ''} · ${data.academic_year}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {can('fees.adjust') && data.payable_now > 0 ? (
              <Button
                variant="secondary"
                leadingIcon={<BadgePercent className="size-4" aria-hidden />}
                onClick={() => setDialog({ kind: 'adjust' })}
              >
                Add concession or waiver
              </Button>
            ) : null}
            <Button
              leadingIcon={<Wallet className="size-4" aria-hidden />}
              disabled={data.payable_now <= 0}
              onClick={() => setDialog({ kind: 'pay' })}
            >
              Record payment
            </Button>
          </div>
        }
      />
      <div className="grid gap-6">
        <FeePosition
          fee={data}
          onEdit={() => setDialog({ kind: 'edit' })}
          onCancel={() => setDialog({ kind: 'cancel' })}
        />
        <PaymentsCard fee={data} setDialog={setDialog} />
        <AdjustmentsCard fee={data} canAdjust={can('fees.adjust')} setDialog={setDialog} />
        <TimelineCard fee={data} />
        <DialogPresence>
          {dialog?.kind === 'pay' ? <PaymentModal fee={data} onClose={close} /> : null}
        </DialogPresence>
        <DialogPresence>
          {dialog?.kind === 'adjust' ? <AdjustmentModal fee={data} onClose={close} /> : null}
        </DialogPresence>
        <DialogPresence>
          {dialog?.kind === 'edit' ? <EditFeeModal fee={data} onClose={close} /> : null}
        </DialogPresence>
        <DialogPresence>
          {dialog && dialog.kind !== 'pay' && dialog.kind !== 'adjust' && dialog.kind !== 'edit' ? (
            <ReasonAction fee={data} dialog={dialog} onClose={close} />
          ) : null}
        </DialogPresence>
      </div>
    </>
  );
}

function FeePosition({
  fee,
  onEdit,
  onCancel,
}: {
  fee: StudentFeeDetail;
  onEdit(): void;
  onCancel(): void;
}) {
  return (
    <Card>
      <CardHeader
        icon={IndianRupee}
        tone="accent"
        title={
          <span className="flex flex-wrap items-center gap-2">
            Fee position
            <Badge tone={FEE_STATUS_TONE[fee.display_status]}>
              {FEE_STATUS_LABEL[fee.display_status]}
            </Badge>
          </span>
        }
        description={`As of ${formatDate(fee.today)}. Pending = assigned − verified payments − approved adjustments.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              size="sm"
              leadingIcon={<Pencil className="size-4" aria-hidden />}
              onClick={onEdit}
            >
              Edit fee
            </Button>
            {fee.can_cancel ? (
              <Button
                variant="ghost"
                size="sm"
                leadingIcon={<XCircle className="size-4" aria-hidden />}
                onClick={onCancel}
              >
                Cancel fee
              </Button>
            ) : null}
          </div>
        }
      />
      <CardBody className="grid gap-6 lg:grid-cols-2">
        <DescriptionList
          items={[
            { label: 'Fee', value: `${fee.name} (${CATEGORY_LABEL[fee.category]})` },
            {
              label: 'Student',
              value: (
                <Link to={`/students/${fee.student_id}`} className="text-brand-700 hover:underline">
                  {fee.full_name} · {fee.enrollment_no}
                </Link>
              ),
            },
            {
              label: 'Due date',
              value: fee.due_date ? (
                <>
                  {formatDate(fee.due_date)}
                  {fee.is_overdue ? (
                    <span className="ml-2 text-danger">
                      {fee.days_overdue} day{fee.days_overdue === 1 ? '' : 's'} overdue
                    </span>
                  ) : null}
                </>
              ) : (
                'No due date'
              ),
            },
            {
              label: 'Late fee rule',
              value: fee.late_fee_amount
                ? `${rupees(fee.late_fee_amount)} once, ${fee.late_fee_grace_days} day${fee.late_fee_grace_days === 1 ? '' : 's'} after the due date`
                : 'None',
            },
            ...(fee.remarks ? [{ label: 'Note', value: fee.remarks }] : []),
          ]}
        />
        <dl className="grid content-start gap-2.5 rounded-tile bg-accent-soft/60 p-5 text-sm tabular-nums">
          <Amount label="Fee amount" value={fee.amount_due} />
          {fee.late_fee_total ? <Amount label="Late fee" value={fee.late_fee_total} /> : null}
          <Amount label="Total assigned" value={fee.total_assigned} strong />
          {fee.concession ? (
            <Amount label="Concessions and scholarships" value={-fee.concession} />
          ) : null}
          {fee.waived_amount ? <Amount label="Waived" value={-fee.waived_amount} /> : null}
          <Amount label="Received (verified)" value={-fee.amount_paid} />
          <div className="border-t border-accent-line pt-3 text-base">
            <Amount label="Balance" value={fee.balance} strong />
          </div>
          {fee.pending_clearance ? (
            <p className="text-xs text-ink-muted">
              {rupees(fee.pending_clearance)} in cheques or drafts is waiting for the bank and is
              not counted yet. {rupees(fee.payable_now)} can still be received.
            </p>
          ) : null}
        </dl>
      </CardBody>
    </Card>
  );
}

function Amount({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div
      className={`flex justify-between gap-4 ${strong ? 'font-semibold text-ink' : 'text-ink-muted'}`}
    >
      <dt>{label}</dt>
      <dd>{value < 0 ? `− ${rupees(-value)}` : rupees(value)}</dd>
    </div>
  );
}

function PaymentsCard({ fee, setDialog }: { fee: StudentFeeDetail; setDialog(d: Dialog): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const receipt = useMutation({
    mutationFn: (p: FeePayment) => api.fees.receiptPdf(p.id),
    onSuccess: ({ blob, fileName }, p) =>
      saveFile(blob, fileName ?? `receipt-${p.receipt_no.replaceAll('/', '-')}.pdf`),
    onError: (e) => toast.error('The receipt could not be downloaded', problemText(e)),
  });
  const clear = useMutation({
    mutationFn: (p: FeePayment) => api.fees.payments.clear(p.id),
    onSuccess: (result) => {
      queryClient.setQueryData(feeKeys.studentFee(fee.id), result.fee);
      void queryClient.invalidateQueries({ queryKey: feeKeys.all });
      toast.success(`Receipt ${result.payment.receipt_no} marked cleared`);
    },
    onError: (e) => toast.error('Not marked cleared', problemText(e)),
  });

  return (
    <Card>
      <CardHeader
        icon={Wallet}
        tone="success"
        title="Payments"
        description="Money received at the college office. These are office entries, not online payments."
      />
      {fee.payments.length === 0 ? (
        <EmptyState
          icon={<Wallet className="size-5" aria-hidden />}
          title="No payments recorded"
          description="Record a payment when the student or a parent pays at the office."
        />
      ) : (
        <Table caption="Payments">
          <thead>
            <tr>
              <Th>Receipt</Th>
              <Th>Received</Th>
              <Th>Method</Th>
              <Th className="text-right">Amount</Th>
              <Th>State</Th>
              <Th>
                <span className="sr-only">Actions</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {fee.payments.map((p) => {
              const state = paymentState(p);
              const pending =
                p.status === 'completed' && p.verification_status === 'pending_clearance';
              const reversible = p.status === 'completed' && p.verification_status !== 'bounced';
              return (
                <Tr key={p.id}>
                  <Td>
                    <span className="font-medium text-ink">{p.receipt_no}</span>
                    {p.recorded_by_name ? (
                      <span className="block text-xs text-ink-muted">by {p.recorded_by_name}</span>
                    ) : null}
                  </Td>
                  <Td>
                    {formatDateTime(p.paid_at)}
                    {p.payer_name ? (
                      <span className="block text-xs text-ink-muted">Paid by {p.payer_name}</span>
                    ) : null}
                  </Td>
                  <Td>
                    {METHOD_LABEL[p.method]}
                    {p.reference_no ? (
                      <span className="block text-xs text-ink-muted">{p.reference_no}</span>
                    ) : null}
                  </Td>
                  <Td className="text-right tabular-nums">{rupees(p.amount)}</Td>
                  <Td>
                    <Badge tone={state.tone}>{state.label}</Badge>
                    {p.bounce_reason ? (
                      <span className="block text-xs text-ink-muted">{p.bounce_reason}</span>
                    ) : null}
                    {p.reversal_reason ? (
                      <span className="block text-xs text-ink-muted">{p.reversal_reason}</span>
                    ) : null}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap justify-end gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Download receipt ${p.receipt_no}`}
                        leadingIcon={<FileDown className="size-4" aria-hidden />}
                        loading={receipt.isPending && receipt.variables?.id === p.id}
                        onClick={() => receipt.mutate(p)}
                      >
                        Receipt
                      </Button>
                      {pending ? (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={clear.isPending && clear.variables?.id === p.id}
                            onClick={() => clear.mutate(p)}
                          >
                            Mark cleared
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDialog({ kind: 'bounce', payment: p })}
                          >
                            Mark bounced
                          </Button>
                        </>
                      ) : null}
                      {reversible ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDialog({ kind: 'reverse-payment', payment: p })}
                        >
                          Reverse
                        </Button>
                      ) : null}
                    </div>
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

function AdjustmentsCard({
  fee,
  canAdjust,
  setDialog,
}: {
  fee: StudentFeeDetail;
  canAdjust: boolean;
  setDialog(d: Dialog): void;
}) {
  if (fee.adjustments.length === 0) return null;
  return (
    <Card>
      <CardHeader
        icon={BadgePercent}
        title="Adjustments"
        description="Approved concessions, scholarships, waivers and late fees. Each one keeps its reason and who approved it."
      />
      <Table caption="Adjustments">
        <thead>
          <tr>
            <Th>Kind</Th>
            <Th>Reason</Th>
            <Th className="text-right">Amount</Th>
            <Th>Approved</Th>
            <Th>
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {fee.adjustments.map((a) => (
            <Tr key={a.id}>
              <Td>
                {ADJUSTMENT_LABEL[a.kind]}
                {a.status === 'reversed' ? <Badge className="ml-2">Reversed</Badge> : null}
              </Td>
              <Td>
                {a.reason}
                {a.reversal_reason ? (
                  <span className="block text-xs text-ink-muted">
                    Reversed{a.reversed_by_name ? ` by ${a.reversed_by_name}` : ''}:{' '}
                    {a.reversal_reason}
                  </span>
                ) : null}
              </Td>
              <Td className="text-right tabular-nums">
                {a.kind === 'late_fee' ? '+ ' : '− '}
                {rupees(a.amount)}
              </Td>
              <Td>
                {formatDate(a.approved_at)}
                <span className="block text-xs text-ink-muted">
                  {a.approved_by_name ?? (a.source === 'late_fee_rule' ? 'Late fee rule' : '')}
                </span>
              </Td>
              <Td>
                {canAdjust && a.status === 'approved' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDialog({ kind: 'reverse-adjustment', adjustment: a })}
                  >
                    Reverse
                  </Button>
                ) : null}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function TimelineCard({ fee }: { fee: StudentFeeDetail }) {
  return (
    <Card>
      <CardHeader
        icon={History}
        tone="info"
        title="History"
        description="Everything recorded against this fee, including reminders sent to parents."
      />
      <CardBody>
        {fee.timeline.length === 0 ? (
          <p className="text-sm text-ink-muted">Nothing recorded yet.</p>
        ) : (
          <ol className="grid gap-3">
            {fee.timeline.map((item, index) => (
              <li
                key={`${item.at}-${index}`}
                className="grid gap-0.5 text-sm sm:grid-cols-[12rem_1fr]"
              >
                <time className="text-ink-muted" dateTime={item.at}>
                  {formatDateTime(item.at)}
                </time>
                <span className="text-ink">
                  {item.text}
                  {item.by ? <span className="text-ink-muted"> · {item.by}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}

function useFeeUpdated(feeId: string) {
  const queryClient = useQueryClient();
  return (fee?: StudentFeeDetail) => {
    if (fee) queryClient.setQueryData(feeKeys.studentFee(feeId), fee);
    void queryClient.invalidateQueries({ queryKey: feeKeys.all });
  };
}

function today(fee: StudentFeeDetail) {
  return fee.today;
}

function PaymentModal({ fee, onClose }: { fee: StudentFeeDetail; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const updated = useFeeUpdated(fee.id);
  // One key for this form: a double click or a retry after a lost response is
  // answered with the payment already recorded instead of a second one.
  const [submissionKey] = useState(newSubmissionKey);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [form, setForm] = useState({
    amount: String(fee.payable_now),
    method: 'cash' as PaymentMethod,
    paid_on: today(fee),
    reference_no: '',
    payer_name: '',
    remarks: '',
  });
  const set = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setConfirmDuplicate(false);
  };
  const save = useMutation({
    mutationFn: (confirm: boolean) =>
      api.fees.studentFees.recordPayment(fee.id, {
        amount: form.amount,
        method: form.method,
        paid_on: form.paid_on,
        reference_no: form.reference_no || undefined,
        payer_name: form.payer_name || undefined,
        remarks: form.remarks || undefined,
        idempotency_key: submissionKey,
        confirm_duplicate: confirm || undefined,
      }),
    onSuccess: (result) => {
      updated(result.fee);
      const p = result.payment;
      toast.success(
        result.replayed
          ? `Already recorded as receipt ${p.receipt_no}`
          : `Receipt ${p.receipt_no} issued`,
        p.verification_status === 'pending_clearance'
          ? 'The cheque counts once it is marked cleared.'
          : `Balance now ${rupees(result.fee.balance)}.`,
      );
      onClose();
    },
    onError: (error) => {
      if (isPossibleDuplicate(error)) setConfirmDuplicate(true);
    },
  });
  const errors = fieldErrorsOf(save.error);
  const duplicate = confirmDuplicate && isPossibleDuplicate(save.error) ? save.error : null;
  const clearance = CLEARANCE_METHODS.includes(form.method);
  const needsReference = REFERENCE_METHODS.includes(form.method);
  const generalError =
    save.isError && !duplicate && Object.keys(errors).length === 0
      ? problemText(save.error)
      : undefined;

  return (
    <FormModal
      open
      size="lg"
      title={`Record a payment for ${fee.full_name}`}
      description={`${fee.name}. Up to ${rupees(fee.payable_now)} can be received.`}
      submitLabel={duplicate ? 'Record as a separate payment' : 'Record payment and issue receipt'}
      busy={save.isPending}
      error={generalError}
      onSubmit={() => save.mutate(Boolean(duplicate))}
      onClose={onClose}
    >
      <Alert tone="info" title="Office payment">
        Use this for money received at the college office. It is not an online payment and does not
        confirm one.
      </Alert>
      {duplicate ? (
        <Alert tone="warning" title="This may already be recorded">
          {duplicate instanceof ApiClientError ? duplicate.message : null}
        </Alert>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Amount (Rs.)"
          inputMode="decimal"
          value={form.amount}
          error={errors.amount}
          hint={`Balance ${rupees(fee.balance)}. A part payment is fine.`}
          onChange={(e) => set('amount', e.target.value)}
        />
        <SelectField
          label="Paid by"
          options={PAYMENT_METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))}
          value={form.method}
          error={errors.method}
          onChange={(e) => set('method', e.target.value)}
        />
        <TextField
          label="Date received"
          type="date"
          max={today(fee)}
          value={form.paid_on}
          error={errors.paid_on}
          onChange={(e) => set('paid_on', e.target.value)}
        />
        {needsReference ? (
          <TextField
            label={referenceLabel(form.method)}
            value={form.reference_no}
            error={errors.reference_no}
            onChange={(e) => set('reference_no', e.target.value)}
          />
        ) : null}
        <TextField
          label="Paid by (name, optional)"
          placeholder="Parent or student name"
          value={form.payer_name}
          error={errors.payer_name}
          onChange={(e) => set('payer_name', e.target.value)}
        />
      </div>
      {clearance ? (
        <Alert tone="warning" title="Counts after clearance">
          A receipt is issued now, marked “subject to realisation”. The amount is added to what is
          paid only when you mark the {form.method === 'dd' ? 'draft' : 'cheque'} cleared.
        </Alert>
      ) : null}
      <TextAreaField
        label="Note (optional)"
        rows={2}
        value={form.remarks}
        error={errors.remarks}
        onChange={(e) => set('remarks', e.target.value)}
      />
    </FormModal>
  );
}

function AdjustmentModal({ fee, onClose }: { fee: StudentFeeDetail; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const updated = useFeeUpdated(fee.id);
  const [kind, setKind] = useState<AdjustmentKind>('concession');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api.fees.studentFees.adjust(fee.id, {
        kind,
        amount: kind === 'waiver' && !amount ? undefined : amount,
        reason,
      }),
    onSuccess: (detail) => {
      updated(detail);
      toast.success('Adjustment approved', `Balance now ${rupees(detail.balance)}.`);
      onClose();
    },
  });
  const errors = fieldErrorsOf(save.error);
  return (
    <FormModal
      open
      title="Add a concession or waiver"
      description={`Reduces what ${fee.full_name} owes for ${fee.name}. Up to ${rupees(fee.payable_now)}. It is recorded with your name and the reason, and parents see the new balance.`}
      submitLabel="Approve adjustment"
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <SelectField
        label="Kind"
        options={[
          { value: 'concession', label: 'Concession' },
          { value: 'scholarship', label: 'Scholarship' },
          { value: 'waiver', label: 'Waiver' },
        ]}
        value={kind}
        error={errors.kind}
        onChange={(e) => setKind(e.target.value as AdjustmentKind)}
      />
      <TextField
        label="Amount (Rs.)"
        inputMode="decimal"
        value={amount}
        error={errors.amount}
        hint={
          kind === 'waiver'
            ? `Leave empty to waive everything still payable (${rupees(fee.payable_now)}).`
            : undefined
        }
        onChange={(e) => setAmount(e.target.value)}
      />
      <TextAreaField
        label="Reason"
        rows={3}
        placeholder="Merit scholarship approved by the principal, letter no. …"
        value={reason}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormModal>
  );
}

function EditFeeModal({ fee, onClose }: { fee: StudentFeeDetail; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const updated = useFeeUpdated(fee.id);
  const untouched =
    fee.amount_paid === 0 && fee.pending_clearance === 0 && fee.adjustments.length === 0;
  const [form, setForm] = useState({
    name: fee.name,
    amount: String(fee.amount_due),
    due_date: fee.due_date ?? '',
    remarks: fee.remarks ?? '',
    late_fee_amount: fee.late_fee_amount ? String(fee.late_fee_amount) : '',
    late_fee_grace_days: String(fee.late_fee_grace_days),
  });
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const lateApplied = fee.late_fee_total > 0;
  const save = useMutation({
    mutationFn: () =>
      api.fees.studentFees.update(fee.id, {
        name: form.name,
        due_date: form.due_date || null,
        remarks: form.remarks || null,
        ...(untouched && form.amount !== String(fee.amount_due) ? { amount: form.amount } : {}),
        ...(lateApplied
          ? {}
          : {
              late_fee_amount: form.late_fee_amount || null,
              late_fee_grace_days: form.late_fee_amount ? Number(form.late_fee_grace_days || 0) : 0,
            }),
      }),
    onSuccess: (detail) => {
      updated(detail);
      toast.success('Fee saved');
      onClose();
    },
  });
  const errors = fieldErrorsOf(save.error);
  return (
    <FormModal
      open
      title={`Edit ${fee.name}`}
      submitLabel="Save fee"
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <TextField
        label="Fee name"
        value={form.name}
        error={errors.name}
        onChange={(e) => set('name', e.target.value)}
      />
      <TextField
        label="Amount (Rs.)"
        inputMode="decimal"
        value={form.amount}
        disabled={!untouched}
        error={errors.amount}
        hint={
          untouched ? undefined : 'Payments or adjustments exist. Use a concession to reduce it.'
        }
        onChange={(e) => set('amount', e.target.value)}
      />
      <TextField
        label="Due date"
        type="date"
        value={form.due_date}
        error={errors.due_date}
        onChange={(e) => set('due_date', e.target.value)}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Late fee (Rs.)"
          inputMode="decimal"
          value={form.late_fee_amount}
          disabled={lateApplied}
          hint={lateApplied ? 'A late fee is already applied.' : 'Empty for no late fee.'}
          error={errors.late_fee_amount}
          onChange={(e) => set('late_fee_amount', e.target.value)}
        />
        <TextField
          label="Days of grace"
          type="number"
          min={0}
          max={365}
          value={form.late_fee_grace_days}
          disabled={lateApplied || !form.late_fee_amount}
          error={errors.late_fee_grace_days}
          onChange={(e) => set('late_fee_grace_days', e.target.value)}
        />
      </div>
      <TextAreaField
        label="Note (optional)"
        rows={2}
        value={form.remarks}
        error={errors.remarks}
        onChange={(e) => set('remarks', e.target.value)}
      />
    </FormModal>
  );
}

type ReasonDialog = Exclude<Dialog, null | { kind: 'pay' } | { kind: 'adjust' } | { kind: 'edit' }>;

/** Bounce, reverse or cancel: each needs a reason, which is kept in the audit history. */
function ReasonAction({
  fee,
  dialog,
  onClose,
}: {
  fee: StudentFeeDetail;
  dialog: ReasonDialog;
  onClose(): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const updated = useFeeUpdated(fee.id);
  const [reason, setReason] = useState('');
  const copy = {
    bounce: {
      title: 'Mark this cheque as bounced?',
      label: 'Mark bounced',
      text: 'The amount is not counted, the receipt shows as bounced, and parents see the balance.',
    },
    'reverse-payment': {
      title: 'Reverse this payment?',
      label: 'Reverse payment',
      text: 'Use this for an entry made by mistake. The receipt is marked cancelled and the amount is owed again. Nothing is deleted.',
    },
    'reverse-adjustment': {
      title: 'Reverse this adjustment?',
      label: 'Reverse adjustment',
      text: 'The amount is owed again. The adjustment stays in the history as reversed.',
    },
    cancel: {
      title: `Cancel ${fee.name} for ${fee.full_name}?`,
      label: 'Cancel fee',
      text: 'Only a fee with no payments or adjustments can be cancelled. It disappears from the student’s fees and reports.',
    },
  }[dialog.kind];
  const save = useMutation({
    mutationFn: async (): Promise<StudentFeeDetail | null> => {
      if (dialog.kind === 'bounce')
        return (await api.fees.payments.bounce(dialog.payment.id, reason)).fee;
      if (dialog.kind === 'reverse-payment')
        return (await api.fees.payments.reverse(dialog.payment.id, reason)).fee;
      if (dialog.kind === 'reverse-adjustment')
        return api.fees.reverseAdjustment(dialog.adjustment.id, reason);
      await api.fees.studentFees.cancel(fee.id, reason);
      return null;
    },
    onSuccess: (detail) => {
      updated(detail ?? undefined);
      toast.success(
        dialog.kind === 'cancel' ? 'Fee cancelled' : 'Done',
        detail ? `Balance now ${rupees(detail.balance)}.` : undefined,
      );
      onClose();
      if (dialog.kind === 'cancel') void navigate('/fees');
    },
  });
  const errors = fieldErrorsOf(save.error);
  const subject =
    dialog.kind === 'bounce' || dialog.kind === 'reverse-payment'
      ? `Receipt ${dialog.payment.receipt_no}, ${rupees(dialog.payment.amount)}`
      : dialog.kind === 'reverse-adjustment'
        ? `${ADJUSTMENT_LABEL[dialog.adjustment.kind]} of ${rupees(dialog.adjustment.amount)}`
        : null;
  return (
    <FormModal
      open
      title={copy.title}
      description={subject ?? undefined}
      submitLabel={copy.label}
      busy={save.isPending}
      error={save.isError && Object.keys(errors).length === 0 ? problemText(save.error) : undefined}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <p className="text-sm text-ink-muted">{copy.text}</p>
      <TextAreaField
        label="Reason"
        rows={3}
        value={reason}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormModal>
  );
}
