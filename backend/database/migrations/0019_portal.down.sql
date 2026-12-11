-- Reverts 0019_portal. Contact change requests are dropped with their table; queries
-- keep their text, status and reply but lose who assigned them and when.

drop table public.contact_change_requests;

alter table public.feedback_queries
    drop constraint feedback_queries_assignment_check,
    drop column closed_at,
    drop column assigned_at,
    drop column assigned_by;
