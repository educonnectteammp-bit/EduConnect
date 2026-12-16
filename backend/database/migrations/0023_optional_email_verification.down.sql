drop table public.email_verification_reminders;
drop index public.profiles_unverified_idx;

alter table public.institutions
    drop constraint institutions_verification_order,
    drop column verification_auto_reminders,
    drop column verification_first_after_hours,
    drop column verification_second_after_hours,
    drop column verification_final_after_hours,
    drop column verification_cooldown_hours,
    drop column verification_max_reminders,
    add column signup_auto_approve boolean not null default true;

drop trigger profiles_office_account_verified on public.profiles;
drop function private.office_account_verified();
drop index public.profiles_pending_email_key;
alter table public.profiles
    drop column pending_email,
    drop column email_verified_at;
