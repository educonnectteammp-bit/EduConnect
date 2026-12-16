-- Undo 0028. Documents in the new categories become "other".
update public.documents set category = 'other'
where category in ('academic', 'examination', 'administrative', 'circular', 'study_material');
alter table public.documents drop constraint documents_category_check;
alter table public.documents add constraint documents_category_check
    check (category in ('form_upload', 'identity', 'certificate', 'marksheet', 'photo',
                        'other'));

drop index public.student_form_assignments_review_started_by_idx;
drop index public.student_form_assignments_draft_saved_by_idx;
alter table public.student_form_assignments
    drop constraint student_form_assignments_review_started_check,
    drop constraint student_form_assignments_draft_check,
    drop column review_started_by,
    drop column review_started_at,
    drop column draft_saved_by,
    drop column draft_saved_at,
    drop column draft_response;
