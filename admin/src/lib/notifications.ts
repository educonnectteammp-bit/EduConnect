import type { DeliveryStatus, ProviderInfo } from '@educonnect/api-client';
import type { Tone } from '@educonnect/ui';

export const notificationKeys = {
  all: ['notification-admin'] as const,
  stats: (query: object) => ['notification-admin', 'stats', query] as const,
  deliveries: (query: object) => ['notification-admin', 'deliveries', query] as const,
  delivery: (id: string) => ['notification-admin', 'delivery', id] as const,
  settings: ['notification-admin', 'settings'] as const,
  templates: ['notification-admin', 'templates'] as const,
  contactIssues: ['notification-admin', 'contact-issues'] as const,
  parentPreferences: (id: string) => ['notification-admin', 'parent', id] as const,
};

export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  pending: 'Waiting',
  sending: 'Sending',
  retry_scheduled: 'Retry scheduled',
  accepted: 'Accepted by provider',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Failed',
  dead: 'Gave up',
  skipped: 'Not sent',
  cancelled: 'Cancelled',
};

export const DELIVERY_STATUS_TONE: Record<DeliveryStatus, Tone> = {
  pending: 'neutral',
  sending: 'info',
  retry_scheduled: 'warning',
  accepted: 'info',
  delivered: 'success',
  read: 'success',
  failed: 'danger',
  dead: 'danger',
  skipped: 'neutral',
  cancelled: 'neutral',
};

/** Status filter: the groups first, then single states. */
export const STATUS_FILTERS = [
  { value: 'sent', label: 'Sent (accepted, delivered or read)' },
  { value: 'delivered', label: 'Delivered or read' },
  { value: 'failed', label: 'Failed or gave up' },
  { value: 'pending', label: 'Waiting or retrying' },
  { value: 'accepted', label: 'Accepted, no delivery report yet' },
  { value: 'dead', label: 'Gave up after retries' },
  { value: 'skipped', label: 'Not sent (rules or consent)' },
  { value: 'cancelled', label: 'Cancelled (no longer relevant)' },
];

export const CHANNEL_LABEL: Record<string, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  push: 'Mobile push',
};

export const RECIPIENT_LABEL: Record<string, string> = {
  guardian: 'Parent',
  student: 'Student',
  staff: 'Staff',
};

export const CONSENT_SOURCE_LABEL: Record<string, string> = {
  admission_form: 'Admission form',
  admin: 'Written request to the office',
  portal: 'Parent portal',
  whatsapp_reply: 'WhatsApp reply',
};

export const CONSENT_STATUS_LABEL: Record<string, string> = {
  given: 'Consent recorded',
  no_consent: 'No consent recorded',
  opted_out: 'Opted out',
};

export const PROVIDER_LABEL: Record<string, string> = {
  brevo: 'Brevo',
  meta: 'Meta WhatsApp Cloud API',
  meta_whatsapp: 'Meta WhatsApp Cloud API',
  expo: 'Expo push service',
  mock: 'Test provider (no real messages)',
  disabled: 'Not configured',
};

/** One-line health of each provider for the dashboard. */
export function providerProblems(providers: ProviderInfo): string[] {
  const out: string[] = [];
  const { email, whatsapp } = providers;
  if (email.provider === 'disabled') out.push('Email is not configured on the server.');
  if (email.provider === 'brevo' && !email.webhook_secret_set)
    out.push('Brevo delivery reports are off: BREVO_WEBHOOK_SECRET is not set.');
  if (whatsapp.provider === 'meta' && !whatsapp.app_secret_set)
    out.push('WhatsApp delivery reports are off: WHATSAPP_APP_SECRET is not set.');
  return out;
}

export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

/** Seconds → "4 min", "2 h 5 min". */
export function durationLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

/** Local date as YYYY-MM-DD, `days` before today. */
export function isoDaysAgo(days: number, now = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
