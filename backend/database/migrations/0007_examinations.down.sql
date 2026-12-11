-- 0007_examinations (rollback)
drop table if exists public.academic_reports;
drop table if exists public.marks;
drop function if exists private.check_marks();
drop table if exists public.examination_subjects;
drop function if exists private.check_examination_subject();
drop table if exists public.examinations;
