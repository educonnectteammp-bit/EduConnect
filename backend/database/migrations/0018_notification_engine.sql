-- 0018_notification_engine (Phase 8, ADR-034 to ADR-038)
--
--   notification_trigger_settings  per college and trigger: on/off and external channels
--                                  (replaces notification_rules, never used since Phase 2)
--   notification_deliveries        one row per notification and external channel (email,
--                                  WhatsApp): rendered message, destination, state,
--                                  retries, provider message id, acceptance / delivery / read
--   notification_attempts          (extended) one row per provider call, with its response
--   webhook_events                 every provider callback, stored once, with its outcome
--   notification_templates         (extended) college overrides of the built-in email
--                                  templates, and approved WhatsApp templates with status
--   notification_preferences       (extended) consent tied to the WhatsApp number given
--   parents                        (extended) contact health after hard failures
--
-- The notifications created by Phases 4-7 before delivery existed are kept in the in-app
-- inbox and are not sent by email or WhatsApp now (they could be weeks old).

-- Trigger settings -----------------------------------------------------------------------
drop policy notification_rules_select on public.notification_rules;
alter table public.notifications drop column rule_id;  -- drops its foreign key too
drop table public.notification_rules;

create table public.notification_trigger_settings (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id) on delete cascade,
    trigger_code    text not null
                    check (trigger_code in ('attendance_shortage', 'fee_due_soon', 'fee_overdue',
                                            'payment_recorded', 'result_published',
                                            'academic_update', 'form_incomplete', 'form_deadline',
                                            'form_review', 'announcement', 'schedule_update')),
    enabled         boolean not null default true,
    channels        text[] not null default '{}'
                    check (channels <@ array['email', 'whatsapp']::text[]),
    updated_by      uuid references public.profiles (id),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (institution_id, trigger_code)
);
create index notification_trigger_settings_updated_by_idx
    on public.notification_trigger_settings (updated_by);

-- Notifications: which trigger produced them and when delivery was planned ----------------
alter table public.notifications
    add column trigger_code text,
    add column planned_at   timestamptz;
update public.notifications
    set planned_at = now(), status = 'sent'
    where status in ('pending', 'processing');
create index notifications_unplanned_idx
    on public.notifications (created_at) where planned_at is null;

-- Templates ------------------------------------------------------------------------------
-- Built-in defaults live in code (services/notifications/catalogue.py). Rows here are a
-- college's own versions; a WhatsApp row names a template approved at Meta.
delete from public.notification_templates where institution_id is null;
drop index public.notification_templates_global_key;
alter table public.notification_templates
    alter column institution_id set not null,
    add column provider_language        text
        check (provider_language is null or provider_language ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
    add column provider_status          text
        check (provider_status is null or provider_status in
               ('APPROVED', 'PENDING', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL',
                'LIMIT_EXCEEDED', 'ARCHIVED', 'DELETED', 'PENDING_DELETION', 'NOT_FOUND')),
    add column provider_category        text,
    add column provider_rejection_reason text,
    add column provider_checked_at      timestamptz,
    add column updated_by               uuid references public.profiles (id),
    add column version                  integer not null default 1 check (version >= 1),
    add constraint notification_templates_whatsapp_check
        check (channel <> 'whatsapp'
               or (provider_template_name ~ '^[a-z0-9_]+$' and length(provider_template_name) <= 512
                   and provider_language is not null));
create index notification_templates_updated_by_idx on public.notification_templates (updated_by);

-- Deliveries -----------------------------------------------------------------------------
create table public.notification_deliveries (
    id                   uuid primary key default gen_random_uuid(),
    institution_id       uuid not null,
    notification_id      uuid not null,
    recipient_id         uuid not null,
    channel              text not null check (channel in ('email', 'whatsapp')),
    trigger_code         text not null,
    template_code        text,
    template_id          uuid references public.notification_templates (id) on delete set null,
    template_version     integer,
    -- What caused it: the domain event or record (attendance alert event, fee event,
    -- result publication, form, announcement ...).
    event_type           text,
    event_id             uuid,
    student_id           uuid,
    parent_id            uuid,
    profile_id           uuid references public.profiles (id),
    recipient_kind       text not null check (recipient_kind in ('student', 'guardian', 'staff')),
    recipient_name       text,
    destination          text check (destination is null or length(destination) <= 320),
    subject              text check (subject is null or length(subject) <= 300),
    body                 text check (body is null or length(body) <= 20000),
    -- WhatsApp: template name, language and parameters as sent.
    content              jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'),
    priority             text not null default 'normal'
                         check (priority in ('normal', 'important', 'urgent')),
    status               text not null default 'pending'
                         check (status in ('pending', 'sending', 'retry_scheduled', 'accepted',
                                           'delivered', 'read', 'failed', 'dead', 'skipped',
                                           'cancelled')),
    -- Why it was skipped or cancelled (no_consent, opted_out, quiet ... see catalogue).
    status_reason        text,
    failure_code         text,
    failure_reason       text check (failure_reason is null or length(failure_reason) <= 2000),
    attempt_count        smallint not null default 0 check (attempt_count between 0 and 20),
    max_attempts         smallint not null default 5 check (max_attempts between 1 and 20),
    next_attempt_at      timestamptz,
    locked_until         timestamptz,
    locked_by            text,
    provider             text check (provider is null or provider in ('brevo', 'meta_whatsapp', 'mock')),
    provider_message_id  text,
    provider_status      text,
    idempotency_key      text not null unique,
    accepted_at          timestamptz,
    delivered_at         timestamptz,
    read_at              timestamptz,
    failed_at            timestamptz,
    created_at           timestamptz not null default now(),
    updated_at           timestamptz not null default now(),
    unique (id, institution_id),
    unique (notification_id, channel),
    foreign key (notification_id, institution_id)
        references public.notifications (id, institution_id) on delete cascade,
    foreign key (recipient_id, institution_id)
        references public.notification_recipients (id, institution_id) on delete cascade,
    foreign key (parent_id, institution_id) references public.parents (id, institution_id),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    check (status in ('skipped', 'cancelled', 'failed', 'dead') or destination is not null),
    check (status not in ('accepted', 'delivered', 'read') or provider_message_id is not null),
    check (status not in ('skipped', 'cancelled') or status_reason is not null),
    check (status not in ('failed', 'dead') or failure_code is not null),
    check (status <> 'sending' or locked_until is not null)
);
create index notification_deliveries_queue_idx
    on public.notification_deliveries (next_attempt_at)
    where status in ('pending', 'retry_scheduled');
create index notification_deliveries_lease_idx
    on public.notification_deliveries (locked_until) where status = 'sending';
create unique index notification_deliveries_provider_msg_key
    on public.notification_deliveries (provider, provider_message_id)
    where provider_message_id is not null;
create index notification_deliveries_institution_idx
    on public.notification_deliveries (institution_id, created_at desc);
create index notification_deliveries_student_idx
    on public.notification_deliveries (student_id, created_at desc) where student_id is not null;
create index notification_deliveries_parent_idx
    on public.notification_deliveries (parent_id, created_at desc) where parent_id is not null;
create index notification_deliveries_profile_idx
    on public.notification_deliveries (profile_id) where profile_id is not null;
create index notification_deliveries_recipient_idx on public.notification_deliveries (recipient_id);
create index notification_deliveries_template_idx on public.notification_deliveries (template_id);

-- Attempts: one row per provider call ---------------------------------------------------
alter table public.notification_attempts
    drop constraint notification_attempts_provider_check,
    add constraint notification_attempts_provider_check
        check (provider is null or provider in
               ('brevo', 'meta_whatsapp', 'expo', 'fcm', 'internal', 'mock')),
    add column delivery_id        uuid references public.notification_deliveries (id) on delete cascade,
    add column http_status        smallint,
    add column provider_response  jsonb,
    add column duration_ms        integer check (duration_ms is null or duration_ms >= 0),
    add column retryable          boolean;
create index notification_attempts_delivery_idx
    on public.notification_attempts (delivery_id, attempt_no) where delivery_id is not null;

-- Webhooks -------------------------------------------------------------------------------
create table public.webhook_events (
    id                   uuid primary key default gen_random_uuid(),
    provider             text not null check (provider in ('brevo', 'meta_whatsapp')),
    -- Provider message id + event + time: a provider retry of the same callback is stored once.
    event_key            text not null check (length(event_key) between 3 and 500),
    event_type           text not null check (length(event_type) between 1 and 100),
    provider_message_id  text,
    institution_id       uuid references public.institutions (id),
    delivery_id          uuid references public.notification_deliveries (id) on delete set null,
    payload              jsonb not null,
    outcome              text not null default 'received'
                         check (outcome in ('received', 'applied', 'stale', 'unmatched',
                                            'ignored', 'consent_updated')),
    detail               text check (detail is null or length(detail) <= 1000),
    received_at          timestamptz not null default now(),
    processed_at         timestamptz,
    created_at           timestamptz not null default now(),
    unique (provider, event_key)
);
create index webhook_events_delivery_idx on public.webhook_events (delivery_id);
create index webhook_events_institution_idx on public.webhook_events (institution_id, received_at desc);
create index webhook_events_message_idx on public.webhook_events (provider, provider_message_id);
create trigger trg_webhook_events_append_only
    before update on public.webhook_events
    for each row
    when (old.payload is distinct from new.payload or old.event_key is distinct from new.event_key)
    execute function private.reject_modification();

-- Consent: WhatsApp opt-in belongs to the number it was given for -----------------------
alter table public.notification_preferences
    add column consent_destination  text,
    add column recorded_by          uuid references public.profiles (id),
    add column opt_out_source       text
        check (opt_out_source is null or opt_out_source in
               ('portal', 'admin', 'whatsapp_reply', 'email_unsubscribe', 'spam_complaint')),
    add constraint notification_preferences_consent_check
        check (channel <> 'whatsapp' or consent_given_at is null or consent_destination is not null);
create index notification_preferences_recorded_by_idx
    on public.notification_preferences (recorded_by);

-- Contact health: a hard bounce or an unknown WhatsApp number stops further sends until
-- the office corrects the contact (the change clears the flag).
alter table public.parents
    add column email_failed_at          timestamptz,
    add column email_failure_reason     text,
    add column whatsapp_failed_at       timestamptz,
    add column whatsapp_failure_reason  text;

create or replace function private.clear_contact_failures()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.email is distinct from old.email then
        new.email_failed_at := null;
        new.email_failure_reason := null;
    end if;
    if new.whatsapp_phone is distinct from old.whatsapp_phone
       or new.phone is distinct from old.phone then
        new.whatsapp_failed_at := null;
        new.whatsapp_failure_reason := null;
    end if;
    return new;
end;
$$;
create trigger trg_parents_clear_contact_failures
    before update of email, phone, whatsapp_phone on public.parents
    for each row execute function private.clear_contact_failures();

select private.attach_updated_at('public.notification_trigger_settings');
select private.attach_updated_at('public.notification_deliveries');

-- Row-level security: delivery data is for the college's administrators only ------------
alter table public.notification_trigger_settings enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.webhook_events enable row level security;
grant select on public.notification_trigger_settings, public.notification_deliveries,
    public.webhook_events to authenticated;

create policy notification_trigger_settings_select on public.notification_trigger_settings
    for select to authenticated using (private.is_institution_admin(institution_id));
create policy notification_deliveries_select on public.notification_deliveries
    for select to authenticated using (private.is_institution_admin(institution_id));
create policy webhook_events_select on public.webhook_events
    for select to authenticated using (private.is_institution_admin(institution_id));

drop policy notification_templates_select on public.notification_templates;
create policy notification_templates_select on public.notification_templates
    for select to authenticated using (private.is_institution_admin(institution_id));
