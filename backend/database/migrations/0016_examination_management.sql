-- Phase 6: examination and academic performance management (ADR-026 to ADR-029).
--
--   * examination_types: the college's kinds of examination (unit test, term-end ...),
--     each with default internal / external parts and marks. Defaults are created for
--     every college, now and when a college is added.
--   * grading_schemes + grading_bands: percentage bands per college (class-based by
--     default); an examination uses one scheme.
--   * examinations: typed, with a grading scheme, a lifecycle of draft -> scheduled ->
--     published (or cancelled) and a result version that grows with each revision.
--   * examination_subjects (papers): schedule (date, time, venue) and an internal and/or
--     external part, each with its own maximum and passing marks. The student must pass
--     every part included; max_marks is the sum of the parts.
--   * marks: internal and external marks or absence per part; the total and the
--     "absent from everything" flag are maintained by trigger.
--   * mark_sheets: one per paper and division, draft or submitted by the teacher.
--   * mark_changes: append-only history of every mark entry and correction.
--   * result_publications: append-only publication history (published, revised).
--   * academic_reports: an examination's published per-student result is stored here.
--   * marks.publish is no longer grantable to teachers: existing grants are removed.

-- Examination types ----------------------------------------------------------------------
create table public.examination_types (
    id                      uuid primary key default gen_random_uuid(),
    institution_id          uuid not null references public.institutions (id) on delete cascade,
    code                    text not null check (code ~ '^[a-z0-9_]{2,40}$'),
    name                    text not null check (length(trim(name)) between 2 and 100),
    description             text check (description is null or length(description) <= 500),
    has_internal            boolean not null default false,
    has_external            boolean not null default true,
    internal_max_marks      numeric(6, 2),
    internal_passing_marks  numeric(6, 2),
    external_max_marks      numeric(6, 2),
    external_passing_marks  numeric(6, 2),
    counts_in_progress      boolean not null default true,
    is_active               boolean not null default true,
    sort_order              smallint not null default 0,
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now(),
    unique (id, institution_id),
    unique (institution_id, code),
    check (has_internal or has_external),
    check (not has_internal or (internal_max_marks > 0 and internal_passing_marks >= 0
                                and internal_passing_marks <= internal_max_marks)),
    check (has_internal or (internal_max_marks is null and internal_passing_marks is null)),
    check (not has_external or (external_max_marks > 0 and external_passing_marks >= 0
                                and external_passing_marks <= external_max_marks)),
    check (has_external or (external_max_marks is null and external_passing_marks is null))
);
create unique index examination_types_name_key
    on public.examination_types (institution_id, lower(name));

-- Grading schemes ------------------------------------------------------------------------
create table public.grading_schemes (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id) on delete cascade,
    name            text not null check (length(trim(name)) between 2 and 100),
    description     text check (description is null or length(description) <= 500),
    is_default      boolean not null default false,
    created_by      uuid references public.profiles (id),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    deleted_at      timestamptz,
    unique (id, institution_id)
);
create unique index grading_schemes_name_key
    on public.grading_schemes (institution_id, lower(name)) where deleted_at is null;
create unique index grading_schemes_default_key
    on public.grading_schemes (institution_id) where is_default and deleted_at is null;
create index grading_schemes_created_by_idx on public.grading_schemes (created_by);

create table public.grading_bands (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null,
    scheme_id       uuid not null,
    label           text not null check (length(trim(label)) between 1 and 40),
    min_percentage  numeric(5, 2) not null check (min_percentage between 0 and 100),
    grade_point     numeric(4, 2) check (grade_point is null or grade_point between 0 and 10),
    is_pass         boolean not null,
    created_at      timestamptz not null default now(),
    unique (scheme_id, min_percentage),
    unique (scheme_id, label),
    foreign key (scheme_id, institution_id)
        references public.grading_schemes (id, institution_id) on delete cascade
);
create index grading_bands_institution_idx on public.grading_bands (institution_id);

-- Defaults for a college: types and the class-based scheme --------------------------------
create or replace function private.create_examination_defaults(p_institution uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
    scheme uuid;
begin
    insert into public.examination_types
        (institution_id, code, name, has_internal, has_external, internal_max_marks,
         internal_passing_marks, external_max_marks, external_passing_marks, sort_order)
    values
        (p_institution, 'unit_test', 'Unit test', true, false, 20, 8, null, null, 1),
        (p_institution, 'midterm', 'Mid-term test', true, false, 30, 12, null, null, 2),
        (p_institution, 'term_end', 'Term-end examination', true, true, 30, 12, 70, 28, 3),
        (p_institution, 'practical', 'Practical examination', true, true, 25, 10, 25, 10, 4),
        (p_institution, 'oral', 'Oral examination', false, true, null, null, 25, 10, 5),
        (p_institution, 'assignment', 'Assignment / term work', true, false, 25, 10, null, null, 6),
        (p_institution, 'other', 'Other assessment', false, true, null, null, 100, 40, 7)
    on conflict (institution_id, code) do nothing;

    if not exists (select 1 from public.grading_schemes
                   where institution_id = p_institution and deleted_at is null) then
        insert into public.grading_schemes (institution_id, name, description, is_default)
        values (p_institution, 'Class-based (default)',
                'Distinction 75%+, First Class 60%+, Second Class 50%+, Pass Class 40%+.',
                true)
        returning id into scheme;
        insert into public.grading_bands
            (institution_id, scheme_id, label, min_percentage, grade_point, is_pass)
        values
            (p_institution, scheme, 'Distinction', 75, null, true),
            (p_institution, scheme, 'First Class', 60, null, true),
            (p_institution, scheme, 'Second Class', 50, null, true),
            (p_institution, scheme, 'Pass Class', 40, null, true),
            (p_institution, scheme, 'Fail', 0, null, false);
    end if;
end;
$$;

create or replace function private.institution_examination_defaults()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    perform private.create_examination_defaults(new.id);
    return new;
end;
$$;
create trigger trg_institutions_examination_defaults
    after insert on public.institutions
    for each row execute function private.institution_examination_defaults();

select private.create_examination_defaults(id) from public.institutions;

-- Examinations ---------------------------------------------------------------------------
alter table public.examinations
    add column examination_type_id uuid,
    add column grading_scheme_id   uuid,
    add column description         text check (description is null or length(description) <= 2000),
    add column result_published_at timestamptz,
    add column result_version      integer not null default 0 check (result_version >= 0),
    add column cancelled_at        timestamptz,
    add column cancelled_by        uuid references public.profiles (id),
    add column cancel_reason       text check (cancel_reason is null or length(cancel_reason) <= 500);

update public.examinations e
set examination_type_id = t.id
from public.examination_types t
where t.institution_id = e.institution_id and t.code = e.exam_type;

update public.examinations e
set grading_scheme_id = g.id
from public.grading_schemes g
where g.institution_id = e.institution_id and g.is_default and g.deleted_at is null;

alter table public.examinations drop constraint examinations_status_check;
update public.examinations set status = 'scheduled' where status in ('ongoing', 'completed');
-- Earlier "published" rows had no result publication: they go back to scheduled.
update public.examinations set status = 'scheduled' where status = 'published';
update public.examinations set cancelled_at = updated_at where status = 'cancelled';
alter table public.examinations
    add constraint examinations_status_check
        check (status in ('draft', 'scheduled', 'published', 'cancelled')),
    add constraint examinations_published_check
        check ((status = 'published') = (result_published_at is not null)),
    add constraint examinations_result_state_check
        check ((status = 'published') = (result_version > 0) or status = 'cancelled'),
    add constraint examinations_cancelled_check
        check ((status = 'cancelled') = (cancelled_at is not null)),
    alter column examination_type_id set not null,
    alter column grading_scheme_id set not null,
    add constraint examinations_examination_type_id_fkey
        foreign key (examination_type_id, institution_id)
        references public.examination_types (id, institution_id),
    add constraint examinations_grading_scheme_id_fkey
        foreign key (grading_scheme_id, institution_id)
        references public.grading_schemes (id, institution_id);
alter table public.examinations drop column exam_type;
create index examinations_type_idx on public.examinations (examination_type_id);
create index examinations_grading_scheme_idx on public.examinations (grading_scheme_id);
create index examinations_cancelled_by_idx on public.examinations (cancelled_by);
create index examinations_created_by_idx on public.examinations (created_by);

-- Papers: schedule and internal / external parts -----------------------------------------
alter table public.examination_subjects
    add column start_time              time,
    add column end_time                time,
    add column venue                   text check (venue is null or length(venue) <= 200),
    add column internal_max_marks      numeric(6, 2),
    add column internal_passing_marks  numeric(6, 2),
    add column external_max_marks      numeric(6, 2),
    add column external_passing_marks  numeric(6, 2);

-- Existing papers keep their marks as one part: internal for class tests, else external.
update public.examination_subjects es
set internal_max_marks = case when t.code in ('unit_test', 'midterm', 'assignment')
                              then es.max_marks end,
    internal_passing_marks = case when t.code in ('unit_test', 'midterm', 'assignment')
                                  then es.passing_marks end,
    external_max_marks = case when t.code in ('unit_test', 'midterm', 'assignment')
                              then null else es.max_marks end,
    external_passing_marks = case when t.code in ('unit_test', 'midterm', 'assignment')
                                  then null else es.passing_marks end
from public.examinations e
join public.examination_types t on t.id = e.examination_type_id
where e.id = es.examination_id;

-- Results are published per examination: the paper-level flag goes, and the marks
-- policy follows the examination's publication instead.
drop policy marks_select on public.marks;
drop policy examination_subjects_select on public.examination_subjects;
drop policy examinations_select on public.examinations;
alter table public.examination_subjects drop column published_at;

alter table public.examination_subjects
    add constraint examination_subjects_internal_check
        check ((internal_max_marks is null) = (internal_passing_marks is null)
               and (internal_max_marks is null
                    or (internal_max_marks > 0 and internal_passing_marks >= 0
                        and internal_passing_marks <= internal_max_marks))),
    add constraint examination_subjects_external_check
        check ((external_max_marks is null) = (external_passing_marks is null)
               and (external_max_marks is null
                    or (external_max_marks > 0 and external_passing_marks >= 0
                        and external_passing_marks <= external_max_marks))),
    add constraint examination_subjects_part_check
        check (internal_max_marks is not null or external_max_marks is not null),
    add constraint examination_subjects_total_check
        check (max_marks = coalesce(internal_max_marks, 0) + coalesce(external_max_marks, 0)),
    add constraint examination_subjects_time_check
        check (end_time is null or start_time is null or end_time > start_time);

-- Marks: internal and external parts ------------------------------------------------------
alter table public.marks
    add column internal_marks     numeric(6, 2) check (internal_marks is null or internal_marks >= 0),
    add column external_marks     numeric(6, 2) check (external_marks is null or external_marks >= 0),
    add column internal_absent    boolean not null default false,
    add column external_absent    boolean not null default false,
    add column last_changed_by    uuid references public.profiles (id),
    add column change_count       integer not null default 0 check (change_count >= 0);

alter table public.marks drop constraint marks_check;
drop trigger trg_marks_check on public.marks;

update public.marks m
set internal_marks = case when es.internal_max_marks is not null then m.marks_obtained end,
    internal_absent = es.internal_max_marks is not null and m.is_absent,
    external_marks = case when es.internal_max_marks is null then m.marks_obtained end,
    external_absent = es.internal_max_marks is null and m.is_absent
from public.examination_subjects es
where es.id = m.examination_subject_id;

alter table public.marks
    add constraint marks_internal_absent_check
        check (not internal_absent or internal_marks is null),
    add constraint marks_external_absent_check
        check (not external_absent or external_marks is null);

create or replace function private.check_marks()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    paper record;
    semester uuid;
    has_any boolean;
begin
    select es.internal_max_marks, es.external_max_marks, e.semester_id
    into paper
    from public.examination_subjects es
    join public.examinations e on e.id = es.examination_id
    where es.id = new.examination_subject_id;

    if paper.internal_max_marks is null
       and (new.internal_marks is not null or new.internal_absent) then
        raise exception 'this paper has no internal part' using errcode = 'check_violation';
    end if;
    if paper.external_max_marks is null
       and (new.external_marks is not null or new.external_absent) then
        raise exception 'this paper has no external part' using errcode = 'check_violation';
    end if;
    if new.internal_marks > paper.internal_max_marks then
        raise exception 'internal marks % exceed the maximum of %',
            new.internal_marks, paper.internal_max_marks using errcode = 'check_violation';
    end if;
    if new.external_marks > paper.external_max_marks then
        raise exception 'external marks % exceed the maximum of %',
            new.external_marks, paper.external_max_marks using errcode = 'check_violation';
    end if;
    if tg_op = 'INSERT' or new.student_id is distinct from old.student_id
       or new.examination_subject_id is distinct from old.examination_subject_id then
        if not exists (
            select 1 from public.student_enrollments se
            where se.student_id = new.student_id
              and se.semester_id = paper.semester_id
              and se.status <> 'withdrawn'
        ) then
            raise exception 'student % is not enrolled in the semester of this examination',
                new.student_id using errcode = 'check_violation';
        end if;
    end if;

    -- Derived columns: the total of the parts entered, and absent from every part.
    has_any := new.internal_marks is not null or new.external_marks is not null;
    new.is_absent := (paper.internal_max_marks is null or new.internal_absent)
                     and (paper.external_max_marks is null or new.external_absent);
    new.marks_obtained := case
        when new.is_absent then null
        when has_any then coalesce(new.internal_marks, 0) + coalesce(new.external_marks, 0)
        else null end;
    return new;
end;
$$;
create trigger trg_marks_check
    before insert or update on public.marks
    for each row execute function private.check_marks();

alter table public.marks
    add constraint marks_total_check
        check (marks_obtained is null or marks_obtained >= 0),
    add constraint marks_absent_total_check
        check (not is_absent or marks_obtained is null);
create index marks_last_changed_by_idx on public.marks (last_changed_by);
create index marks_entered_by_idx on public.marks (entered_by);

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
    -- A part's maximum cannot drop below marks already entered, and a part with marks
    -- cannot be removed.
    if tg_op = 'UPDATE' and exists (
        select 1 from public.marks m
        where m.examination_subject_id = new.id
          and ((m.internal_marks is not null or m.internal_absent)
                   and (new.internal_max_marks is null or m.internal_marks > new.internal_max_marks)
               or (m.external_marks is not null or m.external_absent)
                   and (new.external_max_marks is null or m.external_marks > new.external_max_marks))
    ) then
        raise exception 'marks already entered do not fit the new maximum marks'
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

-- Mark sheets (paper x division) ---------------------------------------------------------
create table public.mark_sheets (
    id                      uuid primary key default gen_random_uuid(),
    institution_id          uuid not null,
    examination_subject_id  uuid not null,
    division_id             uuid not null,
    status                  text not null default 'draft' check (status in ('draft', 'submitted')),
    submitted_by            uuid references public.profiles (id),
    submitted_at            timestamptz,
    reopened_by             uuid references public.profiles (id),
    reopened_at             timestamptz,
    reopen_reason           text check (reopen_reason is null or length(reopen_reason) <= 500),
    reopen_count            integer not null default 0 check (reopen_count >= 0),
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now(),
    unique (id, institution_id),
    unique (examination_subject_id, division_id),
    check ((status = 'submitted') = (submitted_at is not null)),
    check (reopened_at is null or reopen_reason is not null),
    foreign key (examination_subject_id, institution_id)
        references public.examination_subjects (id, institution_id) on delete cascade,
    foreign key (division_id, institution_id) references public.divisions (id, institution_id)
);
create index mark_sheets_division_idx on public.mark_sheets (division_id);
create index mark_sheets_submitted_by_idx on public.mark_sheets (submitted_by);
create index mark_sheets_reopened_by_idx on public.mark_sheets (reopened_by);
select private.attach_updated_at('public.mark_sheets');

-- Mark change history (append-only) ------------------------------------------------------
create table public.mark_changes (
    id                      uuid primary key default gen_random_uuid(),
    institution_id          uuid not null,
    mark_id                 uuid not null,
    examination_subject_id  uuid not null,
    student_id              uuid not null,
    stage                   text not null
                            check (stage in ('entry', 'correction', 'post_publication')),
    old_internal_marks      numeric(6, 2),
    new_internal_marks      numeric(6, 2),
    old_external_marks      numeric(6, 2),
    new_external_marks      numeric(6, 2),
    old_internal_absent     boolean,
    new_internal_absent     boolean not null,
    old_external_absent     boolean,
    new_external_absent     boolean not null,
    old_remarks             text,
    new_remarks             text,
    reason                  text check (reason is null or length(reason) <= 500),
    changed_by              uuid references public.profiles (id),
    changed_at              timestamptz not null default now(),
    check (stage = 'entry' or reason is not null),
    foreign key (mark_id) references public.marks (id) on delete cascade,
    foreign key (examination_subject_id, institution_id)
        references public.examination_subjects (id, institution_id) on delete cascade,
    foreign key (student_id, institution_id) references public.students (id, institution_id)
);
create index mark_changes_mark_idx on public.mark_changes (mark_id, changed_at);
create index mark_changes_paper_idx on public.mark_changes (examination_subject_id, changed_at);
create index mark_changes_student_idx on public.mark_changes (student_id, changed_at desc);
create index mark_changes_changed_by_idx on public.mark_changes (changed_by);
create index mark_changes_institution_idx on public.mark_changes (institution_id, changed_at desc);
-- Changes stay with their mark (a paper is only deleted while it has no marks); direct
-- updates and deletes are refused.
create trigger trg_mark_changes_append_only
    before update on public.mark_changes
    for each row execute function private.reject_modification();
create trigger trg_mark_changes_no_truncate
    before truncate on public.mark_changes
    for each statement execute function private.reject_modification();

-- Result publication history (append-only) -----------------------------------------------
create table public.result_publications (
    id                  uuid primary key default gen_random_uuid(),
    institution_id      uuid not null,
    examination_id      uuid not null,
    version             integer not null check (version > 0),
    action              text not null check (action in ('published', 'revised')),
    reason              text check (reason is null or length(reason) <= 500),
    student_count       integer not null check (student_count >= 0),
    passed_count        integer not null check (passed_count >= 0),
    failed_count        integer not null check (failed_count >= 0),
    affected_students   uuid[] not null default '{}',
    grading_bands       jsonb not null check (jsonb_typeof(grading_bands) = 'array'),
    notification_count  integer not null default 0 check (notification_count >= 0),
    published_by        uuid references public.profiles (id),
    published_at        timestamptz not null default now(),
    unique (id, institution_id),
    unique (examination_id, version),
    check (action = 'published' or reason is not null),
    foreign key (examination_id, institution_id)
        references public.examinations (id, institution_id)
);
create index result_publications_published_by_idx on public.result_publications (published_by);
create index result_publications_institution_idx
    on public.result_publications (institution_id, published_at desc);
create trigger trg_result_publications_append_only
    before update or delete on public.result_publications
    for each row execute function private.reject_modification();
create trigger trg_result_publications_no_truncate
    before truncate on public.result_publications
    for each statement execute function private.reject_modification();

-- Published per-student results live in academic_reports ---------------------------------
alter table public.academic_reports
    add column publication_id  uuid,
    add column total_obtained  numeric(8, 2) check (total_obtained is null or total_obtained >= 0),
    add column total_max       numeric(8, 2) check (total_max is null or total_max > 0),
    add constraint academic_reports_publication_id_fkey
        foreign key (publication_id, institution_id)
        references public.result_publications (id, institution_id),
    add constraint academic_reports_totals_check
        check (total_obtained is null or total_max is null or total_obtained <= total_max);
create index academic_reports_publication_idx
    on public.academic_reports (publication_id) where publication_id is not null;
create index academic_reports_generated_by_idx on public.academic_reports (generated_by);

-- marks.publish is for college administrators only ---------------------------------------
delete from public.profile_permissions where permission = 'marks.publish';

-- Row-level security (read-only for clients) ---------------------------------------------
create policy examinations_select on public.examinations for select to authenticated
    using (private.is_institution_admin(institution_id)
           or (deleted_at is null and status in ('scheduled', 'published')
               and private.is_institution_member(institution_id)));

create policy examination_subjects_select on public.examination_subjects
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.examinations e
                      where e.id = examination_id and e.deleted_at is null
                        and e.status in ('scheduled', 'published')
                        and private.is_institution_member(e.institution_id)));

-- Students and guardians see marks only once the examination's result is published.
create policy marks_select on public.marks for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.examination_subjects es
                      join public.examinations e on e.id = es.examination_id
                      where es.id = examination_subject_id
                        and (private.teacher_can_access_student_subject(student_id, es.subject_id)
                             or (e.result_published_at is not null
                                 and private.is_self_or_guardian(student_id)))));

alter table public.examination_types enable row level security;
alter table public.grading_schemes enable row level security;
alter table public.grading_bands enable row level security;
alter table public.mark_sheets enable row level security;
alter table public.mark_changes enable row level security;
alter table public.result_publications enable row level security;
grant select on public.examination_types, public.grading_schemes, public.grading_bands,
    public.mark_sheets, public.mark_changes, public.result_publications to authenticated;

create policy examination_types_select on public.examination_types
    for select to authenticated
    using (private.is_institution_member(institution_id));

create policy grading_schemes_select on public.grading_schemes
    for select to authenticated
    using (private.is_institution_member(institution_id));

create policy grading_bands_select on public.grading_bands
    for select to authenticated
    using (private.is_institution_member(institution_id));

create policy mark_sheets_select on public.mark_sheets
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.examination_subjects es
                      where es.id = examination_subject_id
                        and private.teacher_can_access_division_subject(division_id, es.subject_id)));

create policy mark_changes_select on public.mark_changes
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.examination_subjects es
                      where es.id = examination_subject_id
                        and private.teacher_can_access_student_subject(student_id, es.subject_id)));

create policy result_publications_select on public.result_publications
    for select to authenticated
    using (private.is_institution_admin(institution_id));

select private.attach_updated_at('public.examination_types');
select private.attach_updated_at('public.grading_schemes');
