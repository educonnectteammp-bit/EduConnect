-- Undo 0029. Student correction requests and question attachments are removed (the
-- stored files stay in storage); new categories become "general"; follow-ups are dropped.
drop index public.contact_change_requests_parent_idx;
drop index public.contact_change_requests_student_idx;
drop index public.contact_change_requests_open_idx;
delete from public.contact_change_requests where student_id is not null;
alter table public.contact_change_requests
    drop constraint contact_change_requests_new_value_check,
    drop constraint contact_change_requests_field_check,
    drop constraint contact_change_requests_owner_check,
    drop constraint contact_change_requests_student_fkey,
    drop column student_id,
    alter column parent_id set not null,
    add constraint contact_change_requests_field_check check (field in ('email')),
    add constraint contact_change_requests_new_value_check check (private.is_email(new_value));
create unique index contact_change_requests_open_idx
    on public.contact_change_requests (parent_id, field) where status = 'pending';

drop table public.feedback_query_attachments;

delete from public.feedback_query_events where kind = 'follow_up';
alter table public.feedback_query_events drop constraint feedback_query_events_text_check;
alter table public.feedback_query_events add constraint feedback_query_events_text_check
    check (kind not in ('reply', 'note') or body is not null);
alter table public.feedback_query_events drop constraint feedback_query_events_kind_check;
alter table public.feedback_query_events add constraint feedback_query_events_kind_check
    check (kind in ('submitted', 'reply', 'note', 'assigned', 'unassigned', 'status', 'closed',
                    'reopened'));

update public.feedback_queries set category = 'general'
where category in ('admission', 'documents');
alter table public.feedback_queries drop constraint feedback_queries_category_check;
alter table public.feedback_queries add constraint feedback_queries_category_check
    check (category in ('academic', 'attendance', 'fee', 'exam', 'technical', 'general',
                        'complaint', 'suggestion'));
