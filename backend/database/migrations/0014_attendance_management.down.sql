-- 0014_attendance_management (rollback)
drop table if exists public.attendance_alert_events;
drop table if exists public.attendance_alert_states;
drop table if exists public.attendance_record_changes;

alter table public.attendance_records drop constraint attendance_records_session_id_institution_id_fkey;
alter table public.attendance_records
    add constraint attendance_records_session_id_institution_id_fkey
    foreign key (session_id, institution_id)
    references public.attendance_sessions (id, institution_id) on delete cascade;

drop index if exists public.attendance_sessions_last_edited_by_idx;
alter table public.attendance_sessions drop constraint attendance_sessions_cancelled_check;
update public.attendance_sessions set status = 'submitted' where status = 'cancelled';
alter table public.attendance_sessions
    drop column cancel_reason,
    drop column last_edited_by,
    drop column last_edited_at,
    drop column edit_count;
alter table public.attendance_sessions drop constraint attendance_sessions_status_check;
alter table public.attendance_sessions
    add constraint attendance_sessions_status_check
    check (status in ('open', 'submitted', 'locked'));

alter table public.attendance_records drop constraint attendance_records_status_check;
update public.attendance_records set status = 'excused' where status = 'approved_leave';
alter table public.attendance_records
    add constraint attendance_records_status_check
    check (status in ('present', 'absent', 'late', 'excused', 'on_duty', 'medical'));
