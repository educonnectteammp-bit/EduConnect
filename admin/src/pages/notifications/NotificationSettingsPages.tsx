import type {
  CollegeNotificationSettings,
  DeliveryChannel,
  NotificationSettings,
  StoredTemplate,
  TemplateCatalogue,
  TemplateEntry,
  TemplatePreview,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  ConfirmDialog,
  DialogPresence,
  Modal,
  SelectField,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  TickBox,
  type Tone,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Mail, MessageCircle, Plus, RefreshCw, Save, Trash2, School, Zap } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import { fieldErrorsOf, problemText } from '../../lib/admin';
import { hourLabel, notificationKeys } from '../../lib/notifications';
import { NotificationsNav, ProvidersCard } from './NotificationsPages';

// ------------------------------------------------------------------ triggers and channels

type TriggerDraft = Record<string, { enabled: boolean; channels: DeliveryChannel[] }>;

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }));

export function NotificationSettingsPage() {
  const { api } = useAuth();
  const settings = useQuery({
    queryKey: notificationKeys.settings,
    queryFn: ({ signal }) => api.notificationAdmin.settings(signal),
  });
  return (
    <>
      <AdminHeader
        crumbs={[
          { label: 'Notifications', to: '/notifications' },
          { label: 'Triggers and channels' },
        ]}
        title="Triggers and channels"
        description="Choose which events notify families and on which channels. In-app notices in the portal are always sent."
        actions={<NotificationsNav />}
      />
      <QueryBlock query={settings} label="notification settings">
        {(data) => <SettingsForm data={data} />}
      </QueryBlock>
    </>
  );
}

function draftOf(data: NotificationSettings): TriggerDraft {
  return Object.fromEntries(
    data.triggers.map((t) => [t.code, { enabled: t.enabled, channels: [...t.channels] }]),
  );
}

function SettingsForm({ data }: { data: NotificationSettings }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [college, setCollege] = useState<CollegeNotificationSettings>(data.college);
  const [triggers, setTriggers] = useState<TriggerDraft>(() => draftOf(data));
  useEffect(() => {
    setCollege(data.college);
    setTriggers(draftOf(data));
  }, [data]);

  const changed = useMemo(() => {
    const out: TriggerDraft = {};
    for (const t of data.triggers) {
      const d = triggers[t.code];
      if (!d) continue;
      const same =
        d.enabled === t.enabled && [...d.channels].sort().join() === [...t.channels].sort().join();
      if (!same) out[t.code] = d;
    }
    return out;
  }, [data, triggers]);
  const collegeChanged = (Object.keys(college) as (keyof CollegeNotificationSettings)[]).filter(
    (k) => college[k] !== data.college[k],
  );
  const dirty = Object.keys(changed).length > 0 || collegeChanged.length > 0;

  const save = useMutation({
    mutationFn: () =>
      api.notificationAdmin.saveSettings({
        triggers: changed,
        college: Object.fromEntries(collegeChanged.map((k) => [k, college[k]])),
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(notificationKeys.settings, next);
      void queryClient.invalidateQueries({ queryKey: ['institution'] });
      toast.success('Notification settings saved');
    },
    onError: (e) => toast.error('Settings not saved', problemText(e)),
  });

  function toggleChannel(code: string, channel: DeliveryChannel, on: boolean) {
    setTriggers((all) => {
      const current = all[code] ?? { enabled: true, channels: [] };
      const channels = on
        ? [...new Set([...current.channels, channel])]
        : current.channels.filter((c) => c !== channel);
      return { ...all, [code]: { ...current, channels } };
    });
  }

  const whatsappReady = data.providers.whatsapp.provider !== 'disabled';
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader
          icon={School}
          title="College-wide"
          description="Switching a channel off here stops it for every trigger."
        />
        <CardBody className="grid gap-4 md:grid-cols-2">
          <div className="grid gap-3">
            <CheckboxField
              label="Send email"
              checked={college.channel_email}
              onChange={(e) => setCollege((c) => ({ ...c, channel_email: e.target.checked }))}
            />
            <CheckboxField
              label="Send WhatsApp messages"
              hint={
                whatsappReady
                  ? 'Only to parents who opted in, using templates Meta has approved.'
                  : 'WhatsApp is not configured on the server; nothing will be sent.'
              }
              checked={college.channel_whatsapp}
              onChange={(e) => setCollege((c) => ({ ...c, channel_whatsapp: e.target.checked }))}
            />
          </div>
          <div className="grid gap-3">
            <CheckboxField
              label="Quiet hours"
              hint="Routine and important messages wait until the morning. Urgent ones are sent at once."
              checked={college.quiet_hours_enabled}
              onChange={(e) => setCollege((c) => ({ ...c, quiet_hours_enabled: e.target.checked }))}
            />
            <div className="flex gap-3">
              <SelectField
                label="From"
                options={HOURS}
                disabled={!college.quiet_hours_enabled}
                value={String(college.quiet_hours_start)}
                onChange={(e) =>
                  setCollege((c) => ({ ...c, quiet_hours_start: Number(e.target.value) }))
                }
              />
              <SelectField
                label="Until"
                options={HOURS}
                disabled={!college.quiet_hours_enabled}
                value={String(college.quiet_hours_end)}
                onChange={(e) =>
                  setCollege((c) => ({ ...c, quiet_hours_end: Number(e.target.value) }))
                }
              />
            </div>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          icon={Zap}
          tone="accent"
          title="Triggers"
          description="Attendance and fee messages go to parents only. Students receive email about their own results, forms, announcements and events."
        />
        <Table caption="Notification triggers">
          <thead>
            <tr>
              <Th>Trigger</Th>
              <Th>On</Th>
              <Th>Email</Th>
              <Th>WhatsApp</Th>
            </tr>
          </thead>
          <tbody>
            {data.triggers.map((t) => {
              const d = triggers[t.code] ?? { enabled: t.enabled, channels: t.channels };
              return (
                <Tr key={t.code}>
                  <Td>
                    <p className="font-medium text-ink">{t.label}</p>
                    <p className="max-w-xl text-xs text-ink-muted">{t.description}</p>
                    <p className="mt-1 text-xs text-ink-faint">
                      {t.category_label}
                      {t.students_email ? ' · also emails the student' : ' · parents only'}
                      {t.whatsapp_needs_priority ? ' · WhatsApp only when important or urgent' : ''}
                      {t.customised && t.updated_at
                        ? ` · changed ${formatDateTime(t.updated_at)}${t.updated_by_name ? ` by ${t.updated_by_name}` : ''}`
                        : ''}
                    </p>
                  </Td>
                  <Td>
                    <TickBox
                      aria-label={`${t.label}: send notifications`}
                      checked={d.enabled}
                      onChange={(e) =>
                        setTriggers((all) => ({
                          ...all,
                          [t.code]: { ...d, enabled: e.target.checked },
                        }))
                      }
                    />
                  </Td>
                  {(['email', 'whatsapp'] as const).map((channel) => (
                    <Td key={channel}>
                      <TickBox
                        aria-label={`${t.label}: ${channel === 'email' ? 'email' : 'WhatsApp'}`}
                        disabled={!d.enabled}
                        checked={d.channels.includes(channel)}
                        onChange={(e) => toggleChannel(t.code, channel, e.target.checked)}
                      />
                    </Td>
                  ))}
                </Tr>
              );
            })}
          </tbody>
        </Table>
        <CardBody className="flex flex-wrap items-center justify-between gap-3 border-t border-line">
          <p className="text-xs text-ink-muted">
            Changes apply to messages planned after saving. Every change is recorded in the audit
            log.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setCollege(data.college);
                setTriggers(draftOf(data));
              }}
            >
              Discard changes
            </Button>
            <Button
              loading={save.isPending}
              disabled={!dirty}
              leadingIcon={<Save className="size-4" aria-hidden />}
              onClick={() => save.mutate()}
            >
              Save settings
            </Button>
          </div>
        </CardBody>
      </Card>

      <ProvidersCard providers={data.providers} />
    </div>
  );
}

// ------------------------------------------------------------------ templates

const LANGUAGE_LABEL: Record<string, string> = { en: 'English', mr: 'Marathi', hi: 'Hindi' };

const META_STATUS_TONE: Record<string, Tone> = {
  APPROVED: 'success',
  PENDING: 'warning',
  REJECTED: 'danger',
  PAUSED: 'warning',
  DISABLED: 'danger',
  NOT_FOUND: 'danger',
};

function metaStatusLabel(status: string | null): string {
  if (!status) return 'Not checked with Meta';
  if (status === 'NOT_FOUND') return 'Not found at Meta';
  return status.charAt(0) + status.slice(1).toLowerCase();
}

type Editing = { entry: TemplateEntry; channel: DeliveryChannel } | null;

export function TemplatesPage() {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Editing>(null);
  const templates = useQuery({
    queryKey: notificationKeys.templates,
    queryFn: ({ signal }) => api.notificationAdmin.templates(signal),
  });
  const sync = useMutation({
    mutationFn: () => api.notificationAdmin.syncWhatsApp(),
    onSuccess: (result) => {
      const { templates: list, languages, summary } = result;
      queryClient.setQueryData<TemplateCatalogue>(notificationKeys.templates, {
        templates: list,
        languages,
      });
      const text = `${summary.approved} approved, ${summary.not_approved} not approved, ${summary.missing} not found.`;
      if (summary.warnings.length)
        toast.error('Some templates need attention', summary.warnings[0]);
      else toast.success(`Checked ${summary.checked} template(s)`, text);
    },
    onError: (e) => toast.error('Approval status not checked', problemText(e)),
  });

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Notifications', to: '/notifications' }, { label: 'Templates' }]}
        title="Message templates"
        description="Email text can be edited freely. WhatsApp messages can only use templates approved by Meta for the college's WhatsApp Business account; map each one here."
        actions={
          <Button
            variant="secondary"
            loading={sync.isPending}
            leadingIcon={<RefreshCw className="size-4" aria-hidden />}
            onClick={() => sync.mutate()}
          >
            Check WhatsApp approval
          </Button>
        }
      />
      <Card>
        <QueryBlock query={templates} label="templates">
          {(data) => (
            <Table caption="Message templates">
              <thead>
                <tr>
                  <Th>Template</Th>
                  <Th>Email</Th>
                  <Th>WhatsApp</Th>
                </tr>
              </thead>
              <tbody>
                {data.templates.map((entry) => (
                  <Tr key={entry.code}>
                    <Td>
                      <p className="font-medium text-ink">
                        {entry.label}
                        {entry.featured ? (
                          <Badge tone="info" className="ml-2">
                            Core
                          </Badge>
                        ) : null}
                      </p>
                      <p className="text-xs text-ink-muted">Used by: {entry.trigger_label}</p>
                    </Td>
                    <Td>
                      <div className="flex flex-col items-start gap-1">
                        {entry.email.length === 0 ? (
                          <Badge tone="neutral">Built-in text</Badge>
                        ) : (
                          entry.email.map((t) => (
                            <Badge key={t.id} tone={t.is_active ? 'info' : 'neutral'}>
                              {LANGUAGE_LABEL[t.language] ?? t.language} · custom v{t.version}
                              {t.is_active ? '' : ' (off)'}
                            </Badge>
                          ))
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          leadingIcon={<Mail className="size-4" aria-hidden />}
                          onClick={() => setEditing({ entry, channel: 'email' })}
                        >
                          Edit email
                        </Button>
                      </div>
                    </Td>
                    <Td>
                      <div className="flex flex-col items-start gap-1">
                        {entry.whatsapp.length === 0 ? (
                          <Badge tone="neutral">Not set up</Badge>
                        ) : (
                          entry.whatsapp.map((t) => (
                            <span key={t.id} className="text-xs">
                              <code>{t.provider_template_name}</code> ({t.provider_language}){' '}
                              <Badge tone={META_STATUS_TONE[t.provider_status ?? ''] ?? 'neutral'}>
                                {metaStatusLabel(t.provider_status)}
                              </Badge>
                            </span>
                          ))
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          className="max-[22rem]:px-2.5"
                          leadingIcon={<MessageCircle className="size-4" aria-hidden />}
                          onClick={() => setEditing({ entry, channel: 'whatsapp' })}
                        >
                          {entry.whatsapp.length ? 'Edit WhatsApp' : 'Set up WhatsApp'}
                        </Button>
                      </div>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </QueryBlock>
        <CardBody className="border-t border-line text-xs text-ink-muted">
          WhatsApp messages are sent only when a template is approved at Meta, the parent has opted
          in for the number on record, and the trigger uses WhatsApp. Otherwise the parent gets the
          email and the in-app notice.
        </CardBody>
      </Card>
      <DialogPresence>
        {editing?.channel === 'email' && templates.data ? (
          <EmailTemplateModal
            entry={editing.entry}
            languages={templates.data.languages}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {editing?.channel === 'whatsapp' && templates.data ? (
          <WhatsAppTemplateModal
            entry={editing.entry}
            languages={templates.data.languages}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </DialogPresence>
    </>
  );
}

function useTemplateSaved(onClose: () => void, message: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return (data: TemplateCatalogue) => {
    queryClient.setQueryData(notificationKeys.templates, data);
    toast.success(message);
    onClose();
  };
}

function storedFor(list: StoredTemplate[], language: string) {
  return list.find((t) => t.language === language) ?? null;
}

function VariableList({ entry }: { entry: TemplateEntry }) {
  return (
    <div>
      <p className="text-sm font-medium text-ink">Variables</p>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {entry.variables.map((v) => (
          <li key={v.name}>
            <code className="rounded bg-subtle px-1.5 py-0.5 text-xs" title={v.label}>
              {`{{${v.name}}}`}
            </code>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PreviewPane({ preview }: { preview: TemplatePreview | null }) {
  if (!preview) return null;
  return (
    <div className="grid gap-2 rounded-control border border-line p-3">
      <p className="text-sm font-medium text-ink">Preview with sample values</p>
      {preview.channel === 'email' ? (
        <>
          <p className="text-sm">
            <span className="text-ink-muted">Subject:</span> {preview.subject}
          </p>
          <iframe
            title="Email preview"
            sandbox=""
            srcDoc={preview.html}
            className="h-80 w-full rounded-control border border-line bg-white"
          />
        </>
      ) : (
        <pre className="font-sans text-sm whitespace-pre-wrap text-ink">{preview.text}</pre>
      )}
    </div>
  );
}

function EmailTemplateModal({
  entry,
  languages,
  onClose,
}: {
  entry: TemplateEntry;
  languages: string[];
  onClose(): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const [language, setLanguage] = useState('en');
  const stored = storedFor(entry.email, language);
  const [subject, setSubject] = useState(stored?.subject ?? entry.default.subject);
  const [body, setBody] = useState(stored?.body ?? entry.default.body);
  const [active, setActive] = useState(stored?.is_active ?? true);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => {
    const s = storedFor(entry.email, language);
    setSubject(s?.subject ?? entry.default.subject);
    setBody(s?.body ?? entry.default.body);
    setActive(s?.is_active ?? true);
    setPreview(null);
  }, [entry, language]);

  const saved = useTemplateSaved(onClose, 'Email template saved');
  const save = useMutation({
    mutationFn: () =>
      api.notificationAdmin.saveEmailTemplate(entry.code, {
        subject,
        body,
        language,
        is_active: active,
      }),
    onSuccess: saved,
  });
  const reset = useMutation({
    mutationFn: () => api.notificationAdmin.resetTemplate(entry.code, 'email', language),
    onSuccess: useTemplateSaved(onClose, 'Back to the built-in text'),
    onError: (e) => toast.error('Template not reset', problemText(e)),
  });
  const show = useMutation({
    mutationFn: () =>
      api.notificationAdmin.preview({ code: entry.code, channel: 'email', subject, body }),
    onSuccess: setPreview,
    onError: (e) => toast.error('Preview failed', problemText(e)),
  });
  const errors = fieldErrorsOf(save.error);

  return (
    <Modal
      open
      size="lg"
      title={`Email: ${entry.label}`}
      description="Placeholders in double braces are filled in for each recipient. Unknown placeholders are refused."
      busy={save.isPending || reset.isPending}
      onClose={onClose}
      footer={
        <>
          {stored ? (
            <Button
              variant="secondary"
              leadingIcon={<Trash2 className="size-4" aria-hidden />}
              onClick={() => setConfirmReset(true)}
            >
              Use built-in text
            </Button>
          ) : null}
          <Button
            variant="secondary"
            loading={show.isPending}
            leadingIcon={<Eye className="size-4" aria-hidden />}
            onClick={() => show.mutate()}
          >
            Preview
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Save template
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {save.error && Object.keys(errors).length === 0 ? (
          <Alert tone="danger">{problemText(save.error)}</Alert>
        ) : null}
        <SelectField
          label="Language"
          hint="Parents receive the version in their preferred language when there is one."
          options={languages.map((l) => ({ value: l, label: LANGUAGE_LABEL[l] ?? l }))}
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
        />
        <TextField
          label="Subject"
          value={subject}
          maxLength={200}
          error={errors.subject}
          onChange={(e) => setSubject(e.target.value)}
        />
        <TextAreaField
          label="Message"
          rows={10}
          value={body}
          error={errors.body}
          onChange={(e) => setBody(e.target.value)}
        />
        <CheckboxField
          label="Use this text"
          hint="When off, the built-in text is used."
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        <VariableList entry={entry} />
        <PreviewPane preview={preview} />
      </div>
      <ConfirmDialog
        open={confirmReset}
        title="Use the built-in text?"
        confirmLabel="Remove custom text"
        busy={reset.isPending}
        onConfirm={() => reset.mutate()}
        onCancel={() => setConfirmReset(false)}
      >
        The custom {LANGUAGE_LABEL[language] ?? language} email for {entry.label} is removed and the
        built-in text is used again.
      </ConfirmDialog>
    </Modal>
  );
}

function WhatsAppTemplateModal({
  entry,
  languages,
  onClose,
}: {
  entry: TemplateEntry;
  languages: string[];
  onClose(): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const [language, setLanguage] = useState('en');
  const stored = storedFor(entry.whatsapp, language);
  const suggestion = entry.whatsapp_suggestion;
  const initial = () => ({
    name: stored?.provider_template_name ?? suggestion?.name ?? '',
    providerLanguage: stored?.provider_language ?? language,
    parameters: stored?.variables ?? suggestion?.parameters ?? [],
    body: stored?.body ?? suggestion?.body ?? '',
    active: stored?.is_active ?? true,
  });
  const [form, setForm] = useState(initial);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  useEffect(() => {
    setForm(initial());
    setPreview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset when the language changes
  }, [entry, language]);

  const save = useMutation({
    mutationFn: () =>
      api.notificationAdmin.saveWhatsAppTemplate(entry.code, {
        template_name: form.name.trim(),
        provider_language: form.providerLanguage.trim(),
        language,
        parameters: form.parameters,
        body: form.body,
        is_active: form.active,
      }),
    onSuccess: useTemplateSaved(onClose, 'WhatsApp template saved'),
  });
  const remove = useMutation({
    mutationFn: () => api.notificationAdmin.resetTemplate(entry.code, 'whatsapp', language),
    onSuccess: useTemplateSaved(onClose, 'WhatsApp template removed'),
    onError: (e) => toast.error('Template not removed', problemText(e)),
  });
  const show = useMutation({
    mutationFn: () =>
      api.notificationAdmin.preview({
        code: entry.code,
        channel: 'whatsapp',
        body: form.body,
        parameters: form.parameters,
      }),
    onSuccess: setPreview,
    onError: (e) => toast.error('Preview failed', problemText(e)),
  });
  const errors = fieldErrorsOf(save.error);
  const variableOptions = entry.variables.map((v) => ({ value: v.name, label: v.label }));

  return (
    <Modal
      open
      size="lg"
      title={`WhatsApp: ${entry.label}`}
      description="Create the template in WhatsApp Manager first (category Utility), wait for Meta's approval, then enter the same name and language here. Check approval afterwards."
      busy={save.isPending || remove.isPending}
      onClose={onClose}
      footer={
        <>
          {stored ? (
            <Button
              variant="secondary"
              leadingIcon={<Trash2 className="size-4" aria-hidden />}
              onClick={() => setConfirmRemove(true)}
            >
              Remove
            </Button>
          ) : null}
          <Button
            variant="secondary"
            loading={show.isPending}
            leadingIcon={<Eye className="size-4" aria-hidden />}
            onClick={() => show.mutate()}
          >
            Preview
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Save mapping
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {save.error && Object.keys(errors).length === 0 ? (
          <Alert tone="danger">{problemText(save.error)}</Alert>
        ) : null}
        {stored ? (
          <Alert
            tone={stored.provider_status === 'APPROVED' ? 'success' : 'warning'}
            title={metaStatusLabel(stored.provider_status)}
          >
            {stored.provider_status === 'APPROVED'
              ? 'Meta approved this template; it is used for WhatsApp messages.'
              : 'WhatsApp messages are not sent with this template until Meta approves it.'}
            {stored.provider_rejection_reason
              ? ` Reason: ${stored.provider_rejection_reason}.`
              : ''}
            {stored.provider_checked_at
              ? ` Last checked ${formatDateTime(stored.provider_checked_at)}.`
              : ''}
          </Alert>
        ) : null}
        <SelectField
          label="Parents' language"
          options={languages.map((l) => ({ value: l, label: LANGUAGE_LABEL[l] ?? l }))}
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Template name at Meta"
            hint="Lower-case letters, digits and underscores."
            value={form.name}
            error={errors.template_name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <TextField
            label="Template language code at Meta"
            hint="For example en, en_US, mr or hi."
            value={form.providerLanguage}
            error={errors.provider_language}
            onChange={(e) => setForm((f) => ({ ...f, providerLanguage: e.target.value }))}
          />
        </div>
        <TextAreaField
          label="Template text (as approved)"
          hint="Use {{1}}, {{2}} … for the values below. Checking approval fills this in from Meta."
          rows={5}
          value={form.body}
          error={errors.body}
          onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
        />
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium text-ink">Values for each placeholder</legend>
          {errors.parameters ? <p className="text-sm text-danger">{errors.parameters}</p> : null}
          {form.parameters.map((name, i) => (
            <div key={i} className="flex items-end gap-2">
              <SelectField
                className="flex-1"
                label={`{{${i + 1}}}`}
                options={variableOptions}
                value={name}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    parameters: f.parameters.map((p, j) => (j === i ? e.target.value : p)),
                  }))
                }
              />
              <Button
                variant="secondary"
                aria-label={`Remove placeholder ${i + 1}`}
                onClick={() =>
                  setForm((f) => ({ ...f, parameters: f.parameters.filter((_, j) => j !== i) }))
                }
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </div>
          ))}
          <div>
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Plus className="size-4" aria-hidden />}
              disabled={form.parameters.length >= 20 || variableOptions.length === 0}
              onClick={() =>
                setForm((f) => ({
                  ...f,
                  parameters: [...f.parameters, variableOptions[0]?.value ?? ''],
                }))
              }
            >
              Add placeholder
            </Button>
          </div>
        </fieldset>
        <CheckboxField
          label="Use this template"
          checked={form.active}
          onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
        />
        <PreviewPane preview={preview} />
      </div>
      <ConfirmDialog
        open={confirmRemove}
        title="Remove this WhatsApp template?"
        confirmLabel="Remove template"
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setConfirmRemove(false)}
      >
        Parents will no longer receive {entry.label} on WhatsApp in{' '}
        {LANGUAGE_LABEL[language] ?? language}; email and in-app notices continue.
      </ConfirmDialog>
    </Modal>
  );
}
