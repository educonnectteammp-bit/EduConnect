-- 0023 Optional email verification, direct login and admin reminders (design v3,
-- docs/architecture/email-verification-design.md, register A-176..A-179).
--
-- Accounts are created and logged in at once; the email is verified later from
-- Account Settings through a Supabase Auth link. Supabase Auth's email_confirmed_at is
-- the source of truth; profiles.email_verified_at is the API's read copy, written only
-- after Supabase confirms. The admin approves every new account (A-177), so the
-- automatic start setting goes.
--
--   profiles.email_verified_at        copy of auth.users.email_confirmed_at
--   profiles.pending_email            a new address waiting for its confirmation link
--   institutions.verification_*       reminder limits and the optional automatic
--                                     reminders (off until an admin turns them on)
--   email_verification_reminders      reminder history (manual and automatic)

alter table public.profiles
    add column email_verified_at timestamptz,
    add column pending_email     text check (pending_email is null or pending_email = lower(pending_email));

create unique index profiles_pending_email_key
    on public.profiles (pending_email) where pending_email is not null and deleted_at is null;

-- Accounts made by the college office get their login confirmed in Supabase at once
-- (the office checked the address), so they count as verified.
update public.profiles set email_verified_at = coalesce(last_login_at, created_at)
where status in ('active', 'invited', 'disabled');

-- The same for every account the office makes from now on (status 'invited' or
-- 'active' at creation; its Supabase login is created confirmed). Self sign-up
-- inserts 'pending' and stays unverified until Supabase confirms the link.
create or replace function private.office_account_verified()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.email_verified_at is null and new.status in ('invited', 'active') then
        new.email_verified_at := now();
    end if;
    return new;
end;
$$;

create trigger profiles_office_account_verified
    before insert on public.profiles
    for each row execute function private.office_account_verified();

alter table public.institutions
    drop column signup_auto_approve,
    add column verification_auto_reminders boolean not null default false,
    add column verification_first_after_hours  integer not null default 24
        check (verification_first_after_hours between 1 and 720),
    add column verification_second_after_hours integer not null default 72
        check (verification_second_after_hours between 1 and 720),
    add column verification_final_after_hours  integer not null default 168
        check (verification_final_after_hours between 1 and 720),
    add column verification_cooldown_hours     integer not null default 24
        check (verification_cooldown_hours between 1 and 720),
    add column verification_max_reminders      integer not null default 3
        check (verification_max_reminders between 1 and 10),
    add constraint institutions_verification_order check (
        verification_first_after_hours < verification_second_after_hours
        and verification_second_after_hours < verification_final_after_hours);

create table public.email_verification_reminders (
    id                 uuid primary key default gen_random_uuid(),
    institution_id     uuid not null references public.institutions (id) on delete cascade,
    profile_id         uuid not null references public.profiles (id) on delete cascade,
    email              text not null,
    sent_by            uuid references public.profiles (id) on delete set null,
    kind               text not null
                       check (kind in ('manual', 'auto_first', 'auto_second', 'auto_final')),
    provider_accepted  boolean not null,
    delivery_status    text not null default 'unknown'
                       check (delivery_status in ('unknown', 'sent', 'failed')),
    failure_reason     text,
    created_at         timestamptz not null default now(),
    check (kind = 'manual' or sent_by is null),
    check (provider_accepted or failure_reason is not null)
);

-- Each automatic reminder goes once per account.
create unique index email_verification_reminders_auto_key
    on public.email_verification_reminders (profile_id, kind) where kind <> 'manual';
create index email_verification_reminders_profile_idx
    on public.email_verification_reminders (profile_id, created_at desc);
create index email_verification_reminders_institution_idx
    on public.email_verification_reminders (institution_id, created_at desc);
create index email_verification_reminders_sent_by_idx
    on public.email_verification_reminders (sent_by) where sent_by is not null;
create index profiles_unverified_idx
    on public.profiles (institution_id, created_at) where email_verified_at is null;

-- Read-only for the college's admins; only the API writes.
alter table public.email_verification_reminders enable row level security;
grant select on public.email_verification_reminders to authenticated;
create policy email_verification_reminders_select on public.email_verification_reminders
    for select to authenticated
    using ((select private.is_institution_admin(institution_id)));
