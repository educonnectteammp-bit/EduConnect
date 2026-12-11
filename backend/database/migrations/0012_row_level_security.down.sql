-- 0012_row_level_security (rollback)
-- Removes the policies and helpers and disables RLS. Client roles keep NO table
-- privileges afterwards: re-granting access without RLS would expose every row.
do $$
declare
    p record;
    t record;
begin
    for p in select policyname, tablename from pg_policies where schemaname = 'public' loop
        execute format('drop policy %I on public.%I', p.policyname, p.tablename);
    end loop;
    for t in select tablename from pg_tables
             where schemaname = 'public' and tablename <> 'schema_migrations' loop
        execute format('alter table public.%I disable row level security', t.tablename);
    end loop;
end
$$;

revoke all on all tables in schema public from anon, authenticated;

drop function if exists private.is_own_parent_record(uuid);
drop function if exists private.is_learner_in_division(uuid);
drop function if exists private.can_view_student(uuid);
drop function if exists private.student_institution(uuid);
drop function if exists private.is_self_or_guardian(uuid);
drop function if exists private.parent_can_access_student(uuid);
drop function if exists private.is_own_student(uuid);
drop function if exists private.teacher_can_access_student_subject(uuid, uuid);
drop function if exists private.teacher_can_access_student(uuid);
drop function if exists private.teacher_can_access_division_subject(uuid, uuid);
drop function if exists private.teacher_can_access_division(uuid);
drop function if exists private.is_institution_member(uuid);
drop function if exists private.is_institution_admin(uuid);
drop function if exists private.is_super_admin();
drop function if exists private.my_institution_id();
drop function if exists private.my_role();
drop function if exists private.current_profile_id();
drop function if exists private.jwt_session_id();
