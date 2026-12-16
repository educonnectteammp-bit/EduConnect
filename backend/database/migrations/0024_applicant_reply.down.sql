alter table public.signup_requests
    drop constraint signup_requests_reply_check,
    drop column replied_at,
    drop column applicant_reply;
