-- 0014_attendance_management
-- Attendance management (Phase 4, ADR-019/020):
--
--   * record statuses become present / absent / approved_leave (the three marks the
--     college uses). Earlier sample values are mapped: late, on_duty -> present;
--     excused, medical -> approved_leave.
--   * a session can be cancelled (the lecture did not happen); cancelled sessions
--     never count towards attendance. Who saved and who last edited a session is kept.
--   * attendance_record_changes: append-only history of every mark and correction
--     (who, when, old -> new status, reason).
--   * attendance_alert_states: the latest computed position of a student against the
--     shortage threshold, overall and per subject. Written only by the calculation
--     service from attendance records; there is no way to enter a percentage.
--   * attendance_alert_events: every threshold crossing / reminder / recovery with the
--     condition that triggered it and the notifications it produced. A unique
--     dedupe_key stops duplicate alerts for the same rule and event.

-- Record statuses -------------------------------------------------------------------
alter table public.attendance_records drop constraint attendance_records_status_check;
update public.attendance_records set status = 'present' where status in ('late', 'on_duty');
update public.attendance_records set status = 'approved_leave' where status in ('excused', 'medical');
alter table public.attendance_records
    add constraint attendance_records_status_check
    check (status in ('present', 'absent', 'approved_leave'));

-- Sessions ----------------------------------------------------------------------------
alter table public.attendance_sessions drop constraint attendance_sessions_status_check;
alter table public.attendance_sessions
    add constraint attendance_sessions_status_check
    check (status in ('open', 'submitted', 'locked', 'cancelled')),
    add column cancel_reason   text check (cancel_reason is null or length(cancel_reason) <= 500),
    add column last_edited_by  uuid references public.profiles (id),
    add column last_edited_at  timestamptz,
    add column edit_count      integer not null default 0 check (edit_count >= 0),
    add constraint attendance_sessions_cancelled_check
    check ((status = 'cancelled') = (cancel_reason is not null));
create index attendance_sessions_last_edited_by_idx on public.attendance_sessions (last_edited_by);

-- Change history (append-only) ---------------------------------------------------------
create table public.attendance_record_changes (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    session_id      uuid not null,
    student_id      uuid not null,
    -- marked: first mark of the student in this session; corrected: a later change.
    change_type     text not null check (change_type in ('marked', 'corrected')),
    old_status      text check (old_status in ('present', 'absent', 'approved_leave')),
    new_status      text check (new_status in ('present', 'absent', 'approved_leave')),
    old_remarks     text,
    new_remarks     text,
    reason          text check (reason is null or length(reason) <= 500),
    changed_by      uuid references public.profiles (id),
    changed_at      timestamptz not null default now(),
    created_at      timestamptz not null default now(),
    foreign key (session_id, institution_id)
        references public.attendance_sessions (id, institution_id),
    foreign key (student_id, institution_id) references public.students (id, institution_id)
);
create index attendance_record_changes_session_idx
    on public.attendance_record_changes (session_id, changed_at);
create index attendance_record_changes_student_idx
    on public.attendance_record_changes (student_id, changed_at desc);
create index attendance_record_changes_changed_by_idx
    on public.attendance_record_changes (changed_by);
create index attendance_record_changes_institution_idx
    on public.attendance_record_changes (institution_id, changed_at desc);

create trigger trg_attendance_record_changes_append_only
    before update or delete on public.attendance_record_changes
    for each row execute function private.reject_modification();
create trigger trg_attendance_record_changes_no_truncate
    before truncate on public.attendance_record_changes
    for each statement execute function private.reject_modification();

-- Sessions with history are never deleted (they are cancelled instead).
alter table public.attendance_records drop constraint attendance_records_session_id_institution_id_fkey;
alter table public.attendance_records
    add constraint attendance_records_session_id_institution_id_fkey
    foreign key (session_id, institution_id)
    references public.attendance_sessions (id, institution_id);

-- Alert state --------------------------------------------------------------------------
create table public.attendance_alert_states (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    student_id      uuid not null,
    semester_id     uuid not null,
    -- null = overall (all subjects of the semester).
    subject_id      uuid,
    attended        integer not null check (attended >= 0),
    absent          integer not null check (absent >= 0),
    approved_leave  integer not null check (approved_leave >= 0),
    counted         integer not null check (counted >= 0),
    percentage      numeric(5, 2) check (percentage is null or percentage between 0 and 100),
    threshold       numeric(5, 2) not null check (threshold between 0 and 100),
    is_short        boolean not null,
    short_since     timestamptz,
    last_alert_at   timestamptz,
    evaluated_at    timestamptz not null default now(),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique nulls not distinct (student_id, semester_id, subject_id),
    check (is_short = (short_since is not null)),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (semester_id, institution_id) references public.semesters (id, institution_id),
    foreign key (subject_id, institution_id) references public.subjects (id, institution_id)
);
create index attendance_alert_states_short_idx
    on public.attendance_alert_states (institution_id, semester_id) where is_short;
create index attendance_alert_states_semester_idx on public.attendance_alert_states (semester_id);
create index attendance_alert_states_subject_idx on public.attendance_alert_states (subject_id);
select private.attach_updated_at('public.attendance_alert_states');

-- Alert events (trigger history) -------------------------------------------------------
create table public.attendance_alert_events (
    id                 uuid primary key default gen_random_uuid(),
    institution_id     uuid not null,
    student_id         uuid not null,
    semester_id        uuid not null,
    subject_id         uuid,
    rule_code          text not null default 'attendance_low'
                       check (rule_code ~ '^[a-z0-9_]{2,60}$'),
    -- crossed_below: first time short; reminder: still short after the cooldown;
    -- recovered: back at or above the threshold (no message unless configured).
    event_type         text not null check (event_type in ('crossed_below', 'reminder', 'recovered')),
    -- The condition that fired: percentage, threshold, counts, policy, minimum sessions.
    condition          jsonb not null check (jsonb_typeof(condition) = 'object'),
    -- What caused the evaluation (the attendance session saved or corrected).
    source_session_id  uuid,
    notification_count integer not null default 0 check (notification_count >= 0),
    dedupe_key         text not null unique,
    created_by         uuid references public.profiles (id),
    created_at         timestamptz not null default now(),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (semester_id, institution_id) references public.semesters (id, institution_id),
    foreign key (subject_id, institution_id) references public.subjects (id, institution_id),
    foreign key (source_session_id, institution_id)
        references public.attendance_sessions (id, institution_id)
);
create index attendance_alert_events_student_idx
    on public.attendance_alert_events (student_id, created_at desc);
create index attendance_alert_events_institution_idx
    on public.attendance_alert_events (institution_id, created_at desc);
create index attendance_alert_events_semester_idx on public.attendance_alert_events (semester_id);
create index attendance_alert_events_subject_idx on public.attendance_alert_events (subject_id);
create index attendance_alert_events_session_idx
    on public.attendance_alert_events (source_session_id);
create index attendance_alert_events_created_by_idx
    on public.attendance_alert_events (created_by);

create trigger trg_attendance_alert_events_append_only
    before update or delete on public.attendance_alert_events
    for each row execute function private.reject_modification();
create trigger trg_attendance_alert_events_no_truncate
    before truncate on public.attendance_alert_events
    for each statement execute function private.reject_modification();

-- Row-level security (read-only for clients, like every other table) -------------------
alter table public.attendance_record_changes enable row level security;
alter table public.attendance_alert_states enable row level security;
alter table public.attendance_alert_events enable row level security;
grant select on public.attendance_record_changes, public.attendance_alert_states,
    public.attendance_alert_events to authenticated;

create policy attendance_record_changes_select on public.attendance_record_changes
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.attendance_sessions s
                      where s.id = session_id
                        and private.teacher_can_access_division_subject(s.division_id, s.subject_id)));

create policy attendance_alert_states_select on public.attendance_alert_states
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.is_self_or_guardian(student_id)
           or (subject_id is null and private.teacher_can_access_student(student_id))
           or (subject_id is not null
               and private.teacher_can_access_student_subject(student_id, subject_id)));

create policy attendance_alert_events_select on public.attendance_alert_events
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.is_self_or_guardian(student_id)
           or private.teacher_can_access_student(student_id));
