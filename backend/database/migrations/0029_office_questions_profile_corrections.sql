-- 0029 Ask the Office and My Details (student master spec Phase 8, S-53..S-56; A-204).
--
--   feedback_queries.category          + admission, documents
--   feedback_query_events.kind         + follow_up: the sender writes again on an open or
--                                        answered question
--   feedback_query_attachments         files the sender adds (PDF, JPEG, PNG; private)
--   contact_change_requests            also a student's request to correct their name,
--                                        date of birth or email; the office decides

alter table public.feedback_queries drop constraint feedback_queries_category_check;
alter table public.feedback_queries add constraint feedback_queries_category_check
    check (category in ('academic', 'attendance', 'fee', 'exam', 'admission', 'documents',
                        'technical', 'general', 'complaint', 'suggestion'));

alter table public.feedback_query_events drop constraint feedback_query_events_kind_check;
alter table public.feedback_query_events add constraint feedback_query_events_kind_check
    check (kind in ('submitted', 'reply', 'follow_up', 'note', 'assigned', 'unassigned',
                    'status', 'closed', 'reopened'));
alter table public.feedback_query_events drop constraint feedback_query_events_text_check;
alter table public.feedback_query_events add constraint feedback_query_events_text_check
    check (kind not in ('reply', 'note', 'follow_up') or body is not null);

create table public.feedback_query_attachments (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    query_id        uuid not null,
    storage_bucket  text not null check (storage_bucket ~ '^[a-z0-9._-]{3,63}$'),
    storage_path    text not null unique check (length(storage_path) between 10 and 500),
    original_name   text not null check (length(original_name) between 1 and 255),
    mime_type       text not null
                    check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
    size_bytes      integer not null check (size_bytes between 1 and 10485760),
    checksum_sha256 text not null check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
    uploaded_by     uuid not null references public.profiles (id),
    created_at      timestamptz not null default now(),
    constraint feedback_query_attachments_query_fkey foreign key (query_id, institution_id)
        references public.feedback_queries (id, institution_id) on delete cascade
);
create index feedback_query_attachments_query_idx
    on public.feedback_query_attachments (query_id, institution_id, created_at);
create index feedback_query_attachments_uploaded_by_idx
    on public.feedback_query_attachments (uploaded_by);

alter table public.feedback_query_attachments enable row level security;
grant select on public.feedback_query_attachments to authenticated;
create policy feedback_query_attachments_select on public.feedback_query_attachments
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.feedback_queries q
                      where q.id = query_id and q.deleted_at is null
                        and (q.submitted_by = (select private.current_profile_id())
                             or q.assigned_to = (select private.current_profile_id()))));

-- Corrections: a guardian (email) or a student (name, date of birth, email).
alter table public.contact_change_requests
    alter column parent_id drop not null,
    add column student_id uuid,
    add constraint contact_change_requests_student_fkey foreign key (student_id, institution_id)
        references public.students (id, institution_id),
    add constraint contact_change_requests_owner_check
        check ((parent_id is null) <> (student_id is null)),
    drop constraint contact_change_requests_field_check,
    add constraint contact_change_requests_field_check
        check (field in ('email', 'full_name', 'date_of_birth')
               and (field = 'email' or student_id is not null)),
    drop constraint contact_change_requests_new_value_check,
    add constraint contact_change_requests_new_value_check
        check (case field
                   when 'email' then private.is_email(new_value)
                   when 'full_name' then length(trim(new_value)) between 2 and 200
                   when 'date_of_birth' then new_value ~ '^\d{4}-\d{2}-\d{2}$'
               end);
drop index public.contact_change_requests_open_idx;
create unique index contact_change_requests_open_idx
    on public.contact_change_requests (coalesce(parent_id, student_id), field)
    where status = 'pending';
create index contact_change_requests_student_idx
    on public.contact_change_requests (student_id) where student_id is not null;
-- The open-request index above no longer leads with parent_id; keep it indexed.
create index contact_change_requests_parent_idx
    on public.contact_change_requests (parent_id) where parent_id is not null;
