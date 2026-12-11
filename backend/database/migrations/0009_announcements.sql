-- 0009_announcements
-- An announcement is published to one or more targets (whole institution, a
-- department, course, semester, division or a single student) for an audience
-- (students, parents, teachers, staff, everyone).

create table public.announcements (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    title           text not null check (length(trim(title)) between 2 and 200),
    body            text not null check (length(body) between 1 and 20000),
    category        text not null default 'general'
                    check (category in ('general', 'academic', 'exam', 'fee', 'event',
                                        'holiday', 'emergency')),
    priority        text not null default 'normal' check (priority in ('normal', 'important', 'urgent')),
    status          text not null default 'draft'
                    check (status in ('draft', 'scheduled', 'published', 'archived')),
    publish_at      timestamptz,
    published_at    timestamptz,
    expires_at      timestamptz,
    attachments     jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array'),
    created_by      uuid references public.profiles (id),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    unique (id, institution_id),
    check (status <> 'scheduled' or publish_at is not null),
    check (status not in ('published', 'archived') or published_at is not null),
    check (expires_at is null or published_at is null or expires_at > published_at)
);
create index announcements_feed_idx
    on public.announcements (institution_id, published_at desc)
    where status = 'published' and deleted_at is null;
create index announcements_scheduled_idx
    on public.announcements (publish_at) where status = 'scheduled';

create table public.announcement_targets (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    announcement_id  uuid not null,
    target_type      text not null
                     check (target_type in ('institution', 'department', 'course', 'semester',
                                            'division', 'student')),
    -- Polymorphic: the id of the department/course/semester/division/student.
    -- Existence and institution are validated by the API when the target is created.
    target_id        uuid,
    audience         text not null default 'all'
                     check (audience in ('all', 'students', 'parents', 'teachers', 'staff')),
    created_at       timestamptz not null default now(),
    check ((target_type = 'institution') = (target_id is null)),
    foreign key (announcement_id, institution_id)
        references public.announcements (id, institution_id) on delete cascade
);
create unique index announcement_targets_key
    on public.announcement_targets (
        announcement_id, target_type,
        coalesce(target_id, '00000000-0000-0000-0000-000000000000'::uuid), audience
    );
create index announcement_targets_target_idx
    on public.announcement_targets (target_type, target_id);

select private.attach_updated_at('public.announcements');
