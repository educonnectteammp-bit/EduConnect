-- 0013_permission_grants
-- Per-person permission grants on top of a role (ambiguity A-06, ADR-013).
--
-- A role's permissions are fixed in code (backend/services/permissions.py). An
-- administrator may additionally grant a person a small set of extra permissions
-- that the code allows for that person's role (e.g. a teacher who publishes
-- announcements). The API checks the allow-list; the table only stores grants.
--
-- Replaces admin_users.extra_permissions, which was reserved in 0004 but never read:
-- grants are needed for teachers too, and a separate table records who granted what.

create table public.profile_permissions (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    profile_id      uuid not null,
    permission      text not null check (permission ~ '^[a-z_]+\.[a-z_]+$'),
    granted_by      uuid references public.profiles (id),
    created_at      timestamptz not null default now(),
    unique (profile_id, permission),
    foreign key (profile_id, institution_id) references public.profiles (id, institution_id)
);
create index profile_permissions_institution_idx on public.profile_permissions (institution_id);
create index profile_permissions_granted_by_idx on public.profile_permissions (granted_by);

alter table public.profile_permissions enable row level security;
grant select on public.profile_permissions to authenticated;
create policy profile_permissions_select on public.profile_permissions for select to authenticated
    using (profile_id = (select private.current_profile_id())
           or private.is_institution_admin(institution_id));

alter table public.admin_users drop column extra_permissions;
