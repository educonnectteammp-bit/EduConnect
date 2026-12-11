-- 0008_forms_documents
-- forms (defined by the college) -> student_form_assignments (one per student per
-- form, tracks the workflow) -> document_submissions (uploaded files, versioned so a
-- rejected document can be resubmitted without losing history).
-- Files live in Supabase Storage (private bucket); only the object path is stored here.

create table public.forms (
    id                   uuid primary key default gen_random_uuid(),
    institution_id       uuid not null references public.institutions (id),
    title                text not null check (length(trim(title)) between 2 and 200),
    description          text,
    form_type            text not null default 'document_upload'
                         check (form_type in ('document_upload', 'information', 'consent', 'survey')),
    -- Field and document definitions (validated by the API).
    fields               jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array'),
    required_documents   jsonb not null default '[]'::jsonb
                         check (jsonb_typeof(required_documents) = 'array'),
    due_at               timestamptz,
    status               text not null default 'draft'
                         check (status in ('draft', 'published', 'closed', 'archived')),
    published_at         timestamptz,
    created_by           uuid references public.profiles (id),
    created_at           timestamptz not null default now(),
    updated_at           timestamptz not null default now(),
    deleted_at           timestamptz,
    unique (id, institution_id),
    check (status = 'draft' or published_at is not null)
);
create index forms_institution_status_idx on public.forms (institution_id, status);

create table public.student_form_assignments (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    form_id         uuid not null,
    student_id      uuid not null,
    status          text not null default 'pending'
                    check (status in ('pending', 'submitted', 'approved', 'rejected',
                                      'resubmission_requested')),
    response        jsonb not null default '{}'::jsonb check (jsonb_typeof(response) = 'object'),
    assigned_at     timestamptz not null default now(),
    submitted_at    timestamptz,
    reviewed_at     timestamptz,
    reviewed_by     uuid references public.profiles (id),
    review_notes    text,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (id, institution_id),
    unique (form_id, student_id),
    foreign key (form_id, institution_id) references public.forms (id, institution_id),
    foreign key (student_id, institution_id) references public.students (id, institution_id)
);
create index student_form_assignments_student_idx
    on public.student_form_assignments (student_id, status);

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
-- Only one live (not superseded/rejected) upload per required document.
create unique index document_submissions_current_key
    on public.document_submissions (assignment_id, document_key)
    where status in ('submitted', 'accepted');

select private.attach_updated_at('public.forms');
select private.attach_updated_at('public.student_form_assignments');
select private.attach_updated_at('public.document_submissions');
