/**
 * Notification engine (Phase 8, ADR-034 to ADR-038). Shapes mirror
 * backend/services/notifications/admin.py and preferences.py. Timestamps are ISO
 * strings in UTC. Provider secrets never reach the browser: the server only says
 * whether each one is set.
 */

/** Push (Phase 12) mirrors the in-app inbox to the mobile app; it has no per-trigger settings. */
export type DeliveryChannel = 'email' | 'whatsapp' | 'push';

/**
 * Per-channel delivery state. "accepted" means the provider took the message;
 * "delivered" and "read" come only from the provider's webhook.
 */
export type DeliveryStatus =
  | 'pending'
  | 'sending'
  | 'retry_scheduled'
  | 'accepted'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'dead'
  | 'skipped'
  | 'cancelled';

/** Filters for the log: a group (sent, delivered, failed, pending) or one state. */
export type DeliveryStatusFilter = 'sent' | 'delivered' | 'failed' | 'pending' | DeliveryStatus;

export interface DeliveryCounts {
  total: number;
  /** Accepted by the provider, delivered or read. */
  sent: number;
  /** Delivered or read (reported by the provider). */
  delivered: number;
  read: number;
  /** Failed or dead. */
  failed: number;
  dead: number;
  /** Pending, sending or waiting for a retry. */
  pending: number;
  skipped: number;
  cancelled: number;
}

export interface ProviderInfo {
  email: {
    provider: 'brevo' | 'mock' | 'disabled' | string;
    sender_email: string | null;
    sender_name: string | null;
    reply_to: string | null;
    api_key_set: boolean;
    webhook_secret_set: boolean;
  };
  whatsapp: {
    provider: 'meta' | 'mock' | 'disabled' | string;
    /** Masked: only the last digits. */
    phone_number_id: string | null;
    business_account_id: string | null;
    api_version: string | null;
    access_token_set: boolean;
    app_secret_set: boolean;
    verify_token_set: boolean;
  };
  push: {
    provider: 'expo' | 'mock' | 'disabled' | string;
    access_token_set: boolean;
  };
}

export interface NotificationStats {
  range: { from: string; to: string };
  notifications: { total: number; awaiting_planning: number; reached_nobody: number };
  deliveries: DeliveryCounts;
  by_channel: Record<DeliveryChannel, DeliveryCounts>;
  by_trigger: ({ trigger: string; label: string } & DeliveryCounts)[];
  skip_reasons: { channel: DeliveryChannel; reason: string | null; label: string; count: number }[];
  daily: { date: string; email: DeliveryCounts; whatsapp: DeliveryCounts; push: DeliveryCounts }[];
  queue: { oldest_due_seconds: number };
  contact_issues: number;
  providers: ProviderInfo;
}

export interface DeliveryRow {
  id: string;
  channel: DeliveryChannel;
  trigger_code: string | null;
  trigger_label: string | null;
  template_code: string | null;
  status: DeliveryStatus;
  status_reason: string | null;
  reason_label: string | null;
  failure_code: string | null;
  failure_reason: string | null;
  recipient_kind: 'guardian' | 'student' | 'staff' | string;
  recipient_name: string | null;
  destination: string | null;
  subject: string | null;
  priority: 'normal' | 'important' | 'urgent';
  attempt_count: number;
  max_attempts: number;
  next_attempt_at: string | null;
  provider: string | null;
  provider_message_id: string | null;
  provider_status: string | null;
  accepted_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  failed_at: string | null;
  created_at: string;
  updated_at: string;
  student_id: string | null;
  student_name: string | null;
  enrollment_no: string | null;
  parent_id: string | null;
  notification_title: string;
  category: string;
  event_type: string | null;
  event_id: string | null;
  can_retry: boolean;
}

export interface DeliveryAttempt {
  attempt_no: number;
  status: string;
  provider: string | null;
  provider_message_id: string | null;
  error_code: string | null;
  error_message: string | null;
  http_status: number | null;
  provider_response: unknown;
  duration_ms: number | null;
  retryable: boolean | null;
  created_at: string;
}

export interface WebhookEvent {
  id: string;
  provider: string;
  event_type: string;
  outcome: string;
  detail: string | null;
  payload: unknown;
  received_at: string;
}

export interface DeliveryDetail extends DeliveryRow {
  body: string | null;
  /** WhatsApp: template name, language and parameters as sent. */
  content: Record<string, unknown>;
  notification_body: string;
  notification_status: string;
  notification_created_at: string;
  parent_name: string | null;
  idempotency_key: string;
  attempts: DeliveryAttempt[];
  webhook_events: WebhookEvent[];
}

export interface DeliveryQuery {
  status?: DeliveryStatusFilter | '';
  channel?: DeliveryChannel | '';
  trigger?: string;
  student_id?: string;
  parent_id?: string;
  q?: string;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

export interface RetryResult {
  queued: string[];
  refused: { id: string; reason: string }[];
}

export interface ContactIssue {
  parent_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  whatsapp_phone: string | null;
  email_failed_at: string | null;
  email_failure_reason: string | null;
  whatsapp_failed_at: string | null;
  whatsapp_failure_reason: string | null;
  students: string;
}

export interface TriggerSetting {
  code: string;
  label: string;
  description: string;
  category: string;
  category_label: string;
  default_channels: DeliveryChannel[];
  students_email: boolean;
  staff_email: boolean;
  /** WhatsApp is used only for important or urgent messages of this trigger. */
  whatsapp_needs_priority: boolean;
  enabled: boolean;
  channels: DeliveryChannel[];
  customised: boolean;
  updated_at: string | null;
  updated_by_name: string | null;
}

export interface CollegeNotificationSettings {
  channel_email: boolean;
  channel_whatsapp: boolean;
  quiet_hours_enabled: boolean;
  /** Hours 0–23 in the college's time zone. */
  quiet_hours_start: number;
  quiet_hours_end: number;
}

export interface NotificationSettings {
  triggers: TriggerSetting[];
  college: CollegeNotificationSettings;
  providers: ProviderInfo;
}

export interface NotificationSettingsInput {
  triggers?: Record<string, { enabled: boolean; channels: DeliveryChannel[] }>;
  college?: Partial<CollegeNotificationSettings>;
}

export type WhatsAppTemplateStatus =
  'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED' | 'DISABLED' | 'NOT_FOUND' | string;

export interface StoredTemplate {
  id: string;
  code: string;
  channel: DeliveryChannel;
  language: string;
  subject: string | null;
  body: string | null;
  provider_template_name: string | null;
  provider_language: string | null;
  /** Email: placeholders used. WhatsApp: the variable for each {{n}}, in order. */
  variables: string[] | null;
  is_active: boolean;
  provider_status: WhatsAppTemplateStatus | null;
  provider_category: string | null;
  provider_rejection_reason: string | null;
  provider_checked_at: string | null;
  version: number;
  updated_at: string;
  updated_by_name: string | null;
}

export interface TemplateEntry {
  code: string;
  label: string;
  trigger: string;
  trigger_label: string;
  /** One of the seven templates named in the synopsis. */
  featured: boolean;
  variables: { name: string; label: string }[];
  default: { subject: string; body: string };
  email: StoredTemplate[];
  whatsapp: StoredTemplate[];
  whatsapp_suggestion: { name: string; body: string; parameters: string[] } | null;
}

export interface TemplateCatalogue {
  templates: TemplateEntry[];
  languages: string[];
}

export interface EmailTemplateInput {
  subject: string;
  body: string;
  language?: string;
  is_active?: boolean;
}

export interface WhatsAppTemplateInput {
  template_name: string;
  provider_language: string;
  language?: string;
  parameters: string[];
  body?: string;
  is_active?: boolean;
}

export interface WhatsAppSyncResult extends TemplateCatalogue {
  summary: {
    checked: number;
    approved: number;
    not_approved: number;
    missing: number;
    warnings: string[];
  };
}

export interface PreviewInput {
  code: string;
  channel: DeliveryChannel;
  subject?: string;
  body?: string;
  parameters?: string[];
}

export type TemplatePreview =
  | { channel: 'email'; subject: string; text: string; html: string }
  | { channel: 'whatsapp'; parameters: string[]; text: string };

export type PreferenceCategory = 'attendance' | 'fee' | 'exam' | 'form' | 'announcement' | 'event';

export interface CommunicationPreferences {
  kind: 'guardian' | 'student' | 'staff';
  name: string | null;
  categories: { code: PreferenceCategory; label: string }[];
  email: {
    address: string | null;
    available: boolean;
    /** Set when the last message bounced or the address was rejected. */
    problem: string | null;
    all: boolean;
    categories: Partial<Record<PreferenceCategory, boolean>>;
    opt_out_source: string | null;
  };
  /** Guardians only. */
  whatsapp: {
    number: string | null;
    available: boolean;
    problem: string | null;
    consent: {
      given: boolean;
      /** "given", or why messages are not sent (no_consent, opted_out, number_changed). */
      status: string;
      given_at: string | null;
      source: 'admission_form' | 'admin' | 'portal' | 'whatsapp_reply' | string | null;
      for_number: string | null;
      opted_out_at: string | null;
      opt_out_source: string | null;
    };
    categories: Partial<Record<PreferenceCategory, boolean>>;
  } | null;
  in_app: { always_on: true };
  /** Admin view only: recent changes. */
  history?: {
    action: string;
    metadata: Record<string, unknown>;
    occurred_at: string;
    actor_name: string | null;
  }[];
}

export interface PreferencesInput {
  email?: Partial<Record<PreferenceCategory | 'all', boolean>>;
  whatsapp?: Partial<Record<PreferenceCategory, boolean>>;
  whatsapp_consent?: boolean;
  /** Admin only, when recording consent. */
  consent_source?: 'admission_form' | 'admin';
}

/** A phone signed in to the EduConnect mobile app with push on (Phase 12, ADR-053). */
export interface PushDevice {
  id: string;
  platform: 'android' | 'ios';
  device_name: string | null;
  app_version: string | null;
  created_at: string;
  last_registered_at: string;
  /** The device making this request. */
  this_device?: boolean;
}

export interface PushDeviceList {
  devices: PushDevice[];
  /** False when the server has push switched off (NOTIFY_PUSH_PROVIDER=disabled). */
  push_enabled: boolean;
}

export interface PushDeviceInput {
  /** ExponentPushToken[...] from expo-notifications. */
  token: string;
  platform: 'android' | 'ios';
  device_name?: string | null;
  app_version?: string | null;
}
