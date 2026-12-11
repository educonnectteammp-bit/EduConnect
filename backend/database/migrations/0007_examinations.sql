-- 0007_examinations
-- examinations (an exam event for a semester) -> examination_subjects (paper per
-- subject with max/passing marks and publication time) -> marks (one per student
-- per paper). academic_reports holds generated report cards / summaries.
-- Students and parents see marks only after the paper is published (RLS + API).

create table public.examinations (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    semester_id     uuid not null,
    name            text not null check (length(trim(name)) between 2 and 200),
    exam_type       text not null
                    check (exam_type in ('unit_test', 'midterm', 'practical', 'oral',
                                         'term_end', 'assignment', 'other')),
    starts_on       date,
    ends_on         date,
    status          text not null default 'draft'
                    check (status in ('draft', 'scheduled', 'ongoing', 'completed',
                                      'published', 'cancelled')),
    created_by      uuid references public.profiles (id),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    unique (id, institution_id),
    check (ends_on is null or starts_on is null or ends_on >= starts_on),
    foreign key (semester_id, institution_id) references public.semesters (id, institution_id)
);
create unique index examinations_name_key
    on public.examinations (semester_id, lower(name)) where deleted_at is null;

create table public.examination_subjects (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    examination_id  uuid not null,
    subject_id      uuid not null,
    exam_date       date,
    max_marks       numeric(6, 2) not null check (max_marks > 0),
    passing_marks   numeric(6, 2) not null check (passing_marks >= 0),
    published_at    timestamptz,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (id, institution_id),
    unique (examination_id, subject_id),
    check (passing_marks <= max_marks),
    foreign key (examination_id, institution_id)
        references public.examinations (id, institution_id) on delete cascade,
    foreign key (subject_id, institution_id) references public.subjects (id, institution_id)
);
create index examination_subjects_subject_idx on public.examination_subjects (subject_id);

create or replace function private.check_examination_subject()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if not exists (
        select 1
        from public.examinations e
        join public.semesters s on s.id = e.semester_id
        join public.subjects sub on sub.id = new.subject_id
        where e.id = new.examination_id
          and sub.course_id = s.course_id
          and sub.semester_number = s.number
    ) then
        raise exception 'subject % is not part of the semester of examination %',
            new.subject_id, new.examination_id
            using errcode = 'check_violation';
    end if;
    -- max_marks cannot drop below marks already entered.
    if tg_op = 'UPDATE' and new.max_marks < old.max_marks and exists (
        select 1 from public.marks m
        where m.examination_subject_id = new.id and m.marks_obtained > new.max_marks
    ) then
        raise exception 'max_marks % is below marks already entered', new.max_marks
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;
create trigger trg_examination_subjects_check
    before insert or update on public.examination_subjects
    for each row execute function private.check_examination_subject();

create table public.marks (
    id                      uuid primary key default gen_random_uuid(),
    institution_id          uuid not null,
    examination_subject_id  uuid not null,
    student_id              uuid not null,
    marks_obtained          numeric(6, 2),
    is_absent               boolean not null default false,
    remarks                 text check (remarks is null or length(remarks) <= 500),
    entered_by              uuid references public.profiles (id),
    entered_at              timestamptz not null default now(),
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now(),
    -- One mark per student per paper.
    unique (examination_subject_id, student_id),
    check (
        (is_absent and marks_obtained is null)
        or (not is_absent and marks_obtained is not null and marks_obtained >= 0)
    ),
    foreign key (examination_subject_id, institution_id)
        references public.examination_subjects (id, institution_id) on delete cascade,
    foreign key (student_id, institution_id) references public.students (id, institution_id)
);
create index marks_student_idx on public.marks (student_id);

create or replace function private.check_marks()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    paper_max numeric(6, 2);
    paper_semester uuid;
begin
    select es.max_marks, e.semester_id into paper_max, paper_semester
    from public.examination_subjects es
    join public.examinations e on e.id = es.examination_id
    where es.id = new.examination_subject_id;

    if new.marks_obtained is not null and new.marks_obtained > paper_max then
        raise exception 'marks % exceed the maximum of %', new.marks_obtained, paper_max
            using errcode = 'check_violation';
    end if;
    if not exists (
        select 1 from public.student_enrollments se
        where se.student_id = new.student_id
          and se.semester_id = paper_semester
          and se.status <> 'withdrawn'
    ) then
        raise exception 'student % is not enrolled in the semester of this examination',
            new.student_id
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;
create trigger trg_marks_check
    before insert or update of marks_obtained, student_id, examination_subject_id on public.marks
    for each row execute function private.check_marks();

create table public.academic_reports (
    id                     uuid primary key default gen_random_uuid(),
    institution_id         uuid not null,
    student_id             uuid not null,
    semester_id            uuid not null,
    examination_id         uuid,
    report_type            text not null
                           check (report_type in ('exam', 'semester', 'attendance', 'progress')),
    summary                jsonb not null default '{}'::jsonb,
    attendance_percentage  numeric(5, 2)
                           check (attendance_percentage is null
                                  or attendance_percentage between 0 and 100),
    percentage             numeric(5, 2) check (percentage is null or percentage between 0 and 100),
    grade                  text,
    result                 text check (result is null or result in ('pass', 'fail', 'atkt', 'withheld')),
    remarks                text,
    file_path              text,
    generated_by           uuid references public.profiles (id),
    generated_at           timestamptz not null default now(),
    published_at           timestamptz,
    created_at             timestamptz not null default now(),
    updated_at             timestamptz not null default now(),
    check ((report_type = 'exam') = (examination_id is not null)),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (semester_id, institution_id) references public.semesters (id, institution_id),
    foreign key (examination_id, institution_id) references public.examinations (id, institution_id)
);
create unique index academic_reports_key
    on public.academic_reports (
        student_id, semester_id, report_type,
        coalesce(examination_id, '00000000-0000-0000-0000-000000000000'::uuid)
    );
create index academic_reports_semester_idx on public.academic_reports (semester_id);
create index academic_reports_examination_idx
    on public.academic_reports (examination_id) where examination_id is not null;

select private.attach_updated_at('public.examinations');
select private.attach_updated_at('public.examination_subjects');
select private.attach_updated_at('public.marks');
select private.attach_updated_at('public.academic_reports');
