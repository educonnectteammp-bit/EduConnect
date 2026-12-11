-- Reverts 0018_notification_engine. Deliveries, webhook events and trigger settings are
-- dropped with their tables; college templates keep their text. notification_rules comes
-- back empty, as 0010 created it.

drop policy notification_templates_select on public.notification_templates;
create policy notification_templates_select on public.notification_templates
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (institution_id is null and private.my_role() = 'COLLEGE_ADMIN'));

drop trigger trg_parents_clear_contact_failures on public.parents;
drop function private.clear_contact_failures();
alter table public.parents
    drop column email_failed_at,
    drop column email_failure_reason,
    drop column whatsapp_failed_at,
    drop column whatsapp_failure_reason;

alter table public.notification_preferences
    drop constraint notification_preferences_consent_check,
    drop column consent_destination,
    drop column recorded_by,
    drop column opt_out_source;

drop table public.webhook_events;

drop index if exists public.notification_attempts_delivery_idx;
alter table public.notification_attempts
    drop column delivery_id,
    drop column http_status,
    drop column provider_response,
    drop column duration_ms,
    drop column retryable;
delete from public.notification_attempts where provider = 'mock';
alter table public.notification_attempts
    drop constraint notification_attempts_provider_check,
    add constraint notification_attempts_provider_check
        check (provider is null or provider in ('brevo', 'meta_whatsapp', 'expo', 'fcm', 'internal'));

drop table public.notification_deliveries;

drop index if exists public.notification_templates_updated_by_idx;
alter table public.notification_templates
    drop constraint notification_templates_whatsapp_check,
    drop column provider_language,
    drop column provider_status,
    drop column provider_category,
    drop column provider_rejection_reason,
    drop column provider_checked_at,
    drop column updated_by,
    drop column version,
    alter column institution_id drop not null;
create unique index notification_templates_global_key
    on public.notification_templates (code, channel, language)
    where institution_id is null and deleted_at is null;

drop index if exists public.notifications_unplanned_idx;
alter table public.notifications
    drop column trigger_code,
    drop column planned_at;

drop table public.notification_trigger_settings;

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
select private.attach_updated_at('public.notification_rules');
alter table public.notification_rules enable row level security;
grant select on public.notification_rules to authenticated;
create policy notification_rules_select on public.notification_rules for select to authenticated
    using (private.is_institution_admin(institution_id));

alter table public.notifications
    add column rule_id uuid,
    add constraint notifications_rule_id_institution_id_fkey
        foreign key (rule_id, institution_id) references public.notification_rules (id, institution_id);
