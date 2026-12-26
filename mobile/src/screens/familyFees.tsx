/** A student's fees: what is due, what was paid, and the receipts, as on the website. */
import { STRINGS, type FeePayment, type PortalFeeView } from '@educonnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { FeeMeter } from '@/components/charts';
import {
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  ErrorState,
  LoadingCards,
  Page,
  PanelEmpty,
  PanelList,
  PanelRow,
  RecordRow,
  Row,
  StatCard,
  StatGrid,
  T,
} from '@/components/ui';
import { api } from '@/lib/api';
import { errorMessage, formatDate, formatDateTime, formatMoney, sentence } from '@/lib/format';
import {
  ADJUSTMENT_LABEL,
  CATEGORY_LABEL,
  FEE_STATUS,
  METHOD_LABEL,
  paymentState,
} from '@/lib/labels';
import { useStudent } from '@/lib/student';
import { useTheme } from '@/lib/theme';
import { Gate, StudentSwitcher, useStudentData } from './family';

type FullFees = Extract<PortalFeeView, { visibility: 'full' }>;
type FeeStatusView = Extract<PortalFeeView, { visibility: 'status' }>;

export function FamilyFees() {
  const { selectedId } = useStudent();
  const data = useStudentData();
  const profile = data.student?.profile;
  const hidden = data.student?.fees.visibility === 'hidden';
  const view = useQuery({
    queryKey: ['portal', 'fees', selectedId],
    queryFn: ({ signal }) => api().fees.portal.student(selectedId!, signal),
    // The server refuses this view while the college keeps fees from students.
    enabled: selectedId !== null && data.state === 'ready' && !hidden,
  });
  const refresh = () => {
    data.refresh();
    void view.refetch();
  };
  return (
    <Page
      crumbs={[{ label: 'Fees' }, ...(profile ? [{ label: profile.full_name }] : [])]}
      title={profile ? `Fees · ${profile.full_name}` : 'Fees'}
      description={
        view.data
          ? `Enrollment no. ${view.data.student.enrollment_no} · ${view.data.student.course_code} · as of ${formatDate(view.data.today)}`
          : 'Fees set by the college, what has been paid at the college office and what is still due.'
      }
      refreshing={data.refreshing || view.isRefetching}
      onRefresh={refresh}
    >
      <StudentSwitcher />
      {data.state !== 'ready' ? (
        <Gate {...data} what="the fees" />
      ) : hidden ? (
        <Card flush>
          <EmptyState
            icon="wallet"
            title="Fee details are not shown here"
            detail="Your college shares fee details with parents. Ask the college office for your fee position."
          />
        </Card>
      ) : view.isPending ? (
        <LoadingCards label="Loading fees" />
      ) : view.error ? (
        <ErrorState
          title="We couldn't load the fees"
          message={errorMessage(view.error)}
          onRetry={refresh}
        />
      ) : view.data.visibility === 'full' ? (
        <FullView view={view.data} />
      ) : (
        <StatusView view={view.data} />
      )}
    </Page>
  );
}

function FullView({ view }: { view: FullFees }) {
  const s = view.summary;
  const t = STRINGS.fees;
  const { c } = useTheme();
  return (
    <>
      <StatGrid>
        <StatCard
          label="Total fees"
          value={formatMoney(s.total_assigned)}
          hint={
            s.adjustments ? `${formatMoney(s.adjustments)} in concessions and waivers` : undefined
          }
          icon="indian-rupee"
          tone="brand"
        />
        <StatCard
          label="Paid"
          value={formatMoney(s.paid)}
          hint={
            s.pending_clearance
              ? `${formatMoney(s.pending_clearance)} by cheque awaiting the bank`
              : undefined
          }
          icon="circle-check"
          tone="success"
        />
        <StatCard
          label="Remaining"
          value={formatMoney(s.balance)}
          hint={s.overdue_count ? `${formatMoney(s.overdue_amount)} overdue` : undefined}
          problem
          icon={s.overdue_count ? 'circle-alert' : 'wallet'}
          tone={s.overdue_count ? 'danger' : 'accent'}
        />
        <StatCard
          label="Next due date"
          value={s.next_due_date ? formatDate(s.next_due_date) : 'None'}
          icon="calendar-clock"
          tone="info"
        />
      </StatGrid>
      <View style={{ gap: 24 }}>
        <Card
          title="Payment progress"
          description="Fees are paid at the college office. Online payment is not available yet."
          icon="wallet"
          tone="accent"
        >
          {s.paid + s.balance > 0 ? (
            <FeeMeter paid={s.paid} balance={s.balance} />
          ) : (
            <T variant="muted">There is nothing to pay.</T>
          )}
        </Card>
        {view.by_category?.length ? (
          <Card title={t.breakdown} icon="chart-pie" flush>
            <PanelList label={t.breakdown}>
              {view.by_category.map((g) => (
                <RecordRow
                  key={g.category}
                  title={CATEGORY_LABEL[g.category] ?? sentence(g.category)}
                  rows={[
                    { label: t.total, value: formatMoney(g.total) },
                    { label: t.paid, value: formatMoney(g.paid) },
                    { label: t.outstanding, value: formatMoney(g.balance) },
                  ]}
                />
              ))}
            </PanelList>
          </Card>
        ) : null}
        <Card title="Fees" icon="receipt-indian-rupee" tone="info" flush>
          {view.fees.length === 0 ? (
            <PanelEmpty>No fees assigned.</PanelEmpty>
          ) : (
            <PanelList label="Fees">
              {view.fees.map((fee) => (
                <RecordRow
                  key={fee.id}
                  title={fee.name}
                  detail={`${CATEGORY_LABEL[fee.category]} · ${fee.academic_year}`}
                  rows={[
                    {
                      label: 'Due date',
                      value: (
                        <View>
                          <T>{formatDate(fee.due_date)}</T>
                          {fee.is_overdue ? (
                            <T variant="small" color={c.danger}>
                              {fee.days_overdue} day{fee.days_overdue === 1 ? '' : 's'} overdue
                            </T>
                          ) : null}
                        </View>
                      ),
                    },
                    {
                      label: 'Amount',
                      value: (
                        <View>
                          <T>{formatMoney(fee.total_assigned)}</T>
                          {fee.late_fee_total ? (
                            <T variant="small">incl. late fee {formatMoney(fee.late_fee_total)}</T>
                          ) : null}
                          {fee.adjustments_total ? (
                            <T variant="small">
                              less {formatMoney(fee.adjustments_total)} concession
                            </T>
                          ) : null}
                        </View>
                      ),
                    },
                    { label: 'Paid', value: formatMoney(fee.amount_paid) },
                    {
                      label: 'Remaining',
                      value: <T variant="label">{formatMoney(fee.balance)}</T>,
                    },
                    { label: 'Status', value: <Badge {...FEE_STATUS[fee.display_status]} /> },
                  ]}
                />
              ))}
            </PanelList>
          )}
        </Card>
        <Card
          title="Payment history"
          description="Payments recorded by the college office."
          icon="history"
          tone="success"
          flush
        >
          {view.payments.length === 0 ? (
            <PanelEmpty>No payments yet.</PanelEmpty>
          ) : (
            <PanelList label="Payment history">
              {view.payments.map((p) => (
                <Payment key={p.id} payment={p} />
              ))}
            </PanelList>
          )}
        </Card>
        {view.adjustments.length > 0 ? (
          <Card
            title="Concessions, waivers and late fees"
            description="Approved by the college, with the reason recorded."
            icon="badge-percent"
            tone="success"
            flush
          >
            <PanelList>
              {view.adjustments.map((a) => (
                <PanelRow
                  key={a.id}
                  title={`${ADJUSTMENT_LABEL[a.kind] ?? 'Concession'} · ${a.fee_name}`}
                  detail={a.reason}
                  trailing={
                    <Row style={{ gap: 8 }}>
                      {a.status === 'reversed' ? <Badge label="Reversed" /> : null}
                      <T variant="label">
                        {a.kind === 'late_fee' ? '+ ' : '− '}
                        {formatMoney(a.amount)}
                      </T>
                    </Row>
                  }
                />
              ))}
            </PanelList>
          </Card>
        ) : null}
      </View>
    </>
  );
}

function Payment({ payment: p }: { payment: FeePayment }) {
  const t = STRINGS.fees;
  const word = p.payment_status;
  const canOpen = p.has_receipt ?? true;
  return (
    <RecordRow
      title={formatDateTime(p.paid_at)}
      rows={[
        {
          label: 'Fee',
          value: (
            <View>
              <T>{p.fee_name}</T>
              <T variant="small">Receipt {p.receipt_no}</T>
            </View>
          ),
        },
        { label: t.reference, value: p.reference_no ?? '–' },
        { label: t.method, value: METHOD_LABEL[p.method] },
        { label: t.amount, value: formatMoney(p.amount) },
        {
          label: t.status,
          value: (
            <View style={{ gap: 4 }}>
              <Badge dot {...paymentState(p)} />
              {word && word !== 'paid' ? <T variant="small">{t.paymentStatusHint[word]}</T> : null}
            </View>
          ),
        },
        {
          label: 'Receipt',
          value: canOpen ? (
            <Button
              label="Receipt"
              icon="file-down"
              variant="ghost"
              size="sm"
              accessibilityLabel={`Open receipt ${p.receipt_no}`}
              onPress={() =>
                router.push({ pathname: '/receipt/[id]', params: { id: p.id, no: p.receipt_no } })
              }
            />
          ) : (
            <T variant="small">{t.noReceipt}</T>
          ),
        },
      ]}
    />
  );
}

/** The college shows students whether fees are paid, not how much. */
function StatusView({ view }: { view: FeeStatusView }) {
  const s = view.summary;
  return (
    <>
      <Callout
        tone={s.overdue_count ? 'danger' : s.all_paid ? 'success' : 'info'}
        detail={`${
          s.all_paid
            ? 'All fees are paid.'
            : s.overdue_count
              ? `${s.overdue_count} fee${s.overdue_count === 1 ? ' is' : 's are'} overdue. Please contact the college office.`
              : s.next_due_date
                ? `Next fee due ${formatDate(s.next_due_date)}.`
                : 'No fee is due.'
        } Your college shows amounts to parents only.`}
      />
      <Card title="Fees" icon="receipt-indian-rupee" tone="accent" flush>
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
                trailing={<Badge {...FEE_STATUS[fee.display_status]} />}
              />
            ))}
          </PanelList>
        )}
      </Card>
    </>
  );
}
