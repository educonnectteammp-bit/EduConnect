import type { PaymentMethod, PaymentQuery, PaymentState } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime } from '@educonnect/screens';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  SelectField,
  StatCard,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Clock, FileDown, Undo2, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { AdminHeader, ListToolbar, PagedBody } from '../../components/ListParts';
import { PAGE_SIZE, problemText, useListState } from '../../lib/admin';
import { saveFile } from '../../lib/attendance';
import { METHOD_LABEL, PAYMENT_METHODS, feeKeys, paymentState, rupees } from '../../lib/fees';

const FILTERS = ['from', 'to', 'method', 'state'] as const;

const STATES: { value: PaymentState; label: string }[] = [
  { value: 'verified', label: 'Received' },
  { value: 'pending_clearance', label: 'Awaiting clearance' },
  { value: 'bounced', label: 'Bounced' },
  { value: 'reversed', label: 'Reversed' },
];

/** Every payment recorded at the office: the payment history and the cheque desk. */
export function PaymentsPage() {
  const { api } = useAuth();
  const toast = useToast();
  const list = useListState('-paid_at', FILTERS);
  const f = list.filters;
  const query: PaymentQuery = {
    from: f.from || undefined,
    to: f.to || undefined,
    method: (f.method || undefined) as PaymentMethod | undefined,
    state: (f.state || undefined) as PaymentState | undefined,
    q: list.q || undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const payments = useQuery({
    queryKey: feeKeys.payments(query),
    queryFn: ({ signal }) => api.fees.payments.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const receipt = useMutation({
    mutationFn: (p: { id: string; receipt_no: string }) => api.fees.receiptPdf(p.id),
    onSuccess: ({ blob, fileName }, p) =>
      saveFile(blob, fileName ?? `receipt-${p.receipt_no.replaceAll('/', '-')}.pdf`),
    onError: (e) => toast.error('The receipt could not be downloaded', problemText(e)),
  });
  const summary = payments.data?.summary;

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Fees', to: '/fees' }, { label: 'Payments' }]}
        title="Payments"
        description="Every payment recorded at the college office, newest first. Open a fee to record, clear or reverse a payment."
      />
      {summary ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <StatCard
            label="Received"
            value={rupees(summary.collected)}
            hint={`${summary.count} payment${summary.count === 1 ? '' : 's'} in this list`}
            icon={Wallet}
            tone="success"
          />
          <StatCard
            label="Awaiting clearance"
            value={rupees(summary.pending_clearance)}
            hint="Cheques and drafts not yet counted"
            icon={Clock}
            tone={summary.pending_clearance ? 'warning' : 'neutral'}
            to={
              f.state === 'pending_clearance' ? undefined : '/fees/payments?state=pending_clearance'
            }
          />
          <StatCard
            label="Reversed or bounced"
            value={`${summary.reversed_count + summary.bounced_count}`}
            hint={`${summary.bounced_count} bounced · ${summary.reversed_count} reversed`}
            icon={Undo2}
          />
        </div>
      ) : null}
      <Card>
        <ListToolbar
          label="Search payments"
          placeholder="Receipt, reference or student"
          value={list.q}
          onSearch={list.setQuery}
        >
          <TextField
            label="From"
            type="date"
            value={f.from}
            onChange={(e) => list.setFilter('from', e.target.value)}
          />
          <TextField
            label="To"
            type="date"
            value={f.to}
            onChange={(e) => list.setFilter('to', e.target.value)}
          />
          <SelectField
            label="Method"
            placeholder="Any method"
            options={PAYMENT_METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))}
            value={f.method}
            onChange={(e) => list.setFilter('method', e.target.value)}
          />
          <SelectField
            label="State"
            placeholder="Any state"
            options={STATES}
            value={f.state}
            onChange={(e) => list.setFilter('state', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={payments}
          label="payments"
          columns={7}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<Wallet className="size-5" aria-hidden />}
              title="No payments recorded yet"
              description="Payments appear here once they are recorded against a student's fee."
              action={<Link to="/fees">Open student fees</Link>}
            />
          }
        >
          {(items) => (
            <Table caption="Payments">
              <thead>
                <tr>
                  <Th>Receipt</Th>
                  <Th>Student</Th>
                  <Th>Fee</Th>
                  <Th>Received</Th>
                  <Th>Method</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>State</Th>
                  <Th>
                    <span className="sr-only">Receipt</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => {
                  const state = paymentState(p);
                  return (
                    <Tr key={p.id}>
                      <Td>
                        <Link
                          to={`/fees/${p.student_fee_id}`}
                          className="font-medium text-brand-700 hover:underline"
                        >
                          {p.receipt_no}
                        </Link>
                      </Td>
                      <Td>
                        {p.full_name}
                        <span className="block text-xs text-ink-muted">{p.enrollment_no}</span>
                      </Td>
                      <Td>{p.fee_name}</Td>
                      <Td>
                        {formatDateTime(p.paid_at)}
                        {p.recorded_by_name ? (
                          <span className="block text-xs text-ink-muted">
                            by {p.recorded_by_name}
                          </span>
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
                      </Td>
                      <Td>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Download receipt ${p.receipt_no}`}
                          leadingIcon={<FileDown className="size-4" aria-hidden />}
                          loading={receipt.isPending && receipt.variables?.id === p.id}
                          onClick={() => receipt.mutate(p)}
                        >
                          PDF
                        </Button>
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
    </>
  );
}
