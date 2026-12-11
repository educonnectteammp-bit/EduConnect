-- 0015_fee_management
-- Complete fee management (Phase 5, ADR-022 to ADR-025):
--
--   * fee_structures gain a description and an optional flat late fee that is added
--     once a fee is more than `late_fee_grace_days` overdue (off unless set).
--   * student_fees can be an individual obligation (no structure; own name/category).
--     Concessions, scholarships, waivers and late fees are no longer typed into the
--     fee row: they are approved fee_adjustments, and triggers keep the totals.
--     status becomes unpaid / partial / paid / waived; "overdue" is never stored, it is
--     derived from due_date and the balance at read time.
--     balance = amount_due + late fees - concessions - waivers - verified payments.
--   * fee_payments record how a payment was verified. Cash, UPI, card and bank
--     transfers recorded by the office count at once; cheques and demand drafts stay
--     pending_clearance until cleared (counted) or bounced (never counted). source
--     separates office-recorded payments from future gateway confirmations: a manual
--     entry can never carry gateway identifiers. An idempotency key and a unique
--     transaction-reference index stop the same payment being recorded twice.
--   * fee_receipt_counters: gap-free receipt numbers per institution and fiscal year.
--   * fee_notification_events: every fee reminder / confirmation with a unique dedupe
--     key, so the same reminder is never sent twice.

-- Fee structures -------------------------------------------------------------------------
alter table public.fee_structures
    add column description          text check (description is null or length(description) <= 1000),
    add column late_fee_amount      numeric(12, 2) check (late_fee_amount is null or late_fee_amount > 0),
    add column late_fee_grace_days  smallint not null default 0
                                    check (late_fee_grace_days between 0 and 365),
    add column created_by           uuid references public.profiles (id);

-- Student fee obligations -----------------------------------------------------------------
alter table public.student_fees drop constraint student_fees_status_check;
alter table public.student_fees drop constraint student_fees_check;
alter table public.student_fees drop constraint student_fees_check1;
drop index public.student_fees_open_idx;

alter table public.student_fees
    alter column fee_structure_id drop not null,
    add column academic_year_id     uuid,
    add column semester_number      smallint
                                    check (semester_number is null or semester_number between 1 and 12),
    add column name                 text,
    add column category             text,
    add column late_fee_amount      numeric(12, 2) check (late_fee_amount is null or late_fee_amount > 0),
    add column late_fee_grace_days  smallint not null default 0
                                    check (late_fee_grace_days between 0 and 365),
    -- Maintained by triggers from fee_adjustments and fee_payments; never typed in.
    add column late_fee_total       numeric(12, 2) not null default 0 check (late_fee_total >= 0),
    add column waived_amount        numeric(12, 2) not null default 0 check (waived_amount >= 0),
    add column pending_clearance    numeric(12, 2) not null default 0 check (pending_clearance >= 0),
    add column assigned_by          uuid references public.profiles (id);

-- Status always follows the amounts (balance is computed here because generated
-- columns are not yet available inside a BEFORE trigger).
create or replace function private.set_student_fee_status()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    remaining numeric(12, 2) :=
        new.amount_due + new.late_fee_total - new.concession - new.waived_amount - new.amount_paid;
begin
    new.status := case
        when remaining > 0 and new.amount_paid > 0 then 'partial'
        when remaining > 0 then 'unpaid'
        -- Closed by an authorised waiver, or covered entirely by concession/scholarship.
        when new.waived_amount > 0 then 'waived'
        when new.amount_paid = 0 and new.concession > 0 then 'waived'
        else 'paid'
    end;
    return new;
end;
$$;

update public.student_fees f
set academic_year_id = s.academic_year_id,
    semester_number = s.semester_number,
    name = s.name,
    category = s.category,
    status = case when f.status = 'pending' then 'unpaid' else f.status end
from public.fee_structures s
where s.id = f.fee_structure_id;

alter table public.student_fees
    alter column academic_year_id set not null,
    alter column name set not null,
    alter column category set not null,
    alter column status set default 'unpaid',
    add constraint student_fees_name_check check (length(trim(name)) between 2 and 200),
    add constraint student_fees_category_check
        check (category in ('tuition', 'exam', 'development', 'library', 'hostel', 'transport',
                            'other')),
    add constraint student_fees_status_check
        check (status in ('unpaid', 'partial', 'paid', 'waived')),
    -- Nothing may be collected (or held as an uncleared cheque) beyond what is owed.
    add constraint student_fees_no_overpayment_check
        check (amount_paid + pending_clearance + concession + waived_amount
               <= amount_due + late_fee_total),
    add constraint student_fees_academic_year_id_institution_id_fkey
        foreign key (academic_year_id, institution_id)
        references public.academic_years (id, institution_id),
    add column balance numeric(12, 2)
        generated always as (amount_due + late_fee_total - concession - waived_amount - amount_paid)
        stored;

create index student_fees_open_idx
    on public.student_fees (institution_id, due_date)
    where status in ('unpaid', 'partial') and deleted_at is null;
create index student_fees_student_idx on public.student_fees (student_id);
create index student_fees_year_idx on public.student_fees (academic_year_id);

-- Adjustments: concessions, scholarships, waivers and late fees ----------------------------
create table public.fee_adjustments (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    student_fee_id   uuid not null,
    -- concession / scholarship / waiver reduce what is owed; late_fee adds to it.
    kind             text not null check (kind in ('concession', 'scholarship', 'waiver', 'late_fee')),
    amount           numeric(12, 2) not null check (amount > 0),
    reason           text not null check (length(trim(reason)) between 2 and 500),
    -- manual: approved by a college administrator; late_fee_rule: applied by the daily
    -- job; migration: a concession typed into the fee row before Phase 5.
    source           text not null default 'manual'
                     check (source in ('manual', 'late_fee_rule', 'migration')),
    status           text not null default 'approved' check (status in ('approved', 'reversed')),
    approved_by      uuid references public.profiles (id),
    approved_at      timestamptz not null default now(),
    reversed_by      uuid references public.profiles (id),
    reversed_at      timestamptz,
    reversal_reason  text check (reversal_reason is null or length(trim(reversal_reason)) between 2 and 500),
    dedupe_key       text unique,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now(),
    check ((source = 'late_fee_rule') = (kind = 'late_fee')),
    check (source <> 'manual' or approved_by is not null),
    check ((status = 'reversed') = (reversed_at is not null)),
    check (status = 'approved' or reversal_reason is not null),
    foreign key (student_fee_id, institution_id) references public.student_fees (id, institution_id)
);
create index fee_adjustments_student_fee_idx on public.fee_adjustments (student_fee_id);
create index fee_adjustments_institution_idx on public.fee_adjustments (institution_id, approved_at desc);

-- Existing typed-in concessions become approved adjustments so the totals are explained.
insert into public.fee_adjustments
    (institution_id, student_fee_id, kind, amount, reason, source)
select f.institution_id, f.id, 'concession', f.concession,
       'Concession recorded before fee adjustments were introduced', 'migration'
from public.student_fees f
where f.concession > 0;

-- Adjustments are immutable apart from a single approved -> reversed transition.
create or replace function private.guard_fee_adjustment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if tg_op = 'DELETE' then
        raise exception 'fee adjustments cannot be deleted; reverse the adjustment instead'
            using errcode = 'insufficient_privilege';
    end if;
    if old.status = 'reversed'
       or new.status <> 'reversed'
       or new.amount <> old.amount
       or new.kind <> old.kind
       or new.student_fee_id <> old.student_fee_id
       or new.institution_id <> old.institution_id
       or new.reason <> old.reason
       or new.source <> old.source
       or new.approved_at <> old.approved_at
       or new.approved_by is distinct from old.approved_by
       or new.dedupe_key is distinct from old.dedupe_key then
        raise exception 'fee adjustment % can only be reversed, not edited', old.id
            using errcode = 'insufficient_privilege';
    end if;
    return new;
end;
$$;
create trigger trg_fee_adjustments_guard
    before update or delete on public.fee_adjustments
    for each row execute function private.guard_fee_adjustment();
create trigger trg_fee_adjustments_no_truncate
    before truncate on public.fee_adjustments
    for each statement execute function private.reject_modification();

create or replace function private.sync_student_fee_adjustments()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    perform 1 from public.student_fees where id = new.student_fee_id for update;
    update public.student_fees f
    set concession = coalesce(t.concession, 0),
        waived_amount = coalesce(t.waived, 0),
        late_fee_total = coalesce(t.late_fee, 0)
    from (
        select sum(a.amount) filter (where a.kind in ('concession', 'scholarship')) as concession,
               sum(a.amount) filter (where a.kind = 'waiver') as waived,
               sum(a.amount) filter (where a.kind = 'late_fee') as late_fee
        from public.fee_adjustments a
        where a.student_fee_id = new.student_fee_id and a.status = 'approved'
    ) t
    where f.id = new.student_fee_id;
    return null;
end;
$$;
create trigger trg_fee_adjustments_sync
    after insert or update on public.fee_adjustments
    for each row execute function private.sync_student_fee_adjustments();

-- Payments ----------------------------------------------------------------------------------
alter table public.fee_payments
    add column verification_status  text not null default 'verified'
                                    check (verification_status in ('verified', 'pending_clearance',
                                                                   'bounced')),
    add column verified_by          uuid references public.profiles (id),
    add column verified_at          timestamptz,
    add column bounce_reason        text check (bounce_reason is null
                                                or length(trim(bounce_reason)) between 2 and 500),
    add column reversed_by          uuid references public.profiles (id),
    add column source               text not null default 'manual'
                                    check (source in ('manual', 'gateway')),
    add column gateway              text check (gateway is null or gateway in ('razorpay')),
    add column gateway_order_id     text check (gateway_order_id is null
                                                or length(gateway_order_id) <= 100),
    add column gateway_payment_id   text check (gateway_payment_id is null
                                                or length(gateway_payment_id) <= 100),
    add column idempotency_key      uuid,
    add column payer_name           text check (payer_name is null or length(payer_name) <= 200),
    add column remarks              text check (remarks is null or length(remarks) <= 500),
    -- Only cheques and demand drafts wait for clearance or can bounce.
    add constraint fee_payments_clearance_method_check
        check (verification_status = 'verified' or method in ('cheque', 'dd')),
    add constraint fee_payments_bounce_needs_reason
        check ((verification_status = 'bounced') = (bounce_reason is not null)),
    -- An office-recorded payment can never pose as an online (gateway) confirmation.
    add constraint fee_payments_manual_has_no_gateway
        check ((source = 'manual' and gateway is null and gateway_order_id is null
                and gateway_payment_id is null)
               or (source = 'gateway' and gateway is not null and gateway_payment_id is not null));
alter table public.fee_payments
    add constraint fee_payments_institution_id_idempotency_key_key
    unique (institution_id, idempotency_key);
create unique index fee_payments_gateway_payment_key
    on public.fee_payments (gateway, gateway_payment_id) where gateway_payment_id is not null;
-- A UPI / card / bank transaction reference identifies exactly one payment.
create unique index fee_payments_reference_key
    on public.fee_payments (institution_id, method, lower(reference_no))
    where reference_no is not null and method in ('upi', 'card', 'netbanking')
      and status = 'completed';
create index fee_payments_pending_clearance_idx
    on public.fee_payments (institution_id, paid_at)
    where verification_status = 'pending_clearance' and status = 'completed';

-- Payments are immutable apart from: pending_clearance -> verified / bounced (once), and
-- completed -> reversed (once; a bounced payment is already not counted).
create or replace function private.guard_fee_payment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    clearing boolean;
    reversing boolean;
begin
    if tg_op = 'DELETE' then
        raise exception 'fee payments cannot be deleted; reverse the payment instead'
            using errcode = 'insufficient_privilege';
    end if;
    if new.amount <> old.amount
       or new.student_fee_id <> old.student_fee_id
       or new.institution_id <> old.institution_id
       or new.receipt_no <> old.receipt_no
       or new.paid_at <> old.paid_at
       or new.method <> old.method
       or new.reference_no is distinct from old.reference_no
       or new.source <> old.source
       or new.gateway is distinct from old.gateway
       or new.gateway_order_id is distinct from old.gateway_order_id
       or new.gateway_payment_id is distinct from old.gateway_payment_id
       or new.idempotency_key is distinct from old.idempotency_key
       or new.recorded_by is distinct from old.recorded_by then
        raise exception 'fee payment % can only be cleared, bounced or reversed, not edited', old.id
            using errcode = 'insufficient_privilege';
    end if;
    clearing := old.verification_status = 'pending_clearance'
                and new.verification_status in ('verified', 'bounced')
                and old.status = 'completed' and new.status = 'completed';
    reversing := old.status = 'completed' and new.status = 'reversed'
                 and old.verification_status <> 'bounced'
                 and new.verification_status = old.verification_status;
    if not (clearing or reversing) then
        raise exception 'fee payment % can only be cleared, bounced or reversed, not edited', old.id
            using errcode = 'insufficient_privilege';
    end if;
    return new;
end;
$$;
create trigger trg_fee_payments_no_truncate
    before truncate on public.fee_payments
    for each statement execute function private.reject_modification();

-- amount_paid = verified payments; pending_clearance = cheques/DDs not yet cleared.
create or replace function private.sync_student_fee_paid()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    -- Lock the fee row first: concurrent payments for the same fee are serialised and
    -- the sums below (a new statement, so a fresh snapshot) see every committed payment.
    perform 1 from public.student_fees where id = new.student_fee_id for update;
    update public.student_fees f
    set amount_paid = coalesce(t.paid, 0),
        pending_clearance = coalesce(t.pending, 0)
    from (
        select sum(p.amount) filter (where p.verification_status = 'verified') as paid,
               sum(p.amount) filter (where p.verification_status = 'pending_clearance') as pending
        from public.fee_payments p
        where p.student_fee_id = new.student_fee_id and p.status = 'completed'
    ) t
    where f.id = new.student_fee_id;
    return null;
end;
$$;

-- Receipt numbers ------------------------------------------------------------------------------
create table public.fee_receipt_counters (
    id              uuid primary key default gen_random_uuid(),
    institution_id  uuid not null references public.institutions (id),
    -- Indian fiscal year (April to March), e.g. 2026-27.
    fiscal_year     text not null check (fiscal_year ~ '^[0-9]{4}-[0-9]{2}$'),
    last_number     integer not null default 0 check (last_number >= 0),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (institution_id, fiscal_year)
);
select private.attach_updated_at('public.fee_receipt_counters');
select private.attach_updated_at('public.fee_adjustments');

-- Fee notification history (append-only) ---------------------------------------------------------
create table public.fee_notification_events (
    id                  uuid primary key default gen_random_uuid(),
    institution_id      uuid not null,
    student_id          uuid not null,
    student_fee_id      uuid not null,
    payment_id          uuid,
    adjustment_id       uuid,
    kind                text not null check (kind in ('upcoming', 'due_today', 'overdue',
                                                      'payment_confirmation', 'balance_update')),
    -- What fired: due date, balance, days to/after due, the change that caused it.
    condition           jsonb not null check (jsonb_typeof(condition) = 'object'),
    notification_count  integer not null default 0 check (notification_count >= 0),
    dedupe_key          text not null unique,
    created_by          uuid references public.profiles (id),
    created_at          timestamptz not null default now(),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (student_fee_id, institution_id) references public.student_fees (id, institution_id),
    foreign key (payment_id) references public.fee_payments (id),
    foreign key (adjustment_id) references public.fee_adjustments (id)
);
create index fee_notification_events_student_idx
    on public.fee_notification_events (student_id, created_at desc);
create index fee_notification_events_fee_idx on public.fee_notification_events (student_fee_id);
create index fee_notification_events_payment_idx on public.fee_notification_events (payment_id);
create index fee_notification_events_adjustment_idx
    on public.fee_notification_events (adjustment_id);
create index fee_notification_events_institution_idx
    on public.fee_notification_events (institution_id, created_at desc);

create trigger trg_fee_notification_events_append_only
    before update or delete on public.fee_notification_events
    for each row execute function private.reject_modification();
create trigger trg_fee_notification_events_no_truncate
    before truncate on public.fee_notification_events
    for each statement execute function private.reject_modification();

-- Row-level security (read-only for clients; fees are never visible to teachers) ----------------
alter table public.fee_adjustments enable row level security;
alter table public.fee_receipt_counters enable row level security;
alter table public.fee_notification_events enable row level security;
grant select on public.fee_adjustments, public.fee_receipt_counters,
    public.fee_notification_events to authenticated;

create policy fee_adjustments_select on public.fee_adjustments
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or exists (select 1 from public.student_fees f
                      where f.id = student_fee_id and f.deleted_at is null
                        and private.is_self_or_guardian(f.student_id)));

create policy fee_receipt_counters_select on public.fee_receipt_counters
    for select to authenticated
    using (private.is_institution_admin(institution_id));

create policy fee_notification_events_select on public.fee_notification_events
    for select to authenticated
    using (private.is_institution_admin(institution_id)
           or private.is_self_or_guardian(student_id));
