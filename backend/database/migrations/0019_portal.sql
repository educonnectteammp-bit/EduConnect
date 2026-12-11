-- Phase 9: parent and student portals (ADR-039 to ADR-042).
--
--   * feedback_queries gain who assigned a query to a teacher and when, and a closing
--     note. Queries land in the administrators' queue; an administrator may assign one
--     to a teacher of the same college, who answers it (register §10).
--   * contact_change_requests: a guardian asks the office to change their email (the
--     sign-in identity). Mobile and WhatsApp numbers change at once from the portal and
--     need no request; a student changes their own phone and address at once.

-- Queries --------------------------------------------------------------------------------
alter table public.feedback_queries
    add column assigned_by  uuid references public.profiles (id),
    add column assigned_at  timestamptz,
    add column closed_at    timestamptz,
    add constraint feedback_queries_assignment_check
        check ((assigned_to is null) = (assigned_at is null));

-- The queue, submitter and assignee indexes already exist (0011).

-- Contact change requests ----------------------------------------------------------------
create table public.contact_change_requests (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    requested_by    uuid not null references public.profiles (id),
    parent_id       uuid not null,
    field           text not null check (field in ('email')),
    old_value       text,
    new_value       text not null check (private.is_email(new_value)),
    note            text check (note is null or length(note) <= 500),
    status          text not null default 'pending'
                    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
    decided_by      uuid references public.profiles (id),
    decided_at      timestamptz,
    decision_note   text check (decision_note is null or length(decision_note) <= 500),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (id, institution_id),
    foreign key (parent_id, institution_id) references public.parents (id, institution_id),
    check ((status in ('pending', 'cancelled')) = (decided_at is null)),
    check ((decided_by is null) or (decided_at is not null))
);

-- One open request per guardian and field.
create unique index contact_change_requests_open_idx
    on public.contact_change_requests (parent_id, field) where status = 'pending';
create index contact_change_requests_queue_idx
    on public.contact_change_requests (institution_id, status, created_at desc);
create index contact_change_requests_requested_by_idx
    on public.contact_change_requests (requested_by);
create index contact_change_requests_decided_by_idx
    on public.contact_change_requests (decided_by) where decided_by is not null;

select private.attach_updated_at('public.contact_change_requests');

alter table public.contact_change_requests enable row level security;
grant select on public.contact_change_requests to authenticated;
create policy contact_change_requests_select on public.contact_change_requests
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or requested_by = (select private.current_profile_id()));
