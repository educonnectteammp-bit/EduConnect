-- EduConnect AI (S-81..S-95, M10, A-208).
--
-- * Conversations and messages belong to one student. The API checks the owner; RLS
--   lets a signed-in person read only their own rows. Deleting a conversation removes
--   it and its messages (no soft delete: the student asked for the text to go).
-- * Knowledge sources are documents an admin adds (handbook, fee policy, FAQ...). The
--   extracted text is kept so it can be re-indexed; the file itself is not stored.
--   Chunks carry a generated full-text column (A-185: full-text now, embeddings later).
--   It uses the 'simple' configuration (no stemming or stop-word files): the API adds
--   prefix matching for word endings, and it works on any Postgres install.
-- * Usage per student per day backs the college's daily limit; the answer cache holds
--   answers to questions answered from public knowledge only, never personal ones.
-- * Colleges turn the assistant on themselves (A-189) and set the daily limit.

alter table public.institutions
    add column ai_enabled boolean not null default false,
    add column ai_daily_limit integer not null default 30
        constraint institutions_ai_daily_limit_check check (ai_daily_limit between 1 and 500);

create table public.ai_conversations (
    id             uuid primary key default gen_random_uuid(),
    institution_id uuid not null references public.institutions(id) on delete cascade,
    profile_id     uuid not null references public.profiles(id) on delete cascade,
    title          text not null default 'New conversation'
        constraint ai_conversations_title_check check (char_length(title) between 1 and 120),
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now()
);
create index ai_conversations_owner_idx on public.ai_conversations (profile_id, updated_at desc);
create index ai_conversations_institution_idx on public.ai_conversations (institution_id);
select private.attach_updated_at('public.ai_conversations');

create table public.ai_messages (
    id              uuid primary key default gen_random_uuid(),
    conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
    role            text not null constraint ai_messages_role_check
        check (role in ('user', 'assistant')),
    content         text not null
        constraint ai_messages_content_check check (char_length(content) between 1 and 4000),
    sources         jsonb not null default '[]'::jsonb
        constraint ai_messages_sources_check check (jsonb_typeof(sources) = 'array'),
    -- How the answer was made: model, cache, refusal, not_found. Null for questions.
    answer_kind     text constraint ai_messages_answer_kind_check
        check (answer_kind in ('model', 'cache', 'refusal', 'not_found')),
    feedback        text constraint ai_messages_feedback_check
        check (feedback in ('helpful', 'unhelpful')),
    tokens_in       integer not null default 0 check (tokens_in >= 0),
    tokens_out      integer not null default 0 check (tokens_out >= 0),
    created_at      timestamptz not null default now()
);
create index ai_messages_conversation_idx on public.ai_messages (conversation_id, created_at);

create table public.ai_knowledge_documents (
    id             uuid primary key default gen_random_uuid(),
    institution_id uuid not null references public.institutions(id) on delete cascade,
    title          text not null
        constraint ai_knowledge_documents_title_check check (char_length(title) between 1 and 200),
    source_type    text not null constraint ai_knowledge_documents_source_type_check
        check (source_type in ('college_info', 'calendar', 'exam_rules', 'attendance_policy',
                               'fee_policy', 'handbook', 'faq', 'procedure', 'course_info',
                               'public_document', 'other')),
    original_name  text check (original_name is null or char_length(original_name) <= 255),
    status         text not null default 'draft' constraint ai_knowledge_documents_status_check
        check (status in ('draft', 'published', 'archived')),
    expires_at     timestamptz,
    content        text not null
        constraint ai_knowledge_documents_content_check
        check (char_length(content) between 1 and 200000),
    content_hash   text not null check (content_hash ~ '^[0-9a-f]{64}$'),
    chunk_count    integer not null default 0 check (chunk_count >= 0),
    indexed_at     timestamptz,
    created_by     uuid references public.profiles(id) on delete set null,
    updated_by     uuid references public.profiles(id) on delete set null,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    constraint ai_knowledge_documents_hash_key unique (institution_id, content_hash)
);
create index ai_knowledge_documents_created_by_idx on public.ai_knowledge_documents (created_by);
create index ai_knowledge_documents_updated_by_idx on public.ai_knowledge_documents (updated_by);
select private.attach_updated_at('public.ai_knowledge_documents');

create table public.ai_knowledge_chunks (
    id             uuid primary key default gen_random_uuid(),
    document_id    uuid not null references public.ai_knowledge_documents(id) on delete cascade,
    institution_id uuid not null references public.institutions(id) on delete cascade,
    position       integer not null check (position >= 0),
    heading        text check (heading is null or char_length(heading) <= 200),
    content        text not null check (char_length(content) between 1 and 4000),
    search         tsvector generated always as (
        setweight(to_tsvector('simple', coalesce(heading, '')), 'A')
        || setweight(to_tsvector('simple', content), 'B')
    ) stored,
    constraint ai_knowledge_chunks_position_key unique (document_id, position)
);
create index ai_knowledge_chunks_institution_idx on public.ai_knowledge_chunks (institution_id);
create index ai_knowledge_chunks_search_idx on public.ai_knowledge_chunks using gin (search);

create table public.ai_usage (
    profile_id     uuid not null references public.profiles(id) on delete cascade,
    day            date not null,
    institution_id uuid not null references public.institutions(id) on delete cascade,
    requests       integer not null default 0 check (requests >= 0),
    tokens_in      integer not null default 0 check (tokens_in >= 0),
    tokens_out     integer not null default 0 check (tokens_out >= 0),
    primary key (profile_id, day)
);
create index ai_usage_institution_idx on public.ai_usage (institution_id, day);

create table public.ai_answer_cache (
    institution_id uuid not null references public.institutions(id) on delete cascade,
    question_hash  text not null check (question_hash ~ '^[0-9a-f]{64}$'),
    answer         text not null check (char_length(answer) between 1 and 4000),
    sources        jsonb not null default '[]'::jsonb,
    created_at     timestamptz not null default now(),
    expires_at     timestamptz not null,
    primary key (institution_id, question_hash)
);

-- Row-level security: the API uses the service connection and checks every request;
-- these policies keep direct reads (Supabase clients) to the owner or the college admin.
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_knowledge_documents enable row level security;
alter table public.ai_knowledge_chunks enable row level security;
alter table public.ai_usage enable row level security;
alter table public.ai_answer_cache enable row level security;

grant select on public.ai_conversations, public.ai_messages, public.ai_usage to authenticated;
grant select on public.ai_knowledge_documents to authenticated;

create policy ai_conversations_select on public.ai_conversations
    for select to authenticated
    using (profile_id = (select private.current_profile_id()));
create policy ai_messages_select on public.ai_messages
    for select to authenticated
    using (exists (
        select 1 from public.ai_conversations c
        where c.id = conversation_id
          and c.profile_id = (select private.current_profile_id())));
create policy ai_usage_select on public.ai_usage
    for select to authenticated
    using (profile_id = (select private.current_profile_id())
           or (select private.is_institution_admin(institution_id)));
create policy ai_knowledge_documents_select on public.ai_knowledge_documents
    for select to authenticated
    using ((select private.is_institution_admin(institution_id)));
