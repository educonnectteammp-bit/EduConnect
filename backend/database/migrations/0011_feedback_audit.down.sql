-- 0011_feedback_audit (rollback)
-- Dropping the table is allowed (the append-only triggers guard rows, not the table).
drop table if exists public.audit_logs;
drop table if exists public.feedback_queries;
