drop function private.new_link_code(uuid);
drop table public.email_code_sends;
drop table public.email_verification_codes;
drop table public.link_code_failures;
drop table public.parent_link_requests;
drop table public.student_link_codes;
drop table public.signup_requests;

-- Applicants who were never approved have no place in the old status set.
delete from public.profiles where status in ('pending', 'rejected');
alter table public.profiles
    drop constraint profiles_status_check,
    add constraint profiles_status_check check (status in ('invited', 'active', 'disabled'));

alter table public.institutions
    drop column signup_auto_approve,
    drop column signup_enabled;
