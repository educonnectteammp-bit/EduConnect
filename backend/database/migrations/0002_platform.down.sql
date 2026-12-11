-- 0002_platform (rollback)
-- The anon/authenticated/service_role roles and auth.uid() are deliberately kept:
-- on Supabase they belong to the platform, and on plain PostgreSQL they are
-- cluster-wide objects that other databases may use. They are harmless when unused.
-- Default privileges stay revoked on rollback: re-granting table access to the
-- anon/authenticated roles without RLS would be unsafe.
drop function if exists private.is_email(text);
drop function if exists private.is_e164(text);
drop function if exists private.reject_modification();
drop function if exists private.attach_updated_at(regclass);
revoke usage on schema private from authenticated, service_role;
