-- 0012_row_level_security
-- Defence in depth for direct database access (Supabase Data API / Realtime with a
-- user's JWT). The Flask API is the primary enforcement point: it connects as the
-- table owner (RLS bypassed by design) and applies the same scope rules in code.
--
-- Rules:
--   * RLS is enabled on every table in public.
--   * anon gets nothing. authenticated gets SELECT only, filtered by the policies
--     below. No client INSERT/UPDATE/DELETE anywhere: writes go through the API.
--   * Only active, non-deleted profiles match any policy.
--   * Scope: SUPER_ADMIN everything; COLLEGE_ADMIN own institution; TEACHER assigned
--     divisions/subjects; STUDENT own records; PARENT linked children only.
--
-- Helpers are SECURITY DEFINER in the private schema (not exposed through the API)
-- so policies can look up roles and links without recursive RLS evaluation.

-- ---------------------------------------------------------------- identity helpers
-- The JWT's session_id (Supabase puts it in every access token).
create or replace function private.jwt_session_id()
returns uuid
language sql stable
set search_path = ''
as $$
    select nullif(
        nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id', ''
    )::uuid
$$;

-- The caller's profile id, only when the profile is active and the token belongs to a
-- session that was opened through the API login and has not been revoked (logout,
-- deactivation, password change). Tokens minted any other way match no policy.
create or replace function private.current_profile_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$
    select p.id
    from public.profiles p
    join public.user_sessions s on s.profile_id = p.id
    where p.id = auth.uid()
      and s.id = private.jwt_session_id()
      and s.revoked_at is null
      and p.status = 'active'
      and p.deleted_at is null
$$;

create or replace function private.my_role()
returns text
language sql stable security definer
set search_path = ''
as $$ select p.role from public.profiles p where p.id = private.current_profile_id() $$;

create or replace function private.my_institution_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$ select p.institution_id from public.profiles p where p.id = private.current_profile_id() $$;

create or replace function private.is_super_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$ select coalesce(private.my_role() = 'SUPER_ADMIN', false) $$;

-- Super admin, or college admin of that institution.
create or replace function private.is_institution_admin(p_institution uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select private.is_super_admin()
        or coalesce(private.my_role() = 'COLLEGE_ADMIN'
                    and private.my_institution_id() = p_institution, false)
$$;

-- Any active user of that institution (or super admin).
create or replace function private.is_institution_member(p_institution uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select private.is_super_admin()
        or coalesce(private.my_institution_id() = p_institution, false)
$$;

-- ------------------------------------------------------------------ scope helpers
create or replace function private.teacher_can_access_division(p_division uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.teacher_assignments ta
        join public.teachers t on t.id = ta.teacher_id
        where t.profile_id = private.current_profile_id()
          and t.status = 'active' and t.deleted_at is null
          and ta.is_active
          and ta.division_id = p_division
    )
$$;

-- Teaches that subject in that division, or is its class teacher.
create or replace function private.teacher_can_access_division_subject(p_division uuid, p_subject uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.teacher_assignments ta
        join public.teachers t on t.id = ta.teacher_id
        where t.profile_id = private.current_profile_id()
          and t.status = 'active' and t.deleted_at is null
          and ta.is_active
          and ta.division_id = p_division
          and (ta.assignment_type = 'class_teacher' or ta.subject_id = p_subject)
    )
$$;

create or replace function private.teacher_can_access_student(p_student uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.student_enrollments e
        where e.student_id = p_student
          and e.status <> 'withdrawn'
          and private.teacher_can_access_division(e.division_id)
    )
$$;

create or replace function private.teacher_can_access_student_subject(p_student uuid, p_subject uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.student_enrollments e
        where e.student_id = p_student
          and e.status <> 'withdrawn'
          and private.teacher_can_access_division_subject(e.division_id, p_subject)
    )
$$;

create or replace function private.is_own_student(p_student uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.students s
        where s.id = p_student
          and s.profile_id = private.current_profile_id()
          and s.deleted_at is null
    )
$$;

create or replace function private.parent_can_access_student(p_student uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.student_parents sp
        join public.parents p on p.id = sp.parent_id
        join public.students s on s.id = sp.student_id
        where sp.student_id = p_student
          and p.profile_id = private.current_profile_id()
          and p.deleted_at is null
          and s.deleted_at is null
    )
$$;

-- The student themself or one of their linked guardians.
create or replace function private.is_self_or_guardian(p_student uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select private.is_own_student(p_student) or private.parent_can_access_student(p_student)
$$;

create or replace function private.student_institution(p_student uuid)
returns uuid
language sql stable security definer
set search_path = ''
as $$ select s.institution_id from public.students s where s.id = p_student $$;

create or replace function private.can_view_student(p_student uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select private.is_institution_admin(private.student_institution(p_student))
        or private.teacher_can_access_student(p_student)
        or private.is_self_or_guardian(p_student)
$$;

-- Student enrolled in the division, or guardian of one.
create or replace function private.is_learner_in_division(p_division uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.student_enrollments e
        where e.division_id = p_division
          and e.status <> 'withdrawn'
          and private.is_self_or_guardian(e.student_id)
    )
$$;

create or replace function private.is_own_parent_record(p_parent uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.parents p
        where p.id = p_parent and p.profile_id = private.current_profile_id()
    )
$$;

-- --------------------------------------------------------------- privileges
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;

revoke all on all functions in schema private from public;
grant execute on function
    private.jwt_session_id(),
    private.current_profile_id(),
    private.my_role(),
    private.my_institution_id(),
    private.is_super_admin(),
    private.is_institution_admin(uuid),
    private.is_institution_member(uuid),
    private.teacher_can_access_division(uuid),
    private.teacher_can_access_division_subject(uuid, uuid),
    private.teacher_can_access_student(uuid),
    private.teacher_can_access_student_subject(uuid, uuid),
    private.is_own_student(uuid),
    private.parent_can_access_student(uuid),
    private.is_self_or_guardian(uuid),
    private.student_institution(uuid),
    private.can_view_student(uuid),
    private.is_learner_in_division(uuid),
    private.is_own_parent_record(uuid)
to authenticated;

-- Enable RLS on every table in public (including schema_migrations: no policy, so
-- clients can never read it).
do $$
declare
    t record;
begin
    for t in select tablename from pg_tables where schemaname = 'public' loop
        execute format('alter table public.%I enable row level security', t.tablename);
    end loop;
end
$$;

-- ------------------------------------------------------------------- policies
-- Institution & academic structure: visible to members of the institution.
create policy institutions_select on public.institutions for select to authenticated
    using (private.is_institution_admin(id)
           or (deleted_at is null and private.is_institution_member(id)));

create policy departments_select on public.departments for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and private.is_institution_member(institution_id)));

create policy courses_select on public.courses for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and private.is_institution_member(institution_id)));

create policy academic_years_select on public.academic_years for select to authenticated
    using (private.is_institution_member(institution_id));

create policy semesters_select on public.semesters for select to authenticated
    using (private.is_institution_member(institution_id));

create policy divisions_select on public.divisions for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and private.is_institution_member(institution_id)));

create policy subjects_select on public.subjects for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and private.is_institution_member(institution_id)));

-- People.
create policy profiles_select on public.profiles for select to authenticated
    using (id = (select private.current_profile_id())
           or private.is_institution_admin(institution_id));

create policy user_sessions_select on public.user_sessions for select to authenticated
    using (profile_id = (select private.current_profile_id()));

create policy admin_users_select on public.admin_users for select to authenticated
    using (profile_id = (select private.current_profile_id())
           or private.is_institution_admin(institution_id));

create policy teachers_select on public.teachers for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and private.is_institution_member(institution_id)));

create policy students_select on public.students for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and (private.teacher_can_access_student(id)
                                       or private.is_self_or_guardian(id))));

create policy parents_select on public.parents for select to authenticated
    using (profile_id = (select private.current_profile_id())
           or private.is_institution_admin(institution_id));

create policy student_parents_select on public.student_parents for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.is_self_or_guardian(student_id));

create policy teacher_assignments_select on public.teacher_assignments for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.teachers t
                      where t.id = teacher_id
                        and t.profile_id = (select private.current_profile_id()))
           or (is_active and private.is_learner_in_division(division_id)));

create policy student_enrollments_select on public.student_enrollments for select to authenticated
    using (private.can_view_student(student_id));

-- Attendance: teachers see only the subjects they teach (or their class as class teacher).
create policy attendance_sessions_select on public.attendance_sessions for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.teacher_can_access_division_subject(division_id, subject_id)
           or private.is_learner_in_division(division_id));

create policy attendance_records_select on public.attendance_records for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.is_self_or_guardian(student_id)
           or exists (select 1 from public.attendance_sessions s
                      where s.id = session_id
                        and private.teacher_can_access_division_subject(s.division_id, s.subject_id)));

-- Fees: never visible to teachers.
create policy fee_structures_select on public.fee_structures for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and private.is_institution_member(institution_id)));

create policy student_fees_select on public.student_fees for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and private.is_self_or_guardian(student_id)));

create policy fee_payments_select on public.fee_payments for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.student_fees f
                      where f.id = student_fee_id and private.is_self_or_guardian(f.student_id)));

-- Examinations: marks visible to students/parents only once the paper is published.
create policy examinations_select on public.examinations for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and private.is_institution_member(institution_id)));

create policy examination_subjects_select on public.examination_subjects for select to authenticated
    using (private.is_institution_member(institution_id));

create policy marks_select on public.marks for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.examination_subjects es
                      where es.id = examination_subject_id
                        and (private.teacher_can_access_student_subject(student_id, es.subject_id)
                             or (es.published_at is not null
                                 and private.is_self_or_guardian(student_id)))));

create policy academic_reports_select on public.academic_reports for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.teacher_can_access_student(student_id)
           or (published_at is not null and private.is_self_or_guardian(student_id)));

-- Forms & documents: admins, and the student/guardians they were assigned to.
create policy forms_select on public.forms for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and status in ('published', 'closed')
               and exists (select 1 from public.student_form_assignments a
                           where a.form_id = forms.id and private.is_self_or_guardian(a.student_id))));

create policy student_form_assignments_select on public.student_form_assignments
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.is_self_or_guardian(student_id));

create policy document_submissions_select on public.document_submissions for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.student_form_assignments a
                      where a.id = assignment_id and private.is_self_or_guardian(a.student_id)));

-- Announcements: published, unexpired notices of the user's institution. Fine-grained
-- audience targeting is applied by the API when building feeds.
create policy announcements_select on public.announcements for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (status = 'published' and deleted_at is null
               and (expires_at is null or expires_at > now())
               and private.is_institution_member(institution_id)));

create policy announcement_targets_select on public.announcement_targets for select to authenticated
    using (exists (select 1 from public.announcements a where a.id = announcement_id));

-- Notifications.
create policy notification_templates_select on public.notification_templates
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (institution_id is null and private.my_role() = 'COLLEGE_ADMIN'));

create policy notification_rules_select on public.notification_rules for select to authenticated
    using (private.is_institution_admin(institution_id));

create policy notification_recipients_select on public.notification_recipients
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or profile_id = (select private.current_profile_id())
           or (parent_id is not null and private.is_own_parent_record(parent_id)));

create policy notifications_select on public.notifications for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.notification_recipients r
                      where r.notification_id = notifications.id));

create policy notification_attempts_select on public.notification_attempts
    for select to authenticated
    using (private.is_institution_admin(institution_id));

create policy notification_preferences_select on public.notification_preferences
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or profile_id = (select private.current_profile_id())
           or (parent_id is not null and private.is_own_parent_record(parent_id)));

create policy devices_select on public.devices for select to authenticated
    using (profile_id = (select private.current_profile_id()));

-- Feedback and audit.
create policy feedback_queries_select on public.feedback_queries for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null
               and (submitted_by = (select private.current_profile_id())
                    or assigned_to = (select private.current_profile_id()))));

create policy audit_logs_select on public.audit_logs for select to authenticated
    using (private.is_institution_admin(institution_id));
