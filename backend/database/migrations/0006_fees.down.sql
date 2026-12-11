-- 0006_fees (rollback)
drop table if exists public.fee_payments;
drop function if exists private.sync_student_fee_paid();
drop function if exists private.guard_fee_payment();
drop table if exists public.student_fees;
drop function if exists private.set_student_fee_status();
drop table if exists public.fee_structures;
