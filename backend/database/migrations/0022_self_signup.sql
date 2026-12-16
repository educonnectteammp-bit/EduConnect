-- 0022_self_signup
-- Self sign-up behind admin approval, and parent-student link codes (ADR-055,
-- register §14).
--
--   institutions.signup_enabled
--                           sign-up is off until a college admin switches it on; the
--                           sign-up form lists the colleges that have it on.
--   institutions.signup_auto_approve
--                           when on (default), an applicant whose verified email and ID
--                           match the college's own record starts at once (design v2).
--   email_verification_codes / email_code_sends
--                           the 6-digit code emailed at sign-up (hashed) and a send log
--                           for the hourly limit.
--   profiles.status         gains 'pending' (applied, waiting for approval) and
--                           'rejected'. Neither can open a session or pass RLS.
--   signup_requests         one row per application with the submitted details and the
--                           admin's decision. Approval attaches the login to an
--                           existing record or creates one (student_id / parent_id /
--                           teacher_id record which).
--   student_link_codes      one 6-digit code per student with a login, unique within
--                           the college, shown only to the student.
--   parent_link_requests    a parent's request to be linked to a student by code. The
--                           student_parents row is only inserted when an admin approves.
--   link_code_failures      wrong codes per parent login, for the lockout (kept in the
--                           database so a restart does not reset it).

alter table public.institutions
    add column signup_enabled boolean not null default false,
    add column signup_auto_approve boolean not null default true;

alter table public.profiles
    drop constraint profiles_status_check,
    add constraint profiles_status_check
        check (status in ('invited', 'active', 'disabled', 'pending', 'rejected'));

create table public.signup_requests (
    id                 uuid primary key default gen_random_uuid(),
    institution_id     uuid not null references public.institutions (id),
    profile_id         uuid not null,
    role               text not null check (role in ('TEACHER', 'STUDENT', 'PARENT')),
    email              text not null check (private.is_email(email)),
    full_name          text not null check (length(trim(full_name)) between 1 and 200),
    phone              text check (phone is null or private.is_e164(phone)),
    -- Role fields: enrollment_no, date_of_birth (student); employee_no, department_id,
    -- designation, qualification (teacher); occupation, preferred_language (parent).
    details            jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
    status             text not null default 'pending'
                       check (status in ('pending', 'approved', 'rejected', 'needs_info')),
    email_verified_at  timestamptz,
    -- Approved by the college's records match (design v2), not by a person.
    auto_approved      boolean not null default false,
    student_id         uuid,
    parent_id          uuid,
    teacher_id         uuid,
    reviewed_by        uuid references public.profiles (id),
    reviewed_at        timestamptz,
    review_note        text check (review_note is null or length(review_note) <= 500),
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now(),
    check ((status = 'pending') = (reviewed_at is null)),
    check (status <> 'approved' or num_nonnulls(student_id, parent_id, teacher_id) = 1),
    foreign key (profile_id, institution_id)
        references public.profiles (id, institution_id) on delete cascade,
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (parent_id, institution_id) references public.parents (id, institution_id),
    foreign key (teacher_id, institution_id) references public.teachers (id, institution_id)
);
create index signup_requests_profile_idx on public.signup_requests (profile_id);
create unique index signup_requests_one_pending
    on public.signup_requests (profile_id) where status = 'pending';
create index signup_requests_queue_idx
    on public.signup_requests (institution_id, status, created_at);
create index signup_requests_student_idx
    on public.signup_requests (student_id) where student_id is not null;
create index signup_requests_parent_idx
    on public.signup_requests (parent_id) where parent_id is not null;
create index signup_requests_teacher_idx
    on public.signup_requests (teacher_id) where teacher_id is not null;

create table public.student_link_codes (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    student_id      uuid not null unique,
    code            text not null check (code ~ '^[1-9][0-9]{5}$'),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (institution_id, code),
    foreign key (student_id, institution_id)
        references public.students (id, institution_id) on delete cascade
);

create table public.parent_link_requests (
    id                 uuid primary key default gen_random_uuid(),
    institution_id     uuid not null,
    parent_profile_id  uuid not null,
    student_id         uuid not null,
    relationship       text not null
                       check (relationship in ('father', 'mother', 'guardian',
                                               'grandparent', 'sibling', 'other')),
    status             text not null default 'pending'
                       check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
    -- How the parent named the child: the child's 6-digit code or admission number.
    method             text not null default 'code' check (method in ('code', 'admission_no')),
    reviewed_by        uuid references public.profiles (id),
    reviewed_at        timestamptz,
    review_note        text check (review_note is null or length(review_note) <= 500),
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now(),
    check ((status in ('pending', 'withdrawn')) = (reviewed_at is null)),
    foreign key (parent_profile_id, institution_id)
        references public.profiles (id, institution_id) on delete cascade,
    foreign key (student_id, institution_id) references public.students (id, institution_id)
);
create index parent_link_requests_parent_idx on public.parent_link_requests (parent_profile_id);
create index parent_link_requests_student_idx on public.parent_link_requests (student_id);
create unique index parent_link_requests_one_pending
    on public.parent_link_requests (parent_profile_id, student_id) where status = 'pending';
create index parent_link_requests_queue_idx
    on public.parent_link_requests (institution_id, status, created_at);

create table public.link_code_failures (
    id          uuid primary key default gen_random_uuid(),
    profile_id  uuid not null references public.profiles (id) on delete cascade,
    created_at  timestamptz not null default now()
);
create index link_code_failures_profile_idx on public.link_code_failures (profile_id, created_at);

-- One live code per applicant; only a hash is stored. The API checks expiry and tries.
create table public.email_verification_codes (
    id          uuid primary key default gen_random_uuid(),
    profile_id  uuid not null unique references public.profiles (id) on delete cascade,
    code_hash   text not null,
    expires_at  timestamptz not null,
    attempts    integer not null default 0 check (attempts >= 0),
    created_at  timestamptz not null default now()
);

create table public.email_code_sends (
    id          uuid primary key default gen_random_uuid(),
    profile_id  uuid not null references public.profiles (id) on delete cascade,
    created_at  timestamptz not null default now()
);
create index email_code_sends_profile_idx on public.email_code_sends (profile_id, created_at);

select private.attach_updated_at('public.signup_requests');
select private.attach_updated_at('public.student_link_codes');
select private.attach_updated_at('public.parent_link_requests');

-- The API reaches these tables with its own database role. Direct client access is
-- read-only: admins of the college see the queues; a student sees their own code;
-- a parent sees their own link requests. Nobody reads another person's code.
alter table public.signup_requests enable row level security;
alter table public.student_link_codes enable row level security;
alter table public.parent_link_requests enable row level security;
alter table public.link_code_failures enable row level security;
-- Codes are the API's business only: RLS on and no policy, so clients read nothing.
alter table public.email_verification_codes enable row level security;
alter table public.email_code_sends enable row level security;
grant select on public.signup_requests, public.student_link_codes,
    public.parent_link_requests to authenticated;

create policy signup_requests_select on public.signup_requests
    for select to authenticated
    using ((select private.is_institution_admin(institution_id)));

create policy student_link_codes_select on public.student_link_codes
    for select to authenticated
    using ((select private.is_own_student(student_id)));

create policy parent_link_requests_select on public.parent_link_requests
    for select to authenticated
    using (
        parent_profile_id = (select private.current_profile_id())
        or (select private.is_institution_admin(institution_id))
    );

-- Random 6-digit code (100000-999999) unique within the college. gen_random_uuid()
-- is cryptographically random; its first 32 bits are fully random in a v4 UUID.
create or replace function private.new_link_code(p_institution uuid)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
    candidate text;
begin
    loop
        candidate := (100000 + (('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
                      ::bit(32)::bigint % 900000))::text;
        exit when not exists (
            select 1 from public.student_link_codes
            where institution_id = p_institution and code = candidate
        );
    end loop;
    return candidate;
end;
$$;

-- Every student who already has a login gets a code now.
do $$
declare
    s record;
begin
    for s in
        select id, institution_id from public.students
        where profile_id is not null and deleted_at is null
    loop
        insert into public.student_link_codes (institution_id, student_id, code)
        values (s.institution_id, s.id, private.new_link_code(s.institution_id));
    end loop;
end
$$;
