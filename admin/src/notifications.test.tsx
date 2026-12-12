import type {
  CommunicationPreferences,
  CurrentUser,
  DeliveryCounts,
  DeliveryRow,
  NotificationSettings,
  NotificationStats,
  ParentDetail,
  ProviderInfo,
  TemplateCatalogue,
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

function counts(overrides: Partial<DeliveryCounts> = {}): DeliveryCounts {
  return {
    total: 0,
    sent: 0,
    delivered: 0,
    read: 0,
    failed: 0,
    dead: 0,
    pending: 0,
    skipped: 0,
    cancelled: 0,
    ...overrides,
  };
}

const PROVIDERS: ProviderInfo = {
  email: {
    provider: 'brevo',
    sender_email: 'office@college.example',
    sender_name: 'Demo Polytechnic',
    reply_to: null,
    api_key_set: true,
    webhook_secret_set: false,
  },
  whatsapp: {
    provider: 'disabled',
    phone_number_id: null,
    business_account_id: null,
    api_version: 'v21.0',
    access_token_set: false,
    app_secret_set: false,
    verify_token_set: false,
  },
  push: { provider: 'mock', access_token_set: false },
};

function stats(overrides: Partial<NotificationStats> = {}): NotificationStats {
  const email = counts({
    total: 12,
    sent: 9,
    delivered: 6,
    read: 2,
    failed: 2,
    dead: 1,
    pending: 1,
  });
  return {
    range: { from: '2026-11-09', to: '2026-12-08' },
    notifications: { total: 10, awaiting_planning: 0, reached_nobody: 0 },
    deliveries: email,
    by_channel: { email, whatsapp: counts(), push: counts({ total: 3, sent: 3 }) },
    by_trigger: [{ trigger: 'attendance_shortage', label: 'Attendance shortage', ...email }],
    skip_reasons: [
      { channel: 'whatsapp', reason: 'no_consent', label: 'No WhatsApp consent', count: 4 },
    ],
    daily: [
      { date: '2026-12-07', email: counts(), whatsapp: counts(), push: counts() },
      { date: '2026-12-08', email, whatsapp: counts(), push: counts() },
    ],
    queue: { oldest_due_seconds: 0 },
    contact_issues: 0,
    providers: PROVIDERS,
    ...overrides,
  };
}

function row(overrides: Partial<DeliveryRow> = {}): DeliveryRow {
  return {
    id: 'd-1',
    channel: 'email',
    trigger_code: 'attendance_shortage',
    trigger_label: 'Attendance shortage',
    template_code: 'attendance_shortage',
    status: 'failed',
    status_reason: null,
    reason_label: null,
    failure_code: 'hard_bounce',
    failure_reason: 'The mailbox does not exist.',
    recipient_kind: 'guardian',
    recipient_name: 'Sunil Patil',
    destination: 'sunil@example.com',
    subject: 'Attendance below 75%',
    priority: 'urgent',
    attempt_count: 1,
    max_attempts: 5,
    next_attempt_at: null,
    provider: 'brevo',
    provider_message_id: null,
    provider_status: null,
    accepted_at: null,
    delivered_at: null,
    read_at: null,
    failed_at: '2026-12-08T05:00:00+00:00',
    created_at: '2026-12-08T04:59:00+00:00',
    updated_at: '2026-12-08T05:00:00+00:00',
    student_id: 'stu-1',
    student_name: 'Neha Patil',
    enrollment_no: 'EN001',
    parent_id: 'par-1',
    notification_title: 'Attendance below 75%',
    category: 'attendance',
    event_type: 'attendance_alert',
    event_id: 'evt-1',
    can_retry: true,
    ...overrides,
  };
}

const SETTINGS: NotificationSettings = {
  triggers: [
    {
      code: 'attendance_shortage',
      label: 'Attendance shortage',
      description: 'Attendance drops below the configured threshold.',
      category: 'attendance',
      category_label: 'Attendance',
      default_channels: ['email', 'whatsapp'],
      students_email: false,
      staff_email: false,
      whatsapp_needs_priority: false,
      enabled: true,
      channels: ['email', 'whatsapp'],
      customised: false,
      updated_at: null,
      updated_by_name: null,
    },
    {
      code: 'payment_recorded',
      label: 'Payment recorded',
      description: 'A fee payment is recorded.',
      category: 'fee',
      category_label: 'Fees',
      default_channels: ['email'],
      students_email: false,
      staff_email: false,
      whatsapp_needs_priority: true,
      enabled: true,
      channels: ['email'],
      customised: false,
      updated_at: null,
      updated_by_name: null,
    },
  ],
  college: {
    channel_email: true,
    channel_whatsapp: false,
    quiet_hours_enabled: true,
    quiet_hours_start: 21,
    quiet_hours_end: 7,
  },
  providers: PROVIDERS,
};

const TEMPLATES: TemplateCatalogue = {
  languages: ['en', 'mr', 'hi'],
  templates: [
    {
      code: 'attendance_shortage',
      label: 'Attendance shortage',
      trigger: 'attendance_shortage',
      trigger_label: 'Attendance shortage',
      featured: true,
      variables: [
        { name: 'parent_name', label: 'Parent name' },
        { name: 'student_name', label: 'Student name' },
        { name: 'attendance_percentage', label: 'Attendance %' },
      ],
      default: {
        subject: 'Attendance of {{student_name}}',
        body: 'Dear {{parent_name}}, {{student_name}} has {{attendance_percentage}}% attendance.',
      },
      email: [],
      whatsapp: [],
      whatsapp_suggestion: {
        name: 'attendance_shortage',
        body: 'Dear {{1}}, {{2}} has {{3}}% attendance.',
        parameters: ['parent_name', 'student_name', 'attendance_percentage'],
      },
    },
  ],
};

describe('notification dashboard', () => {
  it('separates sent from delivered and warns about a stalled queue and missing webhooks', async () => {
    startSignedIn();
    mockApi({
      ...asAdmin,
      '/api/v1/admin/notifications/stats': () =>
        ok(stats({ queue: { oldest_due_seconds: 3600 }, contact_issues: 2 })),
    });
    renderRoute('/notifications');

    expect(await screen.findByText('Messages are waiting to be sent')).toBeInTheDocument();
    expect(screen.getByText(/BREVO_WEBHOOK_SECRET is not set/)).toBeInTheDocument();
    expect(screen.getByText('2 parent contact(s) need checking')).toBeInTheDocument();
    const sent = screen.getByRole('link', { name: /^Sent/ });
    expect(within(sent).getByText('9')).toBeInTheDocument();
    const delivered = screen.getByRole('link', { name: /^Delivered/ });
    expect(within(delivered).getByText('6')).toBeInTheDocument();
    expect(delivered).toHaveAttribute('href', expect.stringContaining('status=delivered'));
    // Only days with messages are listed.
    expect(screen.getByRole('table', { name: 'Messages per day' })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).not.toHaveLength(0);
    expect(screen.getByText('No WhatsApp consent')).toBeInTheDocument();
  });
});

describe('delivery log', () => {
  it('retries the selected failed messages and reports refusals', async () => {
    startSignedIn();
    let sent: unknown;
    const spy = mockApi({
      ...asAdmin,
      '/api/v1/admin/notifications/settings': () => ok(SETTINGS),
      '/api/v1/admin/notifications/deliveries': () =>
        ok(
          [
            row(),
            row({ id: 'd-2', status: 'delivered', can_retry: false, failure_reason: null }),
            row({ id: 'd-3', status: 'dead', recipient_name: 'Meera Joshi' }),
          ],
          { page: 1, page_size: 25, total: 3 },
        ),
      'POST /api/v1/admin/notifications/deliveries/retry': ({ body }) => {
        sent = body;
        return ok({
          queued: ['d-1'],
          refused: [{ id: 'd-3', reason: 'Correct the contact first.' }],
        });
      },
    });
    renderRoute('/notifications/log?status=failed');

    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'Select every failed message on this page' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry 2 selected' }));

    await waitFor(() => expect(sent).toEqual({ ids: ['d-1', 'd-3'] }));
    expect(await screen.findByText('Queued for another try')).toBeInTheDocument();
    expect(requestsMade(spy)).toContain(
      'GET /api/v1/admin/notifications/deliveries?page=1&page_size=25&status=failed',
    );
  });
});

describe('triggers and channels', () => {
  it('sends only the changed triggers and college settings', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...asAdmin,
      '/api/v1/admin/notifications/settings': () => ok(SETTINGS),
      'PUT /api/v1/admin/notifications/settings': ({ body }) => {
        sent = body;
        return ok(SETTINGS);
      },
    });
    renderRoute('/notifications/settings');

    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'Attendance shortage: WhatsApp' }),
    );
    await userEvent.selectOptions(screen.getByLabelText('Until'), '6');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(sent).toEqual({
        triggers: { attendance_shortage: { enabled: true, channels: ['email'] } },
        college: { quiet_hours_end: 6 },
      }),
    );
  });
});

describe('templates', () => {
  it('shows a placeholder error on the field and saves the WhatsApp mapping', async () => {
    startSignedIn();
    let whatsapp: unknown;
    mockApi({
      ...asAdmin,
      '/api/v1/admin/notifications/templates': () => ok(TEMPLATES),
      'PUT /api/v1/admin/notifications/templates/attendance_shortage/email': () =>
        fail(422, 'validation_error', 'Check the highlighted fields.', {
          body: ['Unknown placeholder(s): {{fee_amount}}'],
        }),
      'PUT /api/v1/admin/notifications/templates/attendance_shortage/whatsapp': ({ body }) => {
        whatsapp = body;
        return ok(TEMPLATES);
      },
    });
    renderRoute('/notifications/templates');

    await userEvent.click(await screen.findByRole('button', { name: 'Edit email' }));
    const message = screen.getByLabelText('Message');
    await userEvent.clear(message);
    await userEvent.type(message, 'Pay {{{{fee_amount}}');
    await userEvent.click(screen.getByRole('button', { name: 'Save template' }));
    expect(await screen.findByText('Unknown placeholder(s): {{fee_amount}}')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await userEvent.click(screen.getByRole('button', { name: 'Set up WhatsApp' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save mapping' }));
    await waitFor(() =>
      expect(whatsapp).toEqual({
        template_name: 'attendance_shortage',
        provider_language: 'en',
        language: 'en',
        parameters: ['parent_name', 'student_name', 'attendance_percentage'],
        body: 'Dear {{1}}, {{2}} has {{3}}% attendance.',
        is_active: true,
      }),
    );
  });
});

describe('guardian consent', () => {
  const parent: ParentDetail = {
    id: 'par-1',
    full_name: 'Sunil Patil',
    email: 'sunil@example.com',
    phone: '+919800000001',
    whatsapp_phone: null,
    occupation: null,
    preferred_language: 'en',
    created_at: '2026-06-01T00:00:00+00:00',
    profile_id: null,
    account_status: null,
    last_login_at: null,
    child_count: 0,
    children: [],
  };
  const prefs = (given: boolean): CommunicationPreferences => ({
    kind: 'guardian',
    name: 'Sunil Patil',
    categories: [
      { code: 'attendance', label: 'Attendance' },
      { code: 'fee', label: 'Fees' },
    ],
    email: {
      address: 'sunil@example.com',
      available: true,
      problem: null,
      all: true,
      categories: { attendance: true, fee: true },
      opt_out_source: null,
    },
    whatsapp: {
      number: '+919800000001',
      available: true,
      problem: null,
      consent: {
        given,
        status: given ? 'given' : 'no_consent',
        given_at: given ? '2026-12-08T05:00:00+00:00' : null,
        source: given ? 'admission_form' : null,
        for_number: given ? '+919800000001' : null,
        opted_out_at: null,
        opt_out_source: null,
      },
      categories: { attendance: true, fee: true },
    },
    in_app: { always_on: true },
    history: [],
  });

  it('records WhatsApp consent from the admission form', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...asAdmin,
      '/api/v1/admin/parents/par-1': () => ok(parent),
      '/api/v1/admin/notifications/parents/par-1/preferences': () => ok(prefs(false)),
      'PUT /api/v1/admin/notifications/parents/par-1/preferences': ({ body }) => {
        sent = body;
        return ok(prefs(true));
      },
      '/api/v1/admin/notifications/deliveries': () => ok([], { page: 1, page_size: 8, total: 0 }),
    });
    renderRoute('/parents/par-1');

    expect(await screen.findByText('No consent recorded')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Attendance on WhatsApp' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Record consent' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record WhatsApp consent' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record consent' }));

    await waitFor(() =>
      expect(sent).toEqual({ whatsapp_consent: true, consent_source: 'admission_form' }),
    );
    expect(await screen.findByText('Consent recorded')).toBeInTheDocument();
  });
});

describe('access', () => {
  it('does not show notifications to teachers', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.teacher) });
    renderRoute('/notifications');
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Notifications' })).not.toBeInTheDocument();
  });
});
