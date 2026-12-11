import type {
  CurrentUser,
  FeeListSummary,
  FeePayment,
  StudentFee,
  StudentFeeDetail,
} from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  fail,
  healthy,
  mockApi,
  ok,
  renderRoute,
  requestsMade,
  startSignedIn,
  users,
} from './test/render';

const me = (user: CurrentUser) => () => ok(user);
const asAdmin = { ...healthy, '/api/v1/me': me(users.collegeAdmin) };

const OPTIONS = {
  departments: [],
  courses: [{ id: 'c-1', name: 'Computer Engineering', code: 'CO', duration_semesters: 6 }],
  academic_years: [{ id: 'y-1', label: '2026-27', is_current: true }],
  semesters: [],
  divisions: [],
  subjects: [],
};

function fee(overrides: Partial<StudentFee> = {}): StudentFee {
  return {
    id: 'fee-1',
    student_id: 'stu-1',
    full_name: 'Asha Patil',
    enrollment_no: 'EN001',
    course_id: 'c-1',
    course_code: 'CO',
    division_id: 'div-1',
    division_code: 'CO3A',
    fee_structure_id: 'fs-1',
    name: 'Semester 3 tuition',
    category: 'tuition',
    academic_year_id: 'y-1',
    academic_year: '2026-27',
    semester_number: 3,
    due_date: '2026-11-30',
    status: 'partial',
    remarks: null,
    late_fee_amount: null,
    late_fee_grace_days: 0,
    created_at: '2026-10-01T09:00:00+05:30',
    updated_at: '2026-10-01T09:00:00+05:30',
    amount_due: 25000,
    late_fee_total: 0,
    concession: 0,
    waived_amount: 0,
    amount_paid: 10000,
    pending_clearance: 0,
    balance: 15000,
    total_assigned: 25000,
    adjustments_total: 0,
    payable_now: 15000,
    is_overdue: true,
    days_overdue: 5,
    display_status: 'overdue',
    ...overrides,
  };
}

const SUMMARY: FeeListSummary = {
  count: 1,
  students: 1,
  total_assigned: 25000,
  adjustments: 0,
  collected: 10000,
  pending_clearance: 0,
  outstanding: 15000,
  overdue_count: 1,
  overdue_amount: 15000,
};

function payment(overrides: Partial<FeePayment> = {}): FeePayment {
  return {
    id: 'pay-1',
    student_fee_id: 'fee-1',
    amount: 10000,
    paid_at: '2026-10-05T11:00:00+05:30',
    method: 'cash',
    reference_no: null,
    receipt_no: 'DEMO/2026-27/000001',
    status: 'completed',
    verification_status: 'verified',
    verified_at: '2026-10-05T11:00:00+05:30',
    bounce_reason: null,
    reversed_at: null,
    reversal_reason: null,
    source: 'manual',
    payer_name: null,
    created_at: '2026-10-05T11:00:00+05:30',
    fee_name: 'Semester 3 tuition',
    recorded_by_name: 'Office Clerk',
    ...overrides,
  };
}

function detail(overrides: Partial<StudentFeeDetail> = {}): StudentFeeDetail {
  return {
    ...fee(),
    payments: [payment()],
    adjustments: [],
    notification_events: [],
    timeline: [
      { at: '2026-10-01T09:00:00+05:30', kind: 'assigned', text: 'Fee assigned', by: 'Admin' },
    ],
    can_cancel: false,
    today: '2026-12-05',
    ...overrides,
  };
}

describe('student fees', () => {
  it('lists fees with the college position and filters overdue fees', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/admin/fees/student-fees': () =>
        ok([fee()], { page: 1, page_size: 25, total: 1, summary: SUMMARY, today: '2026-12-05' }),
    });
    const { router } = renderRoute('/fees');

    expect(await screen.findByRole('heading', { name: 'Student fees' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Asha Patil' })).toHaveAttribute(
      'href',
      '/fees/fee-1',
    );
    expect(screen.getByText('5 days overdue')).toBeInTheDocument();
    expect(screen.getAllByText('Overdue').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹15,000').length).toBeGreaterThan(0);

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'overdue');
    await waitFor(() => expect(router.state.location.search).toContain('status=overdue'));
    await waitFor(() =>
      expect(requestsMade(fetch)).toContain(
        'GET /api/v1/admin/fees/student-fees?status=overdue&page=1&page_size=25',
      ),
    );
  });

  it('keeps teachers out of fee management without calling the API', async () => {
    startSignedIn();
    const fetch = mockApi({ ...healthy, '/api/v1/me': me(users.teacher) });
    renderRoute('/fees');

    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
    expect(requestsMade(fetch).some((r) => r.includes('/admin/fees'))).toBe(false);
  });
});

describe('recording a payment', () => {
  it('sends one submission key, and asks before recording a likely duplicate', async () => {
    startSignedIn();
    const bodies: Record<string, unknown>[] = [];
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/fees/student-fees/fee-1': () => ok(detail()),
      'POST /api/v1/admin/fees/student-fees/fee-1/payments': ({ body }) => {
        const b = body as Record<string, unknown>;
        bodies.push(b);
        if (!b.confirm_duplicate) {
          return fail(
            409,
            'possible_duplicate',
            'A similar payment is already recorded on receipt DEMO/2026-27/000001.',
            { existing: {} },
          );
        }
        return ok({
          payment: payment({ id: 'pay-2', receipt_no: 'DEMO/2026-27/000002', amount: 5000 }),
          fee: detail({ amount_paid: 15000, balance: 10000, payable_now: 10000 }),
          replayed: false,
        });
      },
    });
    renderRoute('/fees/fee-1');

    await userEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/not an online payment/i)).toBeInTheDocument();
    const amount = within(dialog).getByLabelText('Amount (Rs.)');
    expect(amount).toHaveValue('15000');
    await userEvent.clear(amount);
    await userEvent.type(amount, '5000');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Record payment and issue receipt' }),
    );

    expect(await within(dialog).findByText('This may already be recorded')).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Record as a separate payment' }),
    );

    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]).toMatchObject({ amount: '5000', method: 'cash', paid_on: '2026-12-05' });
    expect(bodies[0]!.confirm_duplicate).toBeUndefined();
    expect(bodies[1]).toMatchObject({ amount: '5000', confirm_duplicate: true });
    // The same key both times: a lost response cannot become a second payment.
    expect(bodies[1]!.idempotency_key).toBe(bodies[0]!.idempotency_key);
    expect(typeof bodies[0]!.idempotency_key).toBe('string');
    expect(
      requestsMade(fetch).filter((r) => r.startsWith('POST /api/v1/admin/fees/')),
    ).toHaveLength(2);
  });

  it('asks for the cheque number and explains that a cheque counts after clearance', async () => {
    startSignedIn();
    mockApi({
      ...asAdmin,
      '/api/v1/admin/fees/student-fees/fee-1': () => ok(detail()),
    });
    renderRoute('/fees/fee-1');

    await userEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Cheque number')).not.toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText('Paid by'), 'cheque');
    expect(within(dialog).getByLabelText('Cheque number')).toBeInTheDocument();
    expect(within(dialog).getByText('Counts after clearance')).toBeInTheDocument();
  });

  it('offers clear and bounce for a cheque awaiting the bank', async () => {
    startSignedIn();
    let cleared = false;
    mockApi({
      ...asAdmin,
      '/api/v1/admin/fees/student-fees/fee-1': () =>
        ok(
          detail({
            pending_clearance: 5000,
            payable_now: 10000,
            payments: [
              payment({
                id: 'pay-3',
                method: 'cheque',
                reference_no: '000123',
                verification_status: cleared ? 'verified' : 'pending_clearance',
                receipt_no: 'DEMO/2026-27/000003',
                amount: 5000,
              }),
            ],
          }),
        ),
      'POST /api/v1/admin/fees/payments/pay-3/clear': () => {
        cleared = true;
        return ok({
          payment: payment({ id: 'pay-3', receipt_no: 'DEMO/2026-27/000003' }),
          fee: detail({ amount_paid: 15000, balance: 10000 }),
          replayed: false,
        });
      },
    });
    renderRoute('/fees/fee-1');

    expect(await screen.findByText('Awaiting clearance')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark bounced' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark cleared' }));
    expect(
      await screen.findByText('Receipt DEMO/2026-27/000003 marked cleared'),
    ).toBeInTheDocument();
  });
});

describe('adjustments', () => {
  it('are offered only to staff who may approve them', async () => {
    startSignedIn();
    const withoutAdjust: CurrentUser = {
      ...users.collegeAdmin,
      permissions: users.collegeAdmin.permissions.filter((p) => p !== 'fees.adjust'),
    };
    mockApi({
      ...healthy,
      '/api/v1/me': me(withoutAdjust),
      '/api/v1/admin/fees/student-fees/fee-1': () => ok(detail()),
    });
    renderRoute('/fees/fee-1');

    expect(await screen.findByRole('button', { name: 'Record payment' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Add concession or waiver' }),
    ).not.toBeInTheDocument();
  });

  it('need a reason and show the new balance', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...asAdmin,
      '/api/v1/admin/fees/student-fees/fee-1': () => ok(detail()),
      'POST /api/v1/admin/fees/student-fees/fee-1/adjustments': ({ body }) => {
        sent = body;
        if (!(body as { reason?: string }).reason) {
          return fail(422, 'validation_error', 'Check the highlighted fields.', {
            reason: ['Give the reason for this adjustment.'],
          });
        }
        return ok(detail({ concession: 5000, balance: 10000, payable_now: 10000 }));
      },
    });
    renderRoute('/fees/fee-1');

    await userEvent.click(await screen.findByRole('button', { name: 'Add concession or waiver' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Amount (Rs.)'), '5000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve adjustment' }));
    expect(
      await within(dialog).findByText('Give the reason for this adjustment.'),
    ).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Merit scholarship');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve adjustment' }));
    expect(await screen.findByText('Adjustment approved')).toBeInTheDocument();
    expect(sent).toEqual({ kind: 'concession', amount: '5000', reason: 'Merit scholarship' });
  });
});

describe('fee reports', () => {
  it('shows the defaulter list and exports it', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/admin/fees/reports/defaulters': ({ url }) =>
        url.searchParams.get('format') === 'csv'
          ? new Response('Student\nAsha Patil\n', {
              headers: {
                'Content-Type': 'text/csv',
                'Content-Disposition': 'attachment; filename="fee-defaulters.csv"',
              },
            })
          : ok({
              kind: 'defaulters',
              today: '2026-12-05',
              min_days: 1,
              students: [],
              totals: { students: 1, overdue: 15000 },
              table: {
                title: 'Fee defaulters',
                subtitle: ['As of 05 Dec 2026'],
                columns: ['Student', 'Overdue amount'],
                rows: [['Asha Patil', '15,000.00']],
              },
            }),
    });
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => undefined;
    renderRoute('/fees/reports?tab=defaulters');

    expect(await screen.findByRole('cell', { name: 'Asha Patil' })).toBeInTheDocument();
    expect(screen.getByText('Students with overdue fees')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() =>
      expect(requestsMade(fetch)).toContain('GET /api/v1/admin/fees/reports/defaulters?format=csv'),
    );
  });
});
