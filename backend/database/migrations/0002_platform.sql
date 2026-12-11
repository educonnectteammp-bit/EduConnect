-- 0002_platform
-- Supabase compatibility + shared helpers used by every later migration.
--
-- On Supabase the roles anon/authenticated/service_role and auth.uid() already
-- exist and are left untouched. On a plain PostgreSQL (local development, CI,
-- tests) minimal equivalents are created so the same migrations and RLS
-- policies run everywhere. auth.uid() reads the JWT subject the same way
-- Supabase does: from the request.jwt.claim.sub / request.jwt.claims settings.

do $$
begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin noinherit;
    end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin noinherit;
    end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin noinherit bypassrls;
    end if;
end
$$;

do $$
begin
    if to_regprocedure('auth.uid()') is null then
        create schema if not exists auth;
        execute $fn$
            create function auth.uid() returns uuid
            language sql stable
            as $body$
                select coalesce(
                    nullif(current_setting('request.jwt.claim.sub', true), ''),
                    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
                )::uuid
            $body$
        $fn$;
        grant usage on schema auth to anon, authenticated, service_role;
        grant execute on function auth.uid() to anon, authenticated, service_role;
    end if;
end
$$;

-- Helper functions live in the private schema (not exposed by Supabase's Data API).
grant usage on schema private to authenticated, service_role;

-- Supabase grants anon/authenticated full access to every new table in public
-- by default. EduConnect tables are reached through the Flask API; direct client
-- access is read-only and governed by RLS (migration 0012). Stop the default
-- grants now so no table is ever exposed between its creation and its policies.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- Attach the updated_at trigger to a table.
create or replace function private.attach_updated_at(target regclass)
returns void
language plpgsql
set search_path = ''
as $$
begin
    execute format(
        'create trigger trg_set_updated_at before update on %s '
        'for each row execute function public.set_updated_at()',
        target
    );
end;
$$;

-- Generic guard: reject UPDATE/DELETE on append-only tables (audit log, history).
create or replace function private.reject_modification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    raise exception '% is append-only; % is not allowed', tg_table_name, lower(tg_op)
        using errcode = 'insufficient_privilege';
end;
$$;

-- Check a phone number is in E.164 form (+ and 8 to 15 digits).
create or replace function private.is_e164(value text)
returns boolean
language sql immutable
set search_path = ''
as $$ select value ~ '^\+[1-9][0-9]{7,14}$' $$;

-- Plausible email address (full validation happens in the API).
create or replace function private.is_email(value text)
returns boolean
language sql immutable
set search_path = ''
as $$ select value ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' $$;
