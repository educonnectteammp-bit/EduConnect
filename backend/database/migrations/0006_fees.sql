-- 0006_fees
-- fee_structures (what a course charges in a year) -> student_fees (what one student
-- owes) -> fee_payments (money received). student_fees.amount_paid and status are
-- maintained by triggers from completed payments, so they can never drift, and an
-- overpayment is rejected by a check constraint inside the same transaction.
-- Payments are never deleted or edited; a mistake is corrected by reversing it.

create table public.fee_structures (
    id                uuid primary key default gen_random_uuid(),
    institution_id    uuid not null,
    academic_year_id  uuid not null,
    course_id         uuid not null,
    semester_number   smallint check (semester_number is null or semester_number between 1 and 12),
    name              text not null check (length(trim(name)) between 2 and 200),
    category          text not null default 'tuition'
                      check (category in ('tuition', 'exam', 'development', 'library',
                                          'hostel', 'transport', 'other')),
    amount            numeric(12, 2) not null check (amount > 0),
    due_date          date,
    is_active         boolean not null default true,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    deleted_at        timestamptz,
    unique (id, institution_id),
    foreign key (academic_year_id, institution_id)
        references public.academic_years (id, institution_id),
    foreign key (course_id, institution_id) references public.courses (id, institution_id)
);
create unique index fee_structures_name_key
    on public.fee_structures (academic_year_id, course_id, coalesce(semester_number, 0), lower(name))
    where deleted_at is null;
create index fee_structures_course_idx on public.fee_structures (course_id);

create table public.student_fees (
    id                uuid primary key default gen_random_uuid(),
    institution_id    uuid not null,
    student_id        uuid not null,
    fee_structure_id  uuid not null,
    amount_due        numeric(12, 2) not null check (amount_due >= 0),
    concession        numeric(12, 2) not null default 0 check (concession >= 0),
    amount_paid       numeric(12, 2) not null default 0 check (amount_paid >= 0),
    due_date          date,
    status            text not null default 'pending'
                      check (status in ('pending', 'partial', 'paid', 'waived')),
    remarks           text,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    deleted_at        timestamptz,
    unique (id, institution_id),
    unique (student_id, fee_structure_id),
    check (concession <= amount_due),
    -- No overpayment.
    check (amount_paid <= amount_due - concession),
    foreign key (student_id, institution_id) references public.students (id, institution_id),
    foreign key (fee_structure_id, institution_id)
        references public.fee_structures (id, institution_id)
);
create index student_fees_structure_idx on public.student_fees (fee_structure_id);
create index student_fees_open_idx
    on public.student_fees (institution_id, due_date)
    where status in ('pending', 'partial') and deleted_at is null;

-- Status always follows the amounts.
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
create trigger trg_student_fees_status
    before insert or update on public.student_fees
    for each row execute function private.set_student_fee_status();

create table public.fee_payments (
    id               uuid primary key default gen_random_uuid(),
    institution_id   uuid not null,
    student_fee_id   uuid not null,
    amount           numeric(12, 2) not null check (amount > 0),
    paid_at          timestamptz not null default now(),
    method           text not null
                     check (method in ('cash', 'upi', 'card', 'netbanking', 'cheque', 'dd', 'other')),
    reference_no     text,
    receipt_no       text not null check (receipt_no ~ '^[A-Za-z0-9/_-]{1,40}$'),
    status           text not null default 'completed' check (status in ('completed', 'reversed')),
    reversed_at      timestamptz,
    reversal_reason  text,
    recorded_by      uuid references public.profiles (id),
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now(),
    unique (institution_id, receipt_no),
    check ((status = 'reversed') = (reversed_at is not null)),
    check (status = 'completed' or reversal_reason is not null),
    foreign key (student_fee_id, institution_id) references public.student_fees (id, institution_id)
);
create index fee_payments_student_fee_idx on public.fee_payments (student_fee_id);
create index fee_payments_paid_at_idx on public.fee_payments (institution_id, paid_at desc);

-- Payments are immutable apart from a single completed -> reversed transition.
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
create trigger trg_fee_payments_guard
    before update or delete on public.fee_payments
    for each row execute function private.guard_fee_payment();

-- Keep student_fees.amount_paid equal to the sum of completed payments.
create or replace function private.sync_student_fee_paid()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    total numeric(12, 2);
begin
    -- Lock the fee row first: concurrent payments for the same fee are serialised and
    -- the sum below (a new statement, so a fresh snapshot) sees every committed payment.
    perform 1 from public.student_fees where id = new.student_fee_id for update;
    select coalesce(sum(p.amount), 0) into total
    from public.fee_payments p
    where p.student_fee_id = new.student_fee_id and p.status = 'completed';
    update public.student_fees set amount_paid = total where id = new.student_fee_id;
    return null;
end;
$$;
create trigger trg_fee_payments_sync
    after insert or update on public.fee_payments
    for each row execute function private.sync_student_fee_paid();

select private.attach_updated_at('public.fee_structures');
select private.attach_updated_at('public.student_fees');
select private.attach_updated_at('public.fee_payments');
