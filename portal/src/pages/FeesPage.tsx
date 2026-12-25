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
  Button,
  Card,
  CardBody,
  CardHeader,
  ContentSkeleton,
  EmptyState,
  PanelEmpty,
  PanelList,
  PanelRow,
  StatCard,
  StatGrid,
  Table,
  Td,
  Th,
  type Tone,
  Tr,
} from '@educonnect/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  BadgePercent,
  CalendarClock,
  ChartPie,
  CircleAlert,
  CircleCheck,
  FileDown,
  History,
  IndianRupee,
  ReceiptIndianRupee,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { Navigate, useParams, useNavigate } from 'react-router';
import { FeeMeter } from '../components/FeeMeter';
import { LoadError, PortalHeader, AddChildLink } from '../components/PortalHeader';
import { StudentLinkCard } from '../components/StudentLinkCard';
import { api } from '../lib/api';
import { StudentSwitcher } from '../components/StudentSwitcher';
import { useLinkedStudents } from '../lib/students';

const overviewKey = ['fees', 'portal'] as const;

/** Fees for every student the signed-in parent or student may see. */
export function FeesPage() {
  const { user } = useAuth();
  const overview = useQuery({
    queryKey: overviewKey,
    queryFn: ({ signal }) => api.fees.portal.overview(signal),
  });
  const header = (
    <PortalHeader
      crumbs={[{ label: 'Fees' }]}
      title="Fees"
      description="Fees set by the college, what has been paid at the college office and what is still due."
    />
  );
  if (overview.isPending) {
    return (
      <>
        {header}
        <ContentSkeleton label="Loading fees" />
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
            action={user?.role === 'PARENT' ? <AddChildLink /> : undefined}
          />
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 fresh:stagger">
          {students.map((s) => (
            <li key={s.student_id}>
              <StudentLinkCard
                to={`/fees/${s.student_id}`}
                name={s.full_name}
                enrollmentNo={s.enrollment_no}
              >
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
                  <p className="mt-1 text-xs text-ink-muted">
                    Next due {formatDate(s.next_due_date)}
                  </p>
                ) : null}
              </StudentLinkCard>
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
  const navigate = useNavigate();
  const linked = useLinkedStudents();
  const view = useQuery({
    queryKey: [...overviewKey, studentId],
    queryFn: ({ signal }) => api.fees.portal.student(studentId, signal),
    retry: (count, error) =>
      !(error instanceof ApiClientError && [403, 404].includes(error.status)) && count < 2,
  });
  const name = view.data?.student.full_name;
  return (
    <>
      <PortalHeader
        crumbs={[{ label: 'Fees', to: '/fees' }, { label: name ?? 'Student' }]}
        title={name ? `Fees · ${name}` : 'Fees'}
        description={
          view.data
            ? `Enrollment no. ${view.data.student.enrollment_no} · ${view.data.student.course_code} · as of ${formatDate(view.data.today)}`
            : undefined
        }
      />
      <StudentSwitcher
        students={linked.data ?? []}
        selected={studentId}
        onSelect={(id) => void navigate(`/fees/${id}`)}
      />
      {view.isPending ? (
        <ContentSkeleton label="Loading fees" />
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
    <div className="space-y-6 fresh:stagger">
      <StatGrid>
        <StatCard
          label="Total fees"
          value={rupees(s.total_assigned)}
          hint={s.adjustments ? `${rupees(s.adjustments)} in concessions and waivers` : undefined}
          icon={IndianRupee}
          tone="brand"
        />
        <StatCard
          label="Paid"
          value={rupees(s.paid)}
          hint={
            s.pending_clearance
              ? `${rupees(s.pending_clearance)} by cheque awaiting the bank`
              : undefined
          }
          icon={CircleCheck}
          tone="success"
        />
        <StatCard
          label="Remaining"
          value={rupees(s.balance)}
          hint={
            s.overdue_count ? (
              <span className="font-medium text-danger">{rupees(s.overdue_amount)} overdue</span>
            ) : undefined
          }
          icon={s.overdue_count ? CircleAlert : Wallet}
          tone={s.overdue_count ? 'danger' : 'accent'}
        />
        <StatCard
          label="Next due date"
          value={s.next_due_date ? formatDate(s.next_due_date) : 'None'}
          icon={CalendarClock}
          tone="info"
        />
      </StatGrid>
      <Card>
        <CardHeader
          title="Payment progress"
          description="Fees are paid at the college office. Online payment is not available yet."
          icon={Wallet}
          tone="accent"
        />
        <CardBody>
          {s.paid + s.balance > 0 ? (
            <FeeMeter paid={s.paid} balance={s.balance} />
          ) : (
            <p className="text-sm text-ink-muted">There is nothing to pay.</p>
          )}
        </CardBody>
      </Card>
      {view.by_category && view.by_category.length ? (
        <Card>
          <CardHeader title={STRINGS.fees.breakdown} icon={ChartPie} />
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
        <CardHeader title="Fees" icon={ReceiptIndianRupee} tone="info" />
        {view.fees.length === 0 ? (
          <PanelEmpty>No fees assigned.</PanelEmpty>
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
            icon={BadgePercent}
            tone="success"
          />
          <PanelList>
            {view.adjustments.map((a) => (
              <PanelRow
                key={a.id}
                title={`${ADJUSTMENT_LABEL[a.kind] ?? 'Concession'} · ${a.fee_name}`}
                detail={a.reason}
                trailing={
                  <span className="flex flex-wrap items-center gap-2 font-medium text-ink tabular-nums">
                    {a.status === 'reversed' ? <Badge>Reversed</Badge> : null}
                    {a.kind === 'late_fee' ? '+ ' : '− '}
                    {rupees(a.amount)}
                  </span>
                }
              />
            ))}
          </PanelList>
        </Card>
      ) : null}
    </div>
  );
}

const ADJUSTMENT_LABEL: Record<string, string> = {
  late_fee: 'Late fee',
  waiver: 'Waiver',
  scholarship: 'Scholarship',
};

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
      <CardHeader
        title="Payment history"
        description="Payments recorded by the college office."
        icon={History}
        tone="success"
      />
      {failed ? (
        <div className="px-5 pb-4">
          <Alert tone="danger" title="The receipt could not be downloaded">
            {failed}
          </Alert>
        </div>
      ) : null}
      {payments.length === 0 ? (
        <PanelEmpty>No payments yet.</PanelEmpty>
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
                    <Badge tone={state.tone} dot>
                      {state.label}
                    </Badge>
                    {word && word !== 'paid' ? (
                      <span className="mt-1 block max-w-52 text-xs text-ink-muted">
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
    <div className="space-y-6 fresh:stagger">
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
        <CardHeader title="Fees" icon={ReceiptIndianRupee} tone="accent" />
        {view.fees.length === 0 ? (
          <PanelEmpty>No fees assigned.</PanelEmpty>
        ) : (
          <PanelList>
            {view.fees.map((fee) => (
              <PanelRow
                key={fee.id}
                title={fee.name}
                detail={`${CATEGORY_LABEL[fee.category]} · ${fee.academic_year}${
                  fee.due_date ? ` · due ${formatDate(fee.due_date)}` : ''
                }`}
                trailing={
                  <Badge tone={FEE_STATUS_TONE[fee.display_status]}>
                    {FEE_STATUS_LABEL[fee.display_status]}
                  </Badge>
                }
              />
            ))}
          </PanelList>
        )}
      </Card>
    </div>
  );
}
