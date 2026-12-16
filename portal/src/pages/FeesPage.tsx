import {
  ApiClientError,
  STRINGS,
  type FeePayment,
  type PortalFeeView,
  type PortalPaymentStatus,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  CATEGORY_LABEL,
  FEE_STATUS_LABEL,
  FEE_STATUS_TONE,
  METHOD_LABEL,
  errorMessage,
  formatDate,
  formatDateTime,
  paymentState,
  rupees,
  saveFile,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardBody,
  CardHeader,
  ContentSkeleton,
  EmptyState,
  PageHeader,
  StatCard,
  Table,
  Td,
  Th,
  type Tone,
  Tr,
} from '@educonnect/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CalendarClock,
  ChevronRight,
  CircleAlert,
  FileDown,
  IndianRupee,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { api } from '../lib/api';

const overviewKey = ['fees', 'portal'] as const;

function Loading({ label }: { label: string }) {
  return <ContentSkeleton label={label} />;
}

function LoadError({ error, retry, title }: { error: unknown; retry(): void; title: string }) {
  return (
    <Alert
      tone="danger"
      title={title}
      action={
        <Button variant="secondary" size="sm" onClick={retry}>
          Try again
        </Button>
      }
    >
      {errorMessage(error)}
    </Alert>
  );
}

/** Fees for every student the signed-in parent or student may see. */
export function FeesPage() {
  const { user } = useAuth();
  const overview = useQuery({
    queryKey: overviewKey,
    queryFn: ({ signal }) => api.fees.portal.overview(signal),
  });
  const header = (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Fees' }]} />
      <PageHeader
        title="Fees"
        description="Fees set by the college, what has been paid at the college office and what is still due."
      />
    </>
  );
  if (overview.isPending) {
    return (
      <>
        {header}
        <Loading label="Loading fees" />
      </>
    );
  }
  if (overview.isError) {
    return (
      <>
        {header}
        <LoadError
          title="We couldn't load the fees"
          error={overview.error}
          retry={() => void overview.refetch()}
        />
      </>
    );
  }
  const students = overview.data;
  // One student (a student's own record, or a parent with one child): open it directly.
  const only = students.length === 1 ? students[0] : undefined;
  if (only) return <Navigate to={`/fees/${only.student_id}`} replace />;
  return (
    <>
      {header}
      {students.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Wallet className="size-5" aria-hidden />}
            title={user?.role === 'STUDENT' ? 'Fee details are not shown here' : 'No fee records'}
            description={
              user?.role === 'STUDENT'
                ? 'Your college shares fee details with parents. Ask the college office for your fee position.'
                : 'Students linked to your account appear here once the college office links them.'
            }
          />
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {students.map((s) => (
            <li key={s.student_id}>
              <Link
                to={`/fees/${s.student_id}`}
                className="group block rounded-card focus-visible:outline-offset-4"
              >
                <Card className="h-full transition-colors group-hover:border-brand-200">
                  <CardBody className="flex items-center gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">{s.full_name}</p>
                      <p className="text-xs text-ink-muted">Enrollment no. {s.enrollment_no}</p>
                      <p className="mt-2 text-sm text-ink">
                        {s.balance !== undefined
                          ? s.balance > 0
                            ? `${rupees(s.balance)} remaining`
                            : 'Nothing remaining'
                          : `${s.fee_count} fee${s.fee_count === 1 ? '' : 's'}`}
                      </p>
                      {s.overdue_count > 0 ? (
                        <Badge tone="danger" className="mt-1">
                          {s.overdue_count} overdue
                        </Badge>
                      ) : s.next_due_date ? (
                        <p className="text-xs text-ink-muted">
                          Next due {formatDate(s.next_due_date)}
                        </p>
                      ) : null}
                    </div>
                    <ChevronRight
                      className="size-5 text-ink-faint group-hover:text-brand-700"
                      aria-hidden
                    />
                  </CardBody>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** One student's fees: totals, each fee with its due date, payment history and receipts. */
export function StudentFeesPage() {
  const { studentId = '' } = useParams();
  const view = useQuery({
    queryKey: [...overviewKey, studentId],
    queryFn: ({ signal }) => api.fees.portal.student(studentId, signal),
    retry: (count, error) =>
      !(error instanceof ApiClientError && [403, 404].includes(error.status)) && count < 2,
  });
  const name = view.data?.student.full_name;
  return (
    <>
      <Breadcrumbs
        items={[
          { label: 'Home', to: '/' },
          { label: 'Fees', to: '/fees' },
          { label: name ?? 'Student' },
        ]}
      />
      <PageHeader
        title={name ? `Fees · ${name}` : 'Fees'}
        description={
          view.data
            ? `Enrollment no. ${view.data.student.enrollment_no} · ${view.data.student.course_code} · as of ${formatDate(view.data.today)}`
            : undefined
        }
      />
      {view.isPending ? (
        <Loading label="Loading fees" />
      ) : view.isError ? (
        view.error instanceof ApiClientError && view.error.code === 'fees_hidden' ? (
          <Card>
            <EmptyState
              icon={<Wallet className="size-5" aria-hidden />}
              title="Fee details are not shown here"
              description={view.error.message}
            />
          </Card>
        ) : (
          <LoadError
            title="We couldn't load the fees"
            error={view.error}
            retry={() => void view.refetch()}
          />
        )
      ) : view.data.visibility === 'full' ? (
        <FullView view={view.data} />
      ) : (
        <StatusView view={view.data} />
      )}
    </>
  );
}

function FullView({ view }: { view: Extract<PortalFeeView, { visibility: 'full' }> }) {
  const s = view.summary;
  return (
    <div className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total fees"
          value={rupees(s.total_assigned)}
          hint={s.adjustments ? `${rupees(s.adjustments)} in concessions and waivers` : undefined}
          icon={IndianRupee}
        />
        <StatCard
          label="Paid"
          value={rupees(s.paid)}
          hint={
            s.pending_clearance
              ? `${rupees(s.pending_clearance)} by cheque awaiting the bank`
              : undefined
          }
          icon={Wallet}
          tone="success"
        />
        <StatCard
          label="Remaining"
          value={rupees(s.balance)}
          hint={s.overdue_count ? `${rupees(s.overdue_amount)} overdue` : undefined}
          icon={s.overdue_count ? CircleAlert : IndianRupee}
          tone={s.overdue_count ? 'danger' : s.balance > 0 ? 'warning' : 'success'}
        />
        <StatCard
          label="Next due date"
          value={s.next_due_date ? formatDate(s.next_due_date) : 'None'}
          icon={CalendarClock}
        />
      </div>
      {view.by_category && view.by_category.length ? (
        <Card>
          <CardHeader title={STRINGS.fees.breakdown} />
          <Table caption={STRINGS.fees.breakdown}>
            <thead>
              <tr>
                <Th>{STRINGS.fees.category}</Th>
                <Th className="text-right">{STRINGS.fees.total}</Th>
                <Th className="text-right">{STRINGS.fees.paid}</Th>
                <Th className="text-right">{STRINGS.fees.outstanding}</Th>
              </tr>
            </thead>
            <tbody>
              {view.by_category.map((g) => (
                <Tr key={g.category}>
                  <Td>{CATEGORY_LABEL[g.category]}</Td>
                  <Td className="text-right tabular-nums">{rupees(g.total)}</Td>
                  <Td className="text-right tabular-nums">{rupees(g.paid)}</Td>
                  <Td className="text-right tabular-nums">{rupees(g.balance)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
      <Card>
        <CardHeader title="Fees" />
        {view.fees.length === 0 ? (
          <EmptyState title="No fees assigned" />
        ) : (
          <Table caption="Fees">
            <thead>
              <tr>
                <Th>Fee</Th>
                <Th>Due date</Th>
                <Th className="text-right">Amount</Th>
                <Th className="text-right">Paid</Th>
                <Th className="text-right">Remaining</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {view.fees.map((fee) => (
                <Tr key={fee.id}>
                  <Td>
                    <span className="font-medium text-ink">{fee.name}</span>
                    <span className="block text-xs text-ink-muted">
                      {CATEGORY_LABEL[fee.category]} · {fee.academic_year}
                    </span>
                  </Td>
                  <Td>
                    {fee.due_date ? formatDate(fee.due_date) : '–'}
                    {fee.is_overdue ? (
                      <span className="block text-xs text-danger">
                        {fee.days_overdue} day{fee.days_overdue === 1 ? '' : 's'} overdue
                      </span>
                    ) : null}
                  </Td>
                  <Td className="text-right tabular-nums">
                    {rupees(fee.total_assigned)}
                    {fee.late_fee_total ? (
                      <span className="block text-xs text-ink-muted">
                        incl. late fee {rupees(fee.late_fee_total)}
                      </span>
                    ) : null}
                    {fee.adjustments_total ? (
                      <span className="block text-xs text-ink-muted">
                        less {rupees(fee.adjustments_total)} concession
                      </span>
                    ) : null}
                  </Td>
                  <Td className="text-right tabular-nums">{rupees(fee.amount_paid)}</Td>
                  <Td className="text-right font-medium tabular-nums">{rupees(fee.balance)}</Td>
                  <Td>
                    <Badge tone={FEE_STATUS_TONE[fee.display_status]}>
                      {FEE_STATUS_LABEL[fee.display_status]}
                    </Badge>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <PaymentHistory payments={view.payments} />
      {view.adjustments.length > 0 ? (
        <Card>
          <CardHeader
            title="Concessions, waivers and late fees"
            description="Approved by the college, with the reason recorded."
          />
          <ul className="divide-y divide-line">
            {view.adjustments.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-4 px-5 py-3 text-sm">
                <div>
                  <p className="font-medium text-ink">
                    {a.kind === 'late_fee'
                      ? 'Late fee'
                      : a.kind === 'waiver'
                        ? 'Waiver'
                        : a.kind === 'scholarship'
                          ? 'Scholarship'
                          : 'Concession'}{' '}
                    · {a.fee_name}
                    {a.status === 'reversed' ? <Badge className="ml-2">Reversed</Badge> : null}
                  </p>
                  <p className="text-ink-muted">{a.reason}</p>
                </div>
                <p className="shrink-0 tabular-nums">
                  {a.kind === 'late_fee' ? '+ ' : '− '}
                  {rupees(a.amount)}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <p className="text-xs text-ink-muted">
        Fees are paid at the college office. Online payment is not available yet.
      </p>
    </div>
  );
}

const PAYMENT_TONE: Record<PortalPaymentStatus, Tone> = {
  paid: 'success',
  pending: 'warning',
  failed: 'danger',
  refunded: 'neutral',
};

function PaymentHistory({ payments }: { payments: FeePayment[] }) {
  const [failed, setFailed] = useState<string | null>(null);
  const receipt = useMutation({
    mutationFn: (p: FeePayment) => api.fees.receiptPdf(p.id),
    onMutate: () => setFailed(null),
    onSuccess: ({ blob, fileName }, p) =>
      saveFile(blob, fileName ?? `receipt-${p.receipt_no.replaceAll('/', '-')}.pdf`),
    onError: (e) => setFailed(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader title="Payment history" description="Payments recorded by the college office." />
      {failed ? (
        <div className="px-5 pt-4">
          <Alert tone="danger" title="The receipt could not be downloaded">
            {failed}
          </Alert>
        </div>
      ) : null}
      {payments.length === 0 ? (
        <EmptyState title="No payments yet" />
      ) : (
        <Table caption="Payment history">
          <thead>
            <tr>
              <Th>{STRINGS.fees.date}</Th>
              <Th>Fee</Th>
              <Th>{STRINGS.fees.reference}</Th>
              <Th>{STRINGS.fees.method}</Th>
              <Th className="text-right">{STRINGS.fees.amount}</Th>
              <Th>{STRINGS.fees.status}</Th>
              <Th>
                <span className="sr-only">Receipt</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => {
              const word = p.payment_status;
              const state = word
                ? { label: STRINGS.fees.paymentStatus[word], tone: PAYMENT_TONE[word] }
                : paymentState(p);
              const canDownload = p.has_receipt ?? true;
              return (
                <Tr key={p.id}>
                  <Td>{formatDateTime(p.paid_at)}</Td>
                  <Td>
                    {p.fee_name}
                    <span className="block text-xs text-ink-muted">Receipt {p.receipt_no}</span>
                  </Td>
                  <Td>{p.reference_no ?? '–'}</Td>
                  <Td>{METHOD_LABEL[p.method]}</Td>
                  <Td className="text-right tabular-nums">{rupees(p.amount)}</Td>
                  <Td>
                    <Badge tone={state.tone}>{state.label}</Badge>
                    {word && word !== 'paid' ? (
                      <span className="block text-xs text-ink-muted">
                        {STRINGS.fees.paymentStatusHint[word]}
                      </span>
                    ) : null}
                  </Td>
                  <Td>
                    {canDownload ? (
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
                    ) : (
                      <span className="text-xs text-ink-muted">{STRINGS.fees.noReceipt}</span>
                    )}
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

function StatusView({ view }: { view: Extract<PortalFeeView, { visibility: 'status' }> }) {
  return (
    <div className="grid gap-6">
      <Alert
        tone={view.summary.overdue_count ? 'danger' : view.summary.all_paid ? 'success' : 'info'}
      >
        {view.summary.all_paid
          ? 'All fees are paid.'
          : view.summary.overdue_count
            ? `${view.summary.overdue_count} fee${view.summary.overdue_count === 1 ? ' is' : 's are'} overdue. Please contact the college office.`
            : view.summary.next_due_date
              ? `Next fee due ${formatDate(view.summary.next_due_date)}.`
              : 'No fee is due.'}{' '}
        Your college shows amounts to parents only.
      </Alert>
      <Card>
        <CardHeader title="Fees" />
        {view.fees.length === 0 ? (
          <EmptyState title="No fees assigned" />
        ) : (
          <ul className="divide-y divide-line">
            {view.fees.map((fee) => (
              <li
                key={fee.id}
                className="flex items-center justify-between gap-4 px-5 py-3 text-sm"
              >
                <div>
                  <p className="font-medium text-ink">{fee.name}</p>
                  <p className="text-xs text-ink-muted">
                    {CATEGORY_LABEL[fee.category]} · {fee.academic_year}
                    {fee.due_date ? ` · due ${formatDate(fee.due_date)}` : ''}
                  </p>
                </div>
                <Badge tone={FEE_STATUS_TONE[fee.display_status]}>
                  {FEE_STATUS_LABEL[fee.display_status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
