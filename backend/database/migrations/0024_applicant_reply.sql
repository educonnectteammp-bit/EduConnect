-- 0024 The applicant answers the college's question (student experience Phase 2,
-- docs/student/STUDENT_IMPLEMENTATION_PLAN.md, requirement S-12).
--
-- Since design v3 an applicant has a working login while the college checks them.
-- "The college needs more information" therefore keeps the account pending (it no
-- longer rejects it): the applicant answers from the waiting page and the request goes
-- back to the college's queue with the answer. review_note keeps the college's question.

alter table public.signup_requests
    add column applicant_reply text
        check (applicant_reply is null or length(trim(applicant_reply)) between 1 and 1000),
    add column replied_at      timestamptz,
    add constraint signup_requests_reply_check
        check ((applicant_reply is null) = (replied_at is null));
