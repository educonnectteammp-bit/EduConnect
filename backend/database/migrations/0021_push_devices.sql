-- Phase 12: Expo push notifications for the mobile app (ADR-053).
--
--   push_devices              one row per app installation that signed in and allowed
--                             notifications: its Expo push token, tied to the login
--                             session that registered it. Signing out, "sign out
--                             everywhere", a password change or an administrator revoking
--                             the session stops pushes to that phone.
--   notification_deliveries   gains the 'push' channel and the 'expo' provider. Push
--                             mirrors the in-app inbox: one push delivery per notification
--                             for a person with at least one registered device.

create table public.push_devices (
    id                 uuid primary key default gen_random_uuid(),
    institution_id     uuid references public.institutions (id),
    profile_id         uuid not null references public.profiles (id),
    session_id         uuid references public.user_sessions (id) on delete set null,
    token              text not null unique
                       check (token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,200}\]$'),
    platform           text not null check (platform in ('android', 'ios')),
    device_name        text check (device_name is null or length(device_name) <= 120),
    app_version        text check (app_version is null or length(app_version) <= 40),
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now(),
    last_registered_at timestamptz not null default now(),
    revoked_at         timestamptz,
    revoked_reason     text check (revoked_reason is null or revoked_reason in
                           ('signed_out', 'removed_by_user', 'device_not_registered',
                            'replaced', 'session_revoked')),
    check ((revoked_at is null) = (revoked_reason is null))
);
create index push_devices_profile_active_idx
    on public.push_devices (profile_id) where revoked_at is null;
create index push_devices_session_idx
    on public.push_devices (session_id) where session_id is not null;

select private.attach_updated_at('public.push_devices');

alter table public.push_devices enable row level security;
grant select on public.push_devices to authenticated;
-- A person sees only their own devices; tokens are never shown to administrators.
create policy push_devices_select on public.push_devices
    for select to authenticated
    using (profile_id = (select private.current_profile_id()));

alter table public.notification_deliveries
    drop constraint notification_deliveries_channel_check,
    add constraint notification_deliveries_channel_check
        check (channel in ('email', 'whatsapp', 'push')),
    drop constraint notification_deliveries_provider_check,
    add constraint notification_deliveries_provider_check
        check (provider is null or provider in ('brevo', 'meta_whatsapp', 'expo', 'mock'));
