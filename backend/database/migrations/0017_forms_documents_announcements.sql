-- Phase 7: forms, documents, announcements and events (ADR-030 to ADR-033).
--
--   * forms gain an opening date, a resubmission rule and close / archive fields. due_at
--     stays the closing date: submissions after it are accepted and marked late until
--     an administrator closes the form (register §8).
--   * form_targets: who a form is for (college, department, course, semester, division
--     or one student). Assignments are resolved from the targets.
--   * student_form_assignments gain who submitted, a late flag, a submission count and
--     an administrator's reopen for one student.
--   * form_submissions: every submitted version with its answers and its review.
--   * form_submission_events: append-only timeline of each assignment.
--   * documents replace the unused document_submissions table: files in private
--     storage, linked to a student and optionally to a form submission, with a
--     verification status. Only the storage path is kept here.
--   * document_access_logs: append-only record of every file download, allowed or
--     refused.
--   * announcements gain a kind (announcement, notice, examination schedule, event),
--     event times and venue, a linked examination, edit and archive fields and
--     publication counts. Attachments move to announcement_attachments.
--   * announcement_reads: who opened which announcement (readership).
--   * reminder_runs: the log of every automatic or manual reminder run.

-- Forms ----------------------------------------------------------------------------------
alter table public.forms
    add column opens_at            timestamptz,
    add column allow_resubmission  boolean not null default true,
    add column published_by        uuid references public.profiles (id),
    add column closed_at           timestamptz,
    add column closed_by           uuid references public.profiles (id),
    add column archived_at         timestamptz,
    add constraint forms_window_check
        check (opens_at is null or due_at is null or due_at > opens_at),
    add constraint forms_closed_check
        check (status <> 'closed' or closed_at is not null),
    add constraint forms_archived_check
        check (status <> 'archived' or archived_at is not null),
    add constraint forms_fields_size_check
        check (jsonb_array_length(fields) <= 30 and jsonb_array_length(required_documents) <= 10);
create index forms_created_by_idx on public.forms (created_by);
create index forms_published_by_idx on public.forms (published_by);
create index forms_closed_by_idx on public.forms (closed_by);

create table public.form_targets (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    form_id         uuid not null,
    target_type     text not null
                    check (target_type in ('institution', 'department', 'course', 'semester',
                                           'division', 'student')),
    -- The department / course / semester / division / student; validated by the API.
    target_id       uuid,
    created_at      timestamptz not null default now(),
    check ((target_type = 'institution') = (target_id is null)),
    foreign key (form_id, institution_id)
        references public.forms (id, institution_id) on delete cascade
);
create unique index form_targets_key
    on public.form_targets (
        form_id, target_type, coalesce(target_id, '00000000-0000-0000-0000-000000000000'::uuid)
    );
create index form_targets_target_idx on public.form_targets (target_type, target_id);

alter table public.student_form_assignments
    add column submitted_by      uuid references public.profiles (id),
    add column submission_count  smallint not null default 0
                                 check (submission_count between 0 and 100),
    add column is_late           boolean not null default false,
    add column reopened_until    timestamptz,
    add column reopened_by       uuid references public.profiles (id),
    add column reopened_at       timestamptz,
    add column reopen_reason     text check (reopen_reason is null or length(reopen_reason) <= 500),
    add constraint student_form_assignments_review_check
        check (status not in ('rejected', 'resubmission_requested')
               or (review_notes is not null and length(trim(review_notes)) > 0)),
    add constraint student_form_assignments_reopen_check
        check ((reopened_until is null) = (reopened_at is null));
create index student_form_assignments_form_idx
    on public.student_form_assignments (form_id, status);
create index student_form_assignments_reviewed_by_idx
    on public.student_form_assignments (reviewed_by);
create index student_form_assignments_submitted_by_idx
    on public.student_form_assignments (submitted_by);
create index student_form_assignments_reopened_by_idx
    on public.student_form_assignments (reopened_by);

-- Submitted versions ---------------------------------------------------------------------
create table public.form_submissions (
    id                 uuid primary key default gen_random_uuid(),
    institution_id     uuid not null,
    assignment_id      uuid not null,
    version            smallint not null check (version between 1 and 100),
    response           jsonb not null default '{}'::jsonb check (jsonb_typeof(response) = 'object'),
    submitted_by       uuid not null references public.profiles (id),
    submitted_by_role  text not null
                       check (submitted_by_role in ('STUDENT', 'PARENT', 'COLLEGE_ADMIN',
                                                    'SUPER_ADMIN')),
    submitted_at       timestamptz not null default now(),
    is_late            boolean not null default false,
    status             text not null default 'submitted'
                       check (status in ('submitted', 'approved', 'rejected',
                                         'resubmission_requested', 'superseded')),
    reviewed_by        uuid references public.profiles (id),
    reviewed_at        timestamptz,
    review_remarks     text check (review_remarks is null or length(review_remarks) <= 2000),
    created_at         timestamptz not null default now(),
    unique (id, institution_id),
    unique (assignment_id, version),
    foreign key (assignment_id, institution_id)
        references public.student_form_assignments (id, institution_id) on delete cascade,
    check (status not in ('rejected', 'resubmission_requested')
           or (review_remarks is not null and length(trim(review_remarks)) > 0)),
    check (status not in ('approved', 'rejected', 'resubmission_requested')
           or (reviewed_by is not null and reviewed_at is not null))
);
create index form_submissions_submitted_by_idx on public.form_submissions (submitted_by);
create index form_submissions_reviewed_by_idx on public.form_submissions (reviewed_by);
create index form_submissions_institution_idx
    on public.form_submissions (institution_id, submitted_at desc);

create table public.form_submission_events (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    assignment_id   uuid not null,
    submission_id   uuid,
    action          text not null
                    check (action in ('assigned', 'submitted', 'resubmitted', 'approved',
                                      'rejected', 'resubmission_requested', 'reopened',
                                      'document_verified', 'document_rejected')),
    actor_id        uuid references public.profiles (id),
    actor_role      text,
    remarks         text check (remarks is null or length(remarks) <= 2000),
    -- clock_timestamp(): events written in one transaction keep their order.
    created_at      timestamptz not null default clock_timestamp(),
    foreign key (assignment_id, institution_id)
        references public.student_form_assignments (id, institution_id) on delete cascade,
    foreign key (submission_id, institution_id)
        references public.form_submissions (id, institution_id) on delete cascade
);
create index form_submission_events_assignment_idx
    on public.form_submission_events (assignment_id, created_at);
create index form_submission_events_submission_idx
    on public.form_submission_events (submission_id) where submission_id is not null;
create index form_submission_events_actor_idx on public.form_submission_events (actor_id);
create trigger trg_form_submission_events_append_only
    before update on public.form_submission_events
    for each row execute function private.reject_modification();

-- Documents ------------------------------------------------------------------------------
-- document_submissions (Phase 2) was never used by the API: documents replaces it.
drop table public.document_submissions;

create table public.documents (
    id                    uuid primary key default gen_random_uuid(),
    institution_id        uuid not null references public.institutions (id),
    student_id            uuid not null,
    -- Set for a file uploaded with a form; null for a document of the student's record.
    assignment_id         uuid,
    submission_id         uuid,
    document_key          text check (document_key is null or document_key ~ '^[a-z0-9_]{1,50}$'),
    category              text not null default 'other'
                          check (category in ('form_upload', 'identity', 'certificate',
                                              'marksheet', 'photo', 'other')),
    title                 text not null check (length(trim(title)) between 2 and 200),
    storage_bucket        text not null check (storage_bucket ~ '^[a-z0-9._-]{3,63}$'),
    storage_path          text not null unique check (length(storage_path) between 10 and 500),
    original_name         text not null check (length(original_name) between 1 and 255),
    mime_type             text not null
                          check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
    size_bytes            integer not null check (size_bytes between 1 and 10485760),
    checksum_sha256       text not null check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
    version               smallint not null default 1 check (version between 1 and 100),
    verification_status   text not null default 'pending'
                          check (verification_status in ('pending', 'verified', 'rejected',
                                                         'superseded')),
    verification_remarks  text check (verification_remarks is null
                                      or length(verification_remarks) <= 1000),
    verified_by           uuid references public.profiles (id),
    verified_at           timestamptz,
    uploaded_by           uuid not null references public.profiles (id),
    uploaded_by_role      text not null,
    created_at            timestamptz not null default now(),
    updated_at            timestamptz not null default now(),
    deleted_at            timestamptz,
    deleted_by            uuid references public.profiles (id),
    unique (id, institution_id),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (assignment_id, institution_id)
        references public.student_form_assignments (id, institution_id),
    foreign key (submission_id, institution_id)
        references public.form_submissions (id, institution_id),
    check ((assignment_id is null) = (document_key is null)),
    check (submission_id is null or assignment_id is not null),
    check ((assignment_id is null) = (category <> 'form_upload')),
    check (verification_status <> 'rejected'
           or (verification_remarks is not null and length(trim(verification_remarks)) > 0)),
    check (verification_status not in ('verified', 'rejected')
           or (verified_by is not null and verified_at is not null))
);
-- One current file per required document of an assignment.
create unique index documents_current_key
    on public.documents (assignment_id, document_key)
    where assignment_id is not null and verification_status <> 'superseded'
      and deleted_at is null;
create index documents_student_idx on public.documents (student_id, created_at desc)
    where deleted_at is null;
create index documents_submission_idx on public.documents (submission_id)
    where submission_id is not null;
create index documents_institution_status_idx
    on public.documents (institution_id, verification_status) where deleted_at is null;
create index documents_uploaded_by_idx on public.documents (uploaded_by);
create index documents_verified_by_idx on public.documents (verified_by);
create index documents_deleted_by_idx on public.documents (deleted_by);

-- Announcements --------------------------------------------------------------------------
alter table public.announcements
    add column kind               text not null default 'announcement'
                                  check (kind in ('announcement', 'notice', 'exam_schedule',
                                                  'event')),
    add column event_starts_at    timestamptz,
    add column event_ends_at      timestamptz,
    add column event_venue        text check (event_venue is null or length(event_venue) <= 200),
    add column examination_id     uuid,
    add column published_by       uuid references public.profiles (id),
    add column archived_at        timestamptz,
    add column archived_by        uuid references public.profiles (id),
    add column edited_at          timestamptz,
    add column edit_count         integer not null default 0 check (edit_count >= 0),
    add column notification_count integer not null default 0 check (notification_count >= 0),
    add constraint announcements_examination_fkey
        foreign key (examination_id, institution_id)
        references public.examinations (id, institution_id),
    add constraint announcements_event_check
        check (kind <> 'event' or event_starts_at is not null),
    add constraint announcements_event_times_check
        check (event_ends_at is null or (event_starts_at is not null
                                         and event_ends_at > event_starts_at)),
    add constraint announcements_event_only_check
        check (kind = 'event' or (event_starts_at is null and event_ends_at is null
                                  and event_venue is null)),
    add constraint announcements_exam_check
        check ((kind = 'exam_schedule') = (examination_id is not null)),
    add constraint announcements_archived_check
        check (status <> 'archived' or archived_at is not null);
-- Attachments live in announcement_attachments now (the column was never written).
alter table public.announcements drop column attachments;
create index announcements_examination_idx on public.announcements (examination_id)
    where examination_id is not null;
create index announcements_events_idx on public.announcements (institution_id, event_starts_at)
    where kind = 'event' and status = 'published' and deleted_at is null;
create index announcements_created_by_idx on public.announcements (created_by);
create index announcements_published_by_idx on public.announcements (published_by);
create index announcements_archived_by_idx on public.announcements (archived_by);

create table public.announcement_attachments (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    announcement_id  uuid not null,
    storage_bucket   text not null check (storage_bucket ~ '^[a-z0-9._-]{3,63}$'),
    storage_path     text not null unique check (length(storage_path) between 10 and 500),
    original_name    text not null check (length(original_name) between 1 and 255),
    mime_type        text not null
                     check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
    size_bytes       integer not null check (size_bytes between 1 and 10485760),
    checksum_sha256  text not null check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
    uploaded_by      uuid not null references public.profiles (id),
    created_at       timestamptz not null default now(),
    deleted_at       timestamptz,
    unique (id, institution_id),
    foreign key (announcement_id, institution_id)
        references public.announcements (id, institution_id) on delete cascade
);
create index announcement_attachments_announcement_idx
    on public.announcement_attachments (announcement_id) where deleted_at is null;
create index announcement_attachments_uploaded_by_idx
    on public.announcement_attachments (uploaded_by);

create table public.announcement_reads (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    announcement_id  uuid not null,
    profile_id       uuid not null references public.profiles (id),
    created_at       timestamptz not null default now(),
    unique (announcement_id, profile_id),
    foreign key (announcement_id, institution_id)
        references public.announcements (id, institution_id) on delete cascade
);
create index announcement_reads_profile_idx on public.announcement_reads (profile_id);

-- File access log ------------------------------------------------------------------------
create table public.document_access_logs (
    id                        uuid primary key default gen_random_uuid(),
    institution_id            uuid not null references public.institutions (id),
    document_id               uuid references public.documents (id) on delete set null,
    announcement_attachment_id uuid
        references public.announcement_attachments (id) on delete set null,
    profile_id                uuid references public.profiles (id),
    actor_role                text,
    action                    text not null check (action in ('download', 'upload', 'delete')),
    outcome                   text not null check (outcome in ('allowed', 'denied')),
    ip_address                inet,
    created_at                timestamptz not null default now()
);
create index document_access_logs_document_idx
    on public.document_access_logs (document_id, created_at desc);
create index document_access_logs_attachment_idx
    on public.document_access_logs (announcement_attachment_id);
create index document_access_logs_profile_idx
    on public.document_access_logs (profile_id, created_at desc);
create index document_access_logs_institution_idx
    on public.document_access_logs (institution_id, created_at desc);
create trigger trg_document_access_logs_append_only
    before update on public.document_access_logs
    for each row
    when (old.document_id is not distinct from new.document_id
          and old.announcement_attachment_id is not distinct from new.announcement_attachment_id)
    execute function private.reject_modification();

-- Reminder runs --------------------------------------------------------------------------
create table public.reminder_runs (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id) on delete cascade,
    trigger_kind    text not null check (trigger_kind in ('scheduled', 'manual')),
    triggered_by    uuid references public.profiles (id),
    counts          jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
    started_at      timestamptz not null default now(),
    finished_at     timestamptz,
    created_at      timestamptz not null default now()
);
create index reminder_runs_institution_idx on public.reminder_runs (institution_id, started_at desc);
create index reminder_runs_triggered_by_idx on public.reminder_runs (triggered_by);

-- Row-level security (read-only for clients) ---------------------------------------------
-- forms and student_form_assignments refer to each other, so each policy reads the other
-- table through a security definer helper (a plain subquery would recurse).
create or replace function private.is_form_creator(p_form uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (select 1 from public.forms f
                   where f.id = p_form and f.created_by = private.current_profile_id())
$$;

create or replace function private.form_reaches_viewer(p_form uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (select 1 from public.student_form_assignments a
                   where a.form_id = p_form and private.is_self_or_guardian(a.student_id))
$$;

create or replace function private.is_assignment_form_creator(p_assignment uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (select 1 from public.student_form_assignments a
                   join public.forms f on f.id = a.form_id
                   where a.id = p_assignment and f.created_by = private.current_profile_id())
$$;

revoke all on function private.is_form_creator(uuid), private.form_reaches_viewer(uuid),
    private.is_assignment_form_creator(uuid) from public;
grant execute on function private.is_form_creator(uuid), private.form_reaches_viewer(uuid),
    private.is_assignment_form_creator(uuid) to authenticated;

-- Forms: administrators, the teacher who created the form, and the student / guardians
-- it is assigned to once published.
drop policy forms_select on public.forms;
create policy forms_select on public.forms for select to authenticated
    using (private.is_institution_admin(institution_id)
           or created_by = (select private.current_profile_id())
           or (deleted_at is null and status in ('published', 'closed')
               and private.form_reaches_viewer(id)));

drop policy student_form_assignments_select on public.student_form_assignments;
create policy student_form_assignments_select on public.student_form_assignments
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.is_self_or_guardian(student_id)
           or private.is_form_creator(form_id));

alter table public.form_targets enable row level security;
alter table public.form_submissions enable row level security;
alter table public.form_submission_events enable row level security;
alter table public.documents enable row level security;
alter table public.announcement_attachments enable row level security;
alter table public.announcement_reads enable row level security;
alter table public.document_access_logs enable row level security;
alter table public.reminder_runs enable row level security;
grant select on public.form_targets, public.form_submissions, public.form_submission_events,
    public.documents, public.announcement_attachments, public.announcement_reads,
    public.document_access_logs, public.reminder_runs to authenticated;

create policy form_targets_select on public.form_targets for select to authenticated
    using (private.is_institution_admin(institution_id) or private.is_form_creator(form_id));

create policy form_submissions_select on public.form_submissions for select to authenticated
    using (exists (select 1 from public.student_form_assignments a where a.id = assignment_id));

create policy form_submission_events_select on public.form_submission_events
    for select to authenticated
    using (exists (select 1 from public.student_form_assignments a where a.id = assignment_id));

-- Documents: administrators, the student and guardians, and the teacher whose form the
-- file was uploaded to. Deleted files are visible to administrators only.
create policy documents_select on public.documents for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null
               and (private.is_self_or_guardian(student_id)
                    or private.is_assignment_form_creator(assignment_id))));

create policy announcement_attachments_select on public.announcement_attachments
    for select to authenticated
    using (deleted_at is null
           and exists (select 1 from public.announcements a where a.id = announcement_id));

create policy announcement_reads_select on public.announcement_reads for select to authenticated
    using (private.is_institution_admin(institution_id)
           or profile_id = (select private.current_profile_id()));

create policy document_access_logs_select on public.document_access_logs
    for select to authenticated
    using (private.is_institution_admin(institution_id));

create policy reminder_runs_select on public.reminder_runs for select to authenticated
    using (private.is_institution_admin(institution_id));

-- Announcements: also visible to the teacher who wrote them.
drop policy announcements_select on public.announcements;
create policy announcements_select on public.announcements for select to authenticated
    using (private.is_institution_admin(institution_id)
           or created_by = (select private.current_profile_id())
           or (status = 'published' and deleted_at is null
               and (expires_at is null or expires_at > now())
               and private.is_institution_member(institution_id)));

select private.attach_updated_at('public.documents');
