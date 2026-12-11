-- 0015_fee_management (rollback; development only)
drop table if exists public.fee_notification_events;
drop table if exists public.fee_receipt_counters;

-- Individual obligations (no structure) cannot exist before this migration.
alter table public.fee_payments disable trigger trg_fee_payments_guard;
delete from public.fee_payments p
using public.student_fees f
where f.id = p.student_fee_id and f.fee_structure_id is null;
alter table public.fee_payments enable trigger trg_fee_payments_guard;
alter table public.fee_adjustments disable trigger trg_fee_adjustments_guard;
delete from public.fee_adjustments a
using public.student_fees f
where f.id = a.student_fee_id and f.fee_structure_id is null;
alter table public.fee_adjustments enable trigger trg_fee_adjustments_guard;
delete from public.student_fees where fee_structure_id is null;

-- Before this migration a bounced cheque could only be recorded as a reversal.
alter table public.fee_payments disable trigger trg_fee_payments_guard;
update public.fee_payments
set status = 'reversed',
    reversed_at = coalesce(verified_at, now()),
    reversal_reason = 'Bounced: ' || bounce_reason
where verification_status = 'bounced' and status = 'completed';
alter table public.fee_payments enable trigger trg_fee_payments_guard;

drop table if exists public.fee_adjustments;
drop function if exists private.sync_student_fee_adjustments();
drop function if exists private.guard_fee_adjustment();

-- Payments -------------------------------------------------------------------------------
drop trigger if exists trg_fee_payments_no_truncate on public.fee_payments;
drop index if exists public.fee_payments_pending_clearance_idx;
drop index if exists public.fee_payments_reference_key;
drop index if exists public.fee_payments_gateway_payment_key;
alter table public.fee_payments
    drop constraint fee_payments_institution_id_idempotency_key_key,
    drop constraint fee_payments_manual_has_no_gateway,
    drop constraint fee_payments_bounce_needs_reason,
    drop constraint fee_payments_clearance_method_check,
    drop column verification_status,
    drop column verified_by,
    drop column verified_at,
    drop column bounce_reason,
    drop column reversed_by,
    drop column source,
    drop column gateway,
    drop column gateway_order_id,
    drop column gateway_payment_id,
    drop column idempotency_key,
    drop column payer_name,
    drop column remarks;

create or replace function private.guard_fee_payment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if tg_op = 'DELETE' then
        raise exception 'fee payments cannot be deleted; reverse the payment instead'
            using errcode = 'insufficient_privilege';
    end if;
    if old.status = 'reversed'
       or new.status <> 'reversed'
       or new.amount <> old.amount
       or new.student_fee_id <> old.student_fee_id
       or new.institution_id <> old.institution_id
       or new.receipt_no <> old.receipt_no
       or new.paid_at <> old.paid_at
       or new.method <> old.method then
        raise exception 'fee payment % can only be reversed, not edited', old.id
            using errcode = 'insufficient_privilege';
    end if;
    return new;
end;
$$;

create or replace function private.sync_student_fee_paid()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    total numeric(12, 2);
begin
    perform 1 from public.student_fees where id = new.student_fee_id for update;
    select coalesce(sum(p.amount), 0) into total
    from public.fee_payments p
    where p.student_fee_id = new.student_fee_id and p.status = 'completed';
    update public.student_fees set amount_paid = total where id = new.student_fee_id;
    return null;
end;
$$;

-- Student fees -------------------------------------------------------------------------------
alter table public.student_fees
    drop constraint student_fees_status_check,
    drop constraint student_fees_no_overpayment_check,
    drop constraint student_fees_name_check,
    drop constraint student_fees_category_check,
    drop constraint student_fees_academic_year_id_institution_id_fkey;
drop index if exists public.student_fees_open_idx;
drop index if exists public.student_fees_student_idx;
drop index if exists public.student_fees_year_idx;

create or replace function private.set_student_fee_status()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    payable numeric(12, 2) := new.amount_due - new.concession;
begin
    new.status := case
        when payable = 0 and new.amount_paid = 0 and new.concession > 0 then 'waived'
        when new.amount_paid >= payable then 'paid'
        when new.amount_paid > 0 then 'partial'
        else 'pending'
    end;
    return new;
end;
$$;

-- Waivers fold back into the concession; uncleared cheques count as paid again.
update public.student_fees f
set concession = least(f.amount_due, f.concession + f.waived_amount),
    amount_paid = coalesce((select sum(p.amount) from public.fee_payments p
                            where p.student_fee_id = f.id and p.status = 'completed'), 0);

alter table public.student_fees
    drop column balance,
    drop column academic_year_id,
    drop column semester_number,
    drop column name,
    drop column category,
    drop column late_fee_amount,
    drop column late_fee_grace_days,
    drop column late_fee_total,
    drop column waived_amount,
    drop column pending_clearance,
    drop column assigned_by,
    alter column fee_structure_id set not null,
    alter column status set default 'pending',
    add constraint student_fees_status_check
        check (status in ('pending', 'partial', 'paid', 'waived')),
    add constraint student_fees_check check (concession <= amount_due),
    add constraint student_fees_check1 check (amount_paid <= amount_due - concession);
create index student_fees_open_idx
    on public.student_fees (institution_id, due_date)
    where status in ('pending', 'partial') and deleted_at is null;

-- Fee structures -------------------------------------------------------------------------------
alter table public.fee_structures
    drop column description,
    drop column late_fee_amount,
    drop column late_fee_grace_days,
    drop column created_by;
