-- 0011_feedback_audit
-- feedback_queries: questions/complaints from students and parents to the college.
-- audit_logs: append-only record of security-relevant and data-changing actions.
-- Audit rows have no foreign keys on purpose: they must outlive whatever they describe.

create table public.feedback_queries (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    submitted_by    uuid not null references public.profiles (id),
    -- The child/student the query is about (a parent may have several).
    student_id      uuid,
    category        text not null
                    check (category in ('academic', 'attendance', 'fee', 'exam', 'technical',
                                        'general', 'complaint', 'suggestion')),
    subject         text not null check (length(trim(subject)) between 2 and 200),
    message         text not null check (length(message) between 1 and 5000),
    priority        text not null default 'normal' check (priority in ('low', 'normal', 'high')),
    status          text not null default 'open'
                    check (status in ('open', 'in_progress', 'resolved', 'closed')),
    assigned_to     uuid references public.profiles (id),
    response        text check (response is null or length(response) <= 5000),
    responded_by    uuid references public.profiles (id),
    responded_at    timestamptz,
    resolved_at     timestamptz,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    check ((response is null) = (responded_at is null)),
    foreign key (student_id, institution_id) references public.students (id, institution_id)
);
create index feedback_queries_inbox_idx
    on public.feedback_queries (institution_id, status, created_at desc) where deleted_at is null;
create index feedback_queries_submitter_idx on public.feedback_queries (submitted_by, created_at desc);
create index feedback_queries_assignee_idx
    on public.feedback_queries (assigned_to) where assigned_to is not null;
create index feedback_queries_student_idx
    on public.feedback_queries (student_id) where student_id is not null;

create table public.audit_logs (
    id                uuid primary key default gen_random_uuid(),
    occurred_at       timestamptz not null default now(),
    institution_id    uuid,
    actor_profile_id  uuid,
    actor_role        text,
    action            text not null check (action ~ '^[a-z0-9_.]{2,100}$'),
    entity_type       text,
    entity_id         uuid,
    outcome           text not null default 'success' check (outcome in ('success', 'denied', 'failure')),
    request_id        text,
    ip_address        inet,
    user_agent        text check (user_agent is null or length(user_agent) <= 512),
    -- Changed fields / context. Never passwords, tokens or file contents.
    metadata          jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object')
);
create index audit_logs_institution_idx on public.audit_logs (institution_id, occurred_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_profile_id, occurred_at desc);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);
create index audit_logs_action_idx on public.audit_logs (action, occurred_at desc);

create trigger trg_audit_logs_append_only
    before update or delete on public.audit_logs
    for each row execute function private.reject_modification();
create trigger trg_audit_logs_no_truncate
    before truncate on public.audit_logs
    for each statement execute function private.reject_modification();

select private.attach_updated_at('public.feedback_queries');
