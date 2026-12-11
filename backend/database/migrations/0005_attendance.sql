-- 0005_attendance
-- One attendance_session per (division, subject, date, period); one record per
-- student per session. Duplicate sessions and duplicate marks are impossible.

create table public.attendance_sessions (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    division_id     uuid not null,
    subject_id      uuid not null,
    teacher_id      uuid,
    session_date    date not null,
    period_no       smallint not null check (period_no between 1 and 12),
    starts_at       time,
    ends_at         time,
    topic           text,
    status          text not null default 'open' check (status in ('open', 'submitted', 'locked')),
    submitted_at    timestamptz,
    created_by      uuid references public.profiles (id),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (id, institution_id),
    unique (division_id, subject_id, session_date, period_no),
    check (ends_at is null or starts_at is null or ends_at > starts_at),
    check ((status = 'open') = (submitted_at is null)),
    foreign key (division_id, institution_id) references public.divisions (id, institution_id),
    foreign key (subject_id, institution_id) references public.subjects (id, institution_id),
    foreign key (teacher_id, institution_id) references public.teachers (id, institution_id)
);
create index attendance_sessions_division_date_idx
    on public.attendance_sessions (division_id, session_date desc);
create index attendance_sessions_teacher_date_idx
    on public.attendance_sessions (teacher_id, session_date desc);
create index attendance_sessions_subject_idx on public.attendance_sessions (subject_id);

create or replace function private.check_attendance_session()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    perform private.assert_subject_in_division(new.subject_id, new.division_id);
    return new;
end;
$$;
create trigger trg_attendance_sessions_subject
    before insert or update of subject_id, division_id on public.attendance_sessions
    for each row execute function private.check_attendance_session();

create table public.attendance_records (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    session_id      uuid not null,
    student_id      uuid not null,
    status          text not null
                    check (status in ('present', 'absent', 'late', 'excused', 'on_duty', 'medical')),
    remarks         text check (remarks is null or length(remarks) <= 500),
    marked_by       uuid references public.profiles (id),
    marked_at       timestamptz not null default now(),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    -- Prevents duplicate attendance for a student in the same session.
    unique (session_id, student_id),
    foreign key (session_id, institution_id) references public.attendance_sessions (id, institution_id)
        on delete cascade,
    foreign key (student_id, institution_id) references public.students (id, institution_id)
);
create index attendance_records_student_idx on public.attendance_records (student_id, marked_at desc);
create index attendance_records_absent_idx
    on public.attendance_records (session_id) where status = 'absent';

-- A student can only be marked in a session of a division they are enrolled in.
create or replace function private.check_attendance_record()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if not exists (
        select 1
        from public.attendance_sessions s
        join public.student_enrollments e
          on e.division_id = s.division_id and e.student_id = new.student_id
        where s.id = new.session_id and e.status <> 'withdrawn'
    ) then
        raise exception 'student % is not enrolled in the division of attendance session %',
            new.student_id, new.session_id
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;
create trigger trg_attendance_records_enrollment
    before insert or update of student_id, session_id on public.attendance_records
    for each row execute function private.check_attendance_record();

select private.attach_updated_at('public.attendance_sessions');
select private.attach_updated_at('public.attendance_records');
