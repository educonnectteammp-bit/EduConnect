import type { CurrentUser, PortalFeeView } from '@educonnect/api-client';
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
const STUDENT = {
  id: 'stu-1',
  full_name: 'Neha Patil',
  enrollment_no: '2501001',
  course_code: 'CO',
};

const FULL: PortalFeeView = {
  visibility: 'full',
  student: STUDENT,
  today: '2026-12-05',
  summary: {
    total_assigned: 25500,
    adjustments: 0,
    paid: 10000,
    pending_clearance: 5000,
    balance: 15500,
    overdue_amount: 15500,
    overdue_count: 1,
    next_due_date: null,
  },
  fees: [
    {
      id: 'fee-1',
      student_id: 'stu-1',
      full_name: 'Neha Patil',
      enrollment_no: '2501001',
      course_id: 'c-1',
      course_code: 'CO',
      division_id: null,
      division_code: null,
      fee_structure_id: 'fs-1',
      name: 'Semester 3 tuition',
      category: 'tuition',
      academic_year_id: 'y-1',
      academic_year: '2026-27',
      semester_number: 3,
      due_date: '2026-11-15',
      status: 'partial',
      remarks: null,
      late_fee_amount: 500,
      late_fee_grace_days: 7,
      created_at: '2026-10-01T09:00:00+05:30',
      updated_at: '2026-10-01T09:00:00+05:30',
      amount_due: 25000,
      late_fee_total: 500,
      concession: 0,
      waived_amount: 0,
      amount_paid: 10000,
      pending_clearance: 5000,
      balance: 15500,
      total_assigned: 25500,
      adjustments_total: 0,
      payable_now: 10500,
      is_overdue: true,
      days_overdue: 20,
      display_status: 'overdue',
    },
  ],
  payments: [
    {
      id: 'pay-1',
      student_fee_id: 'fee-1',
      amount: 10000,
      paid_at: '2026-10-05T11:00:00+05:30',
      method: 'cash',
      reference_no: null,
      receipt_no: 'DEMO/2026-27/000001',
      status: 'completed',
      verification_status: 'verified',
      verified_at: null,
      bounce_reason: null,
      reversed_at: null,
      reversal_reason: null,
      source: 'manual',
      payer_name: null,
      created_at: '2026-10-05T11:00:00+05:30',
      fee_name: 'Semester 3 tuition',
    },
    {
      id: 'pay-2',
      student_fee_id: 'fee-1',
      amount: 5000,
      paid_at: '2026-12-01T11:00:00+05:30',
      method: 'cheque',
      reference_no: '000123',
      receipt_no: 'DEMO/2026-27/000002',
      status: 'completed',
      verification_status: 'pending_clearance',
      verified_at: null,
      bounce_reason: null,
      reversed_at: null,
      reversal_reason: null,
      source: 'manual',
      payer_name: null,
      created_at: '2026-12-01T11:00:00+05:30',
      fee_name: 'Semester 3 tuition',
    },
  ],
  adjustments: [
    {
      id: 'adj-1',
      student_fee_id: 'fee-1',
      kind: 'late_fee',
      amount: 500,
      reason: 'Late fee: not paid within 7 days of the due date',
      status: 'approved',
      approved_at: '2026-11-23T06:00:00+05:30',
      fee_name: 'Semester 3 tuition',
    },
  ],
};

describe('parent fees', () => {
  it('show totals, each fee, payment history and receipts', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/fees/overview': () =>
        ok([
          { ...childSummary('stu-1', 'Neha Patil'), balance: 15500, overdue_count: 1 },
          childSummary('stu-3', 'Rohan Patil'),
        ]),
      '/api/v1/fees/students/stu-1': () => ok(FULL),
      '/api/v1/fees/payments/pay-1/receipt': () =>
        new Response(new Blob(['%PDF-1.4']), {
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="receipt.pdf"',
          },
        }),
    });
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => undefined;
    renderRoute('/fees');

    expect(await screen.findByText('₹15,500 remaining')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: /Neha Patil/ }));

    expect(await screen.findByRole('heading', { name: 'Fees · Neha Patil' })).toBeInTheDocument();
    expect(screen.getByText('Total fees')).toBeInTheDocument();
    expect(screen.getAllByText('₹25,500').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Remaining').length).toBeGreaterThan(0);
    expect(screen.getByText('20 days overdue')).toBeInTheDocument();
    expect(screen.getByText('₹5,000 by cheque awaiting the bank')).toBeInTheDocument();
    const history = screen.getByRole('table', { name: 'Payment history' });
    expect(within(history).getByText('Awaiting clearance')).toBeInTheDocument();
    expect(screen.getByText(/Online payment is not available yet/)).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Download receipt DEMO/2026-27/000001' }),
    );
    await waitFor(() =>
      expect(requestsMade(fetch)).toContain('GET /api/v1/fees/payments/pay-1/receipt?format=pdf'),
    );
  });

  it('show the category breakdown, the spec payment words and receipts only once confirmed', async () => {
    startSignedIn();
    const [cash, cheque] = FULL.payments;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/fees/students/stu-1': () =>
        ok({
          ...FULL,
          by_category: [
            { category: 'tuition', count: 1, total: 25000, paid: 10000, balance: 15000 },
            { category: 'laboratory', count: 1, total: 500, paid: 0, balance: 500 },
          ],
          payments: [
            { ...cash!, payment_status: 'paid', has_receipt: true },
            { ...cheque!, payment_status: 'pending', has_receipt: false },
          ],
        }),
    });
    renderRoute('/fees/stu-1');
    const breakdown = await screen.findByRole('table', { name: 'Fee breakdown' });
    expect(within(breakdown).getByText('Laboratory')).toBeInTheDocument();
    expect(within(breakdown).getByText('₹15,000')).toBeInTheDocument();
    const history = screen.getByRole('table', { name: 'Payment history' });
    expect(within(history).getByText('Paid')).toBeInTheDocument();
    expect(within(history).getByText('Pending')).toBeInTheDocument();
    expect(within(history).getByText('000123')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Download receipt DEMO/2026-27/000001' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Download receipt DEMO/2026-27/000002' }),
    ).toBeNull();
    expect(within(history).getByText('Receipt once confirmed')).toBeInTheDocument();
  });

  it('open the only child directly', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/fees/overview': () => ok([childSummary('stu-1', 'Neha Patil')]),
      '/api/v1/fees/students/stu-1': () => ok(FULL),
    });
    const { router } = renderRoute('/fees');
    expect(await screen.findByRole('heading', { name: 'Fees · Neha Patil' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/fees/stu-1');
  });

  it('cannot open a student who is not theirs', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/fees/students/stu-9': () => fail(404, 'not_found', 'Student not found.'),
    });
    renderRoute('/fees/stu-9');
    expect(await screen.findByText("We couldn't load the fees")).toBeInTheDocument();
    expect(screen.queryByText('Total fees')).not.toBeInTheDocument();
  });
});

describe('student fees', () => {
  it('show status only when the college limits students to status', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/fees/students/student-1': () =>
        ok({
          visibility: 'status',
          student: { ...STUDENT, id: 'student-1' },
          today: '2026-12-05',
          summary: { overdue_count: 1, next_due_date: null, all_paid: false },
          fees: [
            {
              id: 'fee-1',
              name: 'Semester 3 tuition',
              category: 'tuition',
              academic_year: '2026-27',
              due_date: '2026-11-15',
              display_status: 'overdue',
            },
          ],
          payments: [],
        } satisfies PortalFeeView),
    });
    renderRoute('/fees/student-1');

    expect(await screen.findByText(/1 fee is overdue/)).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.queryByText(/₹/)).not.toBeInTheDocument();
  });

  it('are told when the college shares fees with parents only', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/fees/students/student-1': () =>
        fail(403, 'fees_hidden', 'Your college shares fee details with parents only.'),
    });
    renderRoute('/fees/student-1');
    expect(await screen.findByText('Fee details are not shown here')).toBeInTheDocument();
    expect(
      screen.getByText('Your college shares fee details with parents only.'),
    ).toBeInTheDocument();
  });
});

function childSummary(id: string, name: string) {
  return {
    student_id: id,
    full_name: name,
    enrollment_no: '2501001',
    visibility: 'full' as const,
    overdue_count: 0,
    next_due_date: null,
    fee_count: 1,
    total_assigned: 25500,
    paid: 10000,
    balance: 0,
  };
}
