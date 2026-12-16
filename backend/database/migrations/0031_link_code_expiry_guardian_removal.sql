-- Phase 10 (student spec S-63..S-70; plan M7, A-183, A-206).
--
-- Parent link codes: looked up by an HMAC of the code (server key), kept readable for
-- the student only as an encrypted copy, valid for the college's link_code_hours, and
-- generated at most a few times a day. Plain-text codes cannot be converted to this
-- form here (the key lives in the API), so existing codes are cleared: a student's
-- next visit to "Parent / Guardian Access" makes a new one.
--
-- Students can ask the college to remove a linked guardian; the office decides.

delete from public.student_link_codes;
drop function private.new_link_code(uuid);

alter table public.student_link_codes
    drop constraint student_link_codes_institution_id_code_key,
    drop column code,
    add column code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
    add column code_secret text not null check (length(code_secret) between 20 and 400),
    add column expires_at timestamptz not null,
    add column generated_count integer not null default 1 check (generated_count >= 0),
    add column window_started_at timestamptz not null default now(),
    add constraint student_link_codes_institution_hash_key unique (institution_id, code_hash);

alter table public.institutions
    add column link_code_hours integer not null default 48
        check (link_code_hours between 1 and 168);

create table public.guardian_removal_requests (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    student_id      uuid not null,
    parent_id       uuid not null,
    reason          text check (reason is null or length(reason) <= 500),
    status          text not null default 'pending'
                    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
    requested_by    uuid not null references public.profiles (id),
    decided_by      uuid references public.profiles (id),
    decided_at      timestamptz,
    decision_note   text check (decision_note is null or length(decision_note) <= 500),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    check ((status in ('pending', 'cancelled')) = (decided_at is null)),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (parent_id, institution_id) references public.parents (id, institution_id)
);
create unique index guardian_removal_requests_open_key
    on public.guardian_removal_requests (student_id, parent_id) where status = 'pending';
create index guardian_removal_requests_student_idx
    on public.guardian_removal_requests (student_id);
create index guardian_removal_requests_parent_idx
    on public.guardian_removal_requests (parent_id);
create index guardian_removal_requests_queue_idx
    on public.guardian_removal_requests (institution_id, status, created_at);
create index guardian_removal_requests_requested_by_idx
    on public.guardian_removal_requests (requested_by);
create index guardian_removal_requests_decided_by_idx
    on public.guardian_removal_requests (decided_by);
select private.attach_updated_at('public.guardian_removal_requests');

alter table public.guardian_removal_requests enable row level security;
grant select on public.guardian_removal_requests to authenticated;
create policy guardian_removal_requests_select on public.guardian_removal_requests
    for select to authenticated
    using ((select private.is_own_student(student_id))
           or (select private.is_institution_admin(institution_id)));
