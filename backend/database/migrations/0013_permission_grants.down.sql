-- 0013_permission_grants (rollback)
alter table public.admin_users add column extra_permissions text[] not null default '{}';
drop table if exists public.profile_permissions;
