-- Phase 10: reports, analytics, feedback and system history (ADR-043 to ADR-046).
--
--   * feedback_query_events: the history of a query from the parent and student portal.
--     Every reply, internal staff note, assignment and status change is a row, and rows
--     are never changed or deleted (append-only, like audit_logs). Families see the
--     replies and status changes; internal notes and who handles the query are for
--     staff only (register §11).
--   * feedback_queries.response stays the latest reply, kept by the application.

alter table public.feedback_queries
    add constraint feedback_queries_id_institution_key unique (id, institution_id);

create table public.feedback_query_events (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    query_id         uuid not null,
    kind             text not null
                     check (kind in ('submitted', 'reply', 'note', 'assigned', 'unassigned',
                                     'status', 'closed', 'reopened')),
    actor_profile_id uuid references public.profiles (id),
    actor_role       text check (actor_role is null or actor_role in
                     ('SUPER_ADMIN', 'COLLEGE_ADMIN', 'TEACHER', 'STUDENT', 'PARENT')),
    body             text check (body is null or length(body) between 1 and 5000),
    from_status      text check (from_status is null or from_status in
                     ('open', 'in_progress', 'resolved', 'closed')),
    to_status        text check (to_status is null or to_status in
                     ('open', 'in_progress', 'resolved', 'closed')),
    assigned_to      uuid references public.profiles (id),
    created_at       timestamptz not null default now(),
    constraint feedback_query_events_query_fkey foreign key (query_id, institution_id)
        references public.feedback_queries (id, institution_id) on delete cascade,
    -- A reply or a note always has text.
    constraint feedback_query_events_text_check
        check (kind not in ('reply', 'note') or body is not null),
    constraint feedback_query_events_assignee_check
        check (kind <> 'assigned' or assigned_to is not null)
);

create index feedback_query_events_query_idx
    on public.feedback_query_events (query_id, institution_id, created_at);
create index feedback_query_events_actor_idx
    on public.feedback_query_events (actor_profile_id) where actor_profile_id is not null;
create index feedback_query_events_assigned_idx
    on public.feedback_query_events (assigned_to) where assigned_to is not null;
create index feedback_query_events_institution_idx
    on public.feedback_query_events (institution_id, created_at desc);

-- Append-only: the history cannot be rewritten (same guard as audit_logs). Deleting a
-- query (cascade) is the only way rows go, and queries are soft-deleted in practice.
create trigger trg_feedback_query_events_append_only
    before update on public.feedback_query_events
    for each row execute function private.reject_modification();
create trigger trg_feedback_query_events_no_truncate
    before truncate on public.feedback_query_events
    for each statement execute function private.reject_modification();

-- History for queries created before this migration: the submission and the reply.
insert into public.feedback_query_events
    (institution_id, query_id, kind, actor_profile_id, actor_role, body, created_at)
select q.institution_id, q.id, 'submitted', q.submitted_by, p.role, null, q.created_at
from public.feedback_queries q
left join public.profiles p on p.id = q.submitted_by;

insert into public.feedback_query_events
    (institution_id, query_id, kind, actor_profile_id, actor_role, body, created_at)
select q.institution_id, q.id, 'reply', q.responded_by, p.role, q.response,
       coalesce(q.responded_at, q.updated_at)
from public.feedback_queries q
left join public.profiles p on p.id = q.responded_by
where q.response is not null;

alter table public.feedback_query_events enable row level security;
grant select on public.feedback_query_events to authenticated;
-- Staff of the college see everything; the sender sees their own query's history
-- without internal notes or assignments.
create policy feedback_query_events_select on public.feedback_query_events
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (kind not in ('note', 'assigned', 'unassigned')
               and exists (select 1 from public.feedback_queries q
                           where q.id = query_id
                             and q.submitted_by = (select private.current_profile_id()))));
