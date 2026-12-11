-- 0010_notifications
--   notification_templates  message text per code/channel/language (global when
--                           institution_id is null, or an institution override)
--   notification_rules      automatic triggers (absent today, fee overdue, marks
--                           published, ...) with their channels and cooldown
--   notifications           one logical message (dedupe_key stops double sends)
--   notification_recipients who should receive it (a login and/or a guardian)
--   notification_attempts   every delivery attempt per channel: the delivery history
--   notification_preferences per person/channel/category opt-in/out and consent
--   devices                 push tokens for the optional mobile app

create table public.notification_templates (
    id                      uuid primary key default gen_random_uuid(),
    institution_id          uuid references public.institutions (id),
    code                    text not null check (code ~ '^[a-z0-9_.]{2,80}$'),
    channel                 text not null check (channel in ('email', 'whatsapp', 'in_app', 'push', 'sms')),
    language                text not null default 'en' check (language in ('en', 'mr', 'hi')),
    subject                 text,
    body                    text not null check (length(body) between 1 and 20000),
    -- Approved WhatsApp template name at Meta, when channel = whatsapp.
    provider_template_name  text,
    variables               text[] not null default '{}',
    is_active               boolean not null default true,
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now(),
    deleted_at              timestamptz,
    check (channel <> 'email' or subject is not null)
);
create unique index notification_templates_institution_key
    on public.notification_templates (institution_id, code, channel, language)
    where institution_id is not null and deleted_at is null;
create unique index notification_templates_global_key
    on public.notification_templates (code, channel, language)
    where institution_id is null and deleted_at is null;

create table public.notification_rules (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    name            text not null check (length(trim(name)) between 2 and 200),
    trigger_code    text not null
                    check (trigger_code in ('attendance_absent', 'attendance_low', 'fee_due',
                                            'fee_overdue', 'marks_published', 'form_assigned',
                                            'form_due', 'announcement_published', 'custom')),
    template_code   text not null,
    params          jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object'),
    channels        text[] not null
                    check (cardinality(channels) > 0
                           and channels <@ array['email', 'whatsapp', 'in_app', 'push', 'sms']),
    audience        text not null default 'parents' check (audience in ('students', 'parents', 'both')),
    cooldown_hours  integer not null default 0 check (cooldown_hours between 0 and 720),
    is_active       boolean not null default true,
    created_by      uuid references public.profiles (id),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    unique (id, institution_id)
);
create unique index notification_rules_name_key
    on public.notification_rules (institution_id, lower(name)) where deleted_at is null;
create index notification_rules_trigger_idx
    on public.notification_rules (institution_id, trigger_code) where is_active and deleted_at is null;

create table public.notifications (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    rule_id         uuid,
    template_code   text,
    category        text not null
                    check (category in ('attendance', 'fee', 'exam', 'form', 'announcement',
                                        'account', 'general')),
    priority        text not null default 'normal' check (priority in ('normal', 'important', 'urgent')),
    title           text not null check (length(title) between 1 and 300),
    body            text not null check (length(body) between 1 and 20000),
    data            jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
    -- What caused it (e.g. attendance_session / <id>).
    source_type     text,
    source_id       uuid,
    -- Idempotency: the same event never produces two notifications.
    dedupe_key      text unique,
    status          text not null default 'pending'
                    check (status in ('pending', 'processing', 'sent', 'partially_sent',
                                      'failed', 'cancelled')),
    scheduled_for   timestamptz not null default now(),
    created_by      uuid references public.profiles (id),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (id, institution_id),
    foreign key (rule_id, institution_id) references public.notification_rules (id, institution_id)
);
create index notifications_pending_idx
    on public.notifications (scheduled_for) where status in ('pending', 'processing');
create index notifications_source_idx on public.notifications (source_type, source_id);
create index notifications_institution_idx on public.notifications (institution_id, created_at desc);

create table public.notification_recipients (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    notification_id  uuid not null,
    profile_id       uuid references public.profiles (id),
    parent_id        uuid,
    -- The student the message is about (e.g. the absent child).
    student_id       uuid,
    read_at          timestamptz,
    created_at       timestamptz not null default now(),
    unique (id, institution_id),
    check (profile_id is not null or parent_id is not null),
    foreign key (notification_id, institution_id)
        references public.notifications (id, institution_id) on delete cascade,
    foreign key (parent_id, institution_id) references public.parents (id, institution_id),
    foreign key (student_id, institution_id) references public.students (id, institution_id)
);
create unique index notification_recipients_profile_key
    on public.notification_recipients (notification_id, profile_id) where profile_id is not null;
create unique index notification_recipients_parent_key
    on public.notification_recipients (notification_id, parent_id)
    where parent_id is not null and profile_id is null;
create index notification_recipients_inbox_idx
    on public.notification_recipients (profile_id, created_at desc) where profile_id is not null;
create index notification_recipients_parent_idx
    on public.notification_recipients (parent_id) where parent_id is not null;
create index notification_recipients_student_idx
    on public.notification_recipients (student_id) where student_id is not null;

create table public.notification_attempts (
    id                   uuid primary key default gen_random_uuid(),
    institution_id       uuid not null,
    recipient_id         uuid not null,
    channel              text not null check (channel in ('email', 'whatsapp', 'in_app', 'push', 'sms')),
    destination          text not null,
    attempt_no           smallint not null default 1 check (attempt_no between 1 and 20),
    status               text not null default 'queued'
                         check (status in ('queued', 'sending', 'sent', 'delivered', 'read',
                                           'failed', 'bounced', 'skipped')),
    provider             text check (provider is null or provider in
                             ('brevo', 'meta_whatsapp', 'expo', 'fcm', 'internal')),
    provider_message_id  text,
    error_code           text,
    error_message        text check (error_message is null or length(error_message) <= 2000),
    next_attempt_at      timestamptz,
    sent_at              timestamptz,
    delivered_at         timestamptz,
    read_at              timestamptz,
    failed_at            timestamptz,
    created_at           timestamptz not null default now(),
    updated_at           timestamptz not null default now(),
    unique (recipient_id, channel, attempt_no),
    foreign key (recipient_id, institution_id)
        references public.notification_recipients (id, institution_id) on delete cascade
);
-- Worker queue: due attempts.
create index notification_attempts_queue_idx
    on public.notification_attempts (next_attempt_at) where status in ('queued', 'failed');
-- Provider webhooks (delivery/read receipts) look attempts up by message id.
create unique index notification_attempts_provider_msg_key
    on public.notification_attempts (provider, provider_message_id)
    where provider_message_id is not null;
create index notification_attempts_history_idx
    on public.notification_attempts (institution_id, created_at desc);

create table public.notification_preferences (
    id                uuid primary key default gen_random_uuid(),
    institution_id    uuid not null references public.institutions (id),
    profile_id        uuid references public.profiles (id),
    parent_id         uuid,
    channel           text not null check (channel in ('email', 'whatsapp', 'in_app', 'push', 'sms')),
    category          text not null default 'all'
                      check (category in ('all', 'attendance', 'fee', 'exam', 'form',
                                          'announcement', 'account', 'general')),
    enabled           boolean not null default true,
    -- WhatsApp/SMS need recorded opt-in consent.
    consent_given_at  timestamptz,
    consent_source    text check (consent_source is null or consent_source in
                          ('admission_form', 'portal', 'mobile_app', 'whatsapp_reply', 'admin')),
    opted_out_at      timestamptz,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    -- Exactly one owner: a login or a guardian record.
    check ((profile_id is null) <> (parent_id is null)),
    foreign key (parent_id, institution_id) references public.parents (id, institution_id)
);
create unique index notification_preferences_profile_key
    on public.notification_preferences (profile_id, channel, category) where profile_id is not null;
create unique index notification_preferences_parent_key
    on public.notification_preferences (parent_id, channel, category) where parent_id is not null;

create table public.devices (
    id            uuid primary key default gen_random_uuid(),
    profile_id    uuid not null references public.profiles (id),
    platform      text not null check (platform in ('ios', 'android', 'web')),
    push_token    text not null unique check (length(push_token) between 10 and 4096),
    device_name   text,
    app_version   text,
    last_seen_at  timestamptz not null default now(),
    revoked_at    timestamptz,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
create index devices_profile_idx on public.devices (profile_id) where revoked_at is null;

select private.attach_updated_at('public.notification_templates');
select private.attach_updated_at('public.notification_rules');
select private.attach_updated_at('public.notifications');
select private.attach_updated_at('public.notification_attempts');
select private.attach_updated_at('public.notification_preferences');
select private.attach_updated_at('public.devices');
