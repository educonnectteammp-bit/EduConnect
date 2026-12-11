-- 0004_people (rollback)
drop table if exists public.student_enrollments;
drop function if exists private.check_student_enrollment();
drop table if exists public.teacher_assignments;
drop function if exists private.check_teacher_assignment();
drop function if exists private.assert_subject_in_division(uuid, uuid);
drop table if exists public.student_parents;
drop table if exists public.parents;
drop table if exists public.students;
drop table if exists public.teachers;
drop table if exists public.admin_users;
drop function if exists private.enforce_profile_role();
drop table if exists public.user_sessions;
drop table if exists public.profiles;
drop function if exists private.guard_profile_role_change();
