-- 0001_baseline
-- Shared database plumbing only; no business tables yet.
--   * private schema for helper functions that must not be exposed through
--     Supabase's Data API (only the public schema is exposed by default)
--   * public.set_updated_at(): trigger function every table with updated_at will use
-- UUID primary keys use the built-in gen_random_uuid() (PostgreSQL 13+), so no
-- extension is required.

create schema if not exists private;
revoke all on schema private from public;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

comment on function public.set_updated_at() is
    'Trigger function: keeps updated_at current. Attach with BEFORE UPDATE ... FOR EACH ROW.';
