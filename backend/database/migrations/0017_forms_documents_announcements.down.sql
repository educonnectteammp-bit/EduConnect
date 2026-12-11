-- Reverts 0017_forms_documents_announcements. Submission history, documents, reads,
-- attachments, access logs and reminder runs are dropped with their tables (the files
-- themselves stay in storage). Assignment statuses are kept.

drop policy announcements_select on public.announcements;
create policy announcements_select on public.announcements for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (status = 'published' and deleted_at is null
               and (expires_at is null or expires_at > now())
               and private.is_institution_member(institution_id)));

drop policy student_form_assignments_select on public.student_form_assignments;
create policy student_form_assignments_select on public.student_form_assignments
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.is_self_or_guardian(student_id));

drop policy forms_select on public.forms;
create policy forms_select on public.forms for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and status in ('published', 'closed')
               and exists (select 1 from public.student_form_assignments a
                           where a.form_id = forms.id and private.is_self_or_guardian(a.student_id))));

drop policy if exists form_targets_select on public.form_targets;
drop policy if exists documents_select on public.documents;
drop function private.is_assignment_form_creator(uuid);
drop function private.form_reaches_viewer(uuid);
drop function private.is_form_creator(uuid);

drop table public.reminder_runs;
drop table public.document_access_logs;
drop table public.announcement_reads;
drop table public.announcement_attachments;

alter table public.announcements
    add column attachments jsonb not null default '[]'::jsonb
        check (jsonb_typeof(attachments) = 'array');
drop index if exists public.announcements_events_idx;
drop index if exists public.announcements_created_by_idx;
alter table public.announcements
    drop constraint announcements_examination_fkey,
    drop column kind,
    drop column event_starts_at,
    drop column event_ends_at,
    drop column event_venue,
    drop column examination_id,
    drop column published_by,
    drop column archived_at,
    drop column archived_by,
    drop column edited_at,
    drop column edit_count,
    drop column notification_count;

drop table public.documents;
drop table public.form_submission_events;
drop table public.form_submissions;

alter table public.student_form_assignments
    drop constraint student_form_assignments_review_check,
    drop constraint student_form_assignments_reopen_check,
    drop column submitted_by,
    drop column submission_count,
    drop column is_late,
    drop column reopened_until,
    drop column reopened_by,
    drop column reopened_at,
    drop column reopen_reason;
drop index if exists public.student_form_assignments_form_idx;
drop index if exists public.student_form_assignments_reviewed_by_idx;

drop table public.form_targets;

alter table public.forms
    drop constraint forms_window_check,
    drop constraint forms_closed_check,
    drop constraint forms_archived_check,
    drop constraint forms_fields_size_check,
    drop column opens_at,
    drop column allow_resubmission,
    drop column published_by,
    drop column closed_at,
    drop column closed_by,
    drop column archived_at;
drop index if exists public.forms_created_by_idx;

-- The Phase 2 table, as created by 0008 (with its 0012 policy).
create table public.document_submissions (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    assignment_id    uuid not null,
    document_key     text not null check (document_key ~ '^[a-z0-9_]{1,50}$'),
    version          smallint not null default 1 check (version between 1 and 50),
    storage_path     text not null unique,
    original_name    text not null check (length(original_name) between 1 and 255),
    mime_type        text not null
                     check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
    size_bytes       integer not null check (size_bytes between 1 and 10485760),
    checksum_sha256  text check (checksum_sha256 is null or checksum_sha256 ~ '^[0-9a-f]{64}$'),
    status           text not null default 'submitted'
                     check (status in ('submitted', 'accepted', 'rejected', 'superseded')),
    uploaded_by      uuid references public.profiles (id),
    uploaded_at      timestamptz not null default now(),
    reviewed_by      uuid references public.profiles (id),
    reviewed_at      timestamptz,
    review_notes     text,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now(),
    unique (assignment_id, document_key, version),
    foreign key (assignment_id, institution_id)
        references public.student_form_assignments (id, institution_id)
);
create unique index document_submissions_current_key
    on public.document_submissions (assignment_id, document_key)
    where status in ('submitted', 'accepted');
select private.attach_updated_at('public.document_submissions');
alter table public.document_submissions enable row level security;
create policy document_submissions_select on public.document_submissions for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.student_form_assignments a
                      where a.id = assignment_id and private.is_self_or_guardian(a.student_id)));
grant select on public.document_submissions to authenticated;
