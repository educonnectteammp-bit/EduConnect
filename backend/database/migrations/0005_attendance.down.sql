-- 0005_attendance (rollback)
drop table if exists public.attendance_records;
drop function if exists private.check_attendance_record();
drop table if exists public.attendance_sessions;
drop function if exists private.check_attendance_session();
