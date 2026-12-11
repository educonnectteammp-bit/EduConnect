-- Reverts 0016_examination_management. Published results are not lost: the per-paper
-- publication flag is restored from the examination's publication. Removed
-- marks.publish grants are not restored (re-grant them if needed).

drop policy result_publications_select on public.result_publications;
drop policy mark_changes_select on public.mark_changes;
drop policy mark_sheets_select on public.mark_sheets;
drop policy grading_bands_select on public.grading_bands;
drop policy grading_schemes_select on public.grading_schemes;
drop policy examination_types_select on public.examination_types;
drop policy marks_select on public.marks;
drop policy examination_subjects_select on public.examination_subjects;
drop policy examinations_select on public.examinations;

-- academic_reports: exam results written by publication go with it.
delete from public.academic_reports where publication_id is not null;
alter table public.academic_reports
    drop constraint academic_reports_totals_check,
    drop constraint academic_reports_publication_id_fkey,
    drop column total_max,
    drop column total_obtained,
    drop column publication_id;
drop index if exists public.academic_reports_generated_by_idx;

drop table public.result_publications;
drop table public.mark_changes;
drop table public.mark_sheets;

-- The Phase 2 paper check first: it must not read the part columns.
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

-- Marks: back to one mark per paper.
drop trigger trg_marks_check on public.marks;
alter table public.marks
    drop constraint marks_absent_total_check,
    drop constraint marks_total_check,
    drop constraint marks_external_absent_check,
    drop constraint marks_internal_absent_check;
drop index if exists public.marks_last_changed_by_idx;
drop index if exists public.marks_entered_by_idx;
-- A paper with both parts keeps its combined total; partly absent counts as entered.
update public.marks
set is_absent = marks_obtained is null and (internal_absent or external_absent)
where true;
delete from public.marks where marks_obtained is null and not is_absent;
alter table public.marks
    drop column change_count,
    drop column last_changed_by,
    drop column external_absent,
    drop column internal_absent,
    drop column external_marks,
    drop column internal_marks,
    add constraint marks_check check (
        (is_absent and marks_obtained is null)
        or (not is_absent and marks_obtained is not null and marks_obtained >= 0)
    );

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

-- Papers.
alter table public.examination_subjects add column published_at timestamptz;
update public.examination_subjects es
set published_at = e.result_published_at
from public.examinations e
where e.id = es.examination_id;
alter table public.examination_subjects
    drop constraint examination_subjects_time_check,
    drop constraint examination_subjects_total_check,
    drop constraint examination_subjects_part_check,
    drop constraint examination_subjects_external_check,
    drop constraint examination_subjects_internal_check,
    drop column external_passing_marks,
    drop column external_max_marks,
    drop column internal_passing_marks,
    drop column internal_max_marks,
    drop column venue,
    drop column end_time,
    drop column start_time;

-- Examinations.
alter table public.examinations add column exam_type text;
update public.examinations e
set exam_type = case when t.code in ('unit_test', 'midterm', 'practical', 'oral', 'term_end',
                                     'assignment') then t.code else 'other' end
from public.examination_types t
where t.id = e.examination_type_id;
alter table public.examinations
    drop constraint examinations_cancelled_check,
    drop constraint examinations_result_state_check,
    drop constraint examinations_published_check,
    drop constraint examinations_status_check,
    drop constraint examinations_grading_scheme_id_fkey,
    drop constraint examinations_examination_type_id_fkey,
    alter column exam_type set not null,
    add constraint examinations_exam_type_check
        check (exam_type in ('unit_test', 'midterm', 'practical', 'oral',
                             'term_end', 'assignment', 'other')),
    add constraint examinations_status_check
        check (status in ('draft', 'scheduled', 'ongoing', 'completed',
                          'published', 'cancelled'));
drop index if exists public.examinations_type_idx;
drop index if exists public.examinations_grading_scheme_idx;
drop index if exists public.examinations_cancelled_by_idx;
drop index if exists public.examinations_created_by_idx;
alter table public.examinations
    drop column cancel_reason,
    drop column cancelled_by,
    drop column cancelled_at,
    drop column result_version,
    drop column result_published_at,
    drop column description,
    drop column grading_scheme_id,
    drop column examination_type_id;

drop trigger trg_institutions_examination_defaults on public.institutions;
drop function private.institution_examination_defaults();
drop function private.create_examination_defaults(uuid);
drop table public.grading_bands;
drop table public.grading_schemes;
drop table public.examination_types;

-- The Phase 2 policies.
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
