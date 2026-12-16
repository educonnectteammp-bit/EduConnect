-- 0028 Student forms and documents (student master spec Phase 7, S-49..S-51; register A-203).
--
--   student_form_assignments.draft_*          answers saved without submitting (one draft per
--                                             assignment; files are sent only on submit)
--   student_form_assignments.review_started_* the first time a reviewer opened a submitted
--                                             form: families then see "Under review" and can
--                                             no longer change it unless asked to
--   documents.category                        the spec's document categories

alter table public.student_form_assignments
    add column draft_response    jsonb check (draft_response is null
                                              or jsonb_typeof(draft_response) = 'object'),
    add column draft_saved_at    timestamptz,
    add column draft_saved_by    uuid references public.profiles (id),
    add column review_started_at timestamptz,
    add column review_started_by uuid references public.profiles (id),
    add constraint student_form_assignments_draft_check
        check ((draft_response is null) = (draft_saved_at is null)),
    add constraint student_form_assignments_review_started_check
        check ((review_started_at is null) = (review_started_by is null));
create index student_form_assignments_draft_saved_by_idx
    on public.student_form_assignments (draft_saved_by);
create index student_form_assignments_review_started_by_idx
    on public.student_form_assignments (review_started_by);

alter table public.documents drop constraint documents_category_check;
alter table public.documents add constraint documents_category_check
    check (category in ('form_upload', 'identity', 'certificate', 'marksheet', 'photo',
                        'academic', 'examination', 'administrative', 'circular',
                        'study_material', 'other'));
