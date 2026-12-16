-- 0025 Students choose their class; admins correct login emails (user request
-- 2026-12-14, register A-195..A-197).
--
--   enrollment_requests   an approved student with a verified email who is in no class
--                         asks for a semester, division and roll number. Nothing reaches
--                         teachers' lists until an admin accepts (and may change) it; the
--                         accepted request creates the student_enrollments row.
--   profiles.email_recheck  an admin changed the login email: the new address counts as
--                         not verified until the person opens a verification link sent
--                         to it (the provider checks the link; A-197).

create table public.enrollment_requests (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    student_id      uuid not null,
    semester_id     uuid not null,
    division_id     uuid not null,
    roll_no         integer not null check (roll_no between 1 and 9999),
    status          text not null default 'pending'
                    check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
    enrollment_id   uuid references public.student_enrollments (id),
    review_note     text check (review_note is null or length(review_note) <= 500),
    reviewed_by     uuid references public.profiles (id),
    reviewed_at     timestamptz,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    check ((status = 'pending') = (reviewed_at is null)),
    check (status <> 'approved' or enrollment_id is not null),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (semester_id, institution_id) references public.semesters (id, institution_id),
    foreign key (division_id, semester_id) references public.divisions (id, semester_id)
);
create unique index enrollment_requests_one_pending
    on public.enrollment_requests (student_id) where status = 'pending';
create index enrollment_requests_queue_idx
    on public.enrollment_requests (institution_id, status, created_at);
create index enrollment_requests_division_idx
    on public.enrollment_requests (division_id, roll_no) where status = 'pending';
create index enrollment_requests_reviewed_by_idx on public.enrollment_requests (reviewed_by);
create index enrollment_requests_enrollment_idx on public.enrollment_requests (enrollment_id);
create index enrollment_requests_semester_idx on public.enrollment_requests (semester_id);

select private.attach_updated_at('public.enrollment_requests');

alter table public.enrollment_requests enable row level security;
grant select on public.enrollment_requests to authenticated;
create policy enrollment_requests_select on public.enrollment_requests
    for select to authenticated
    using (
        (select private.is_own_student(student_id))
        or (select private.is_institution_admin(institution_id))
    );

alter table public.profiles
    add column email_recheck boolean not null default false;
