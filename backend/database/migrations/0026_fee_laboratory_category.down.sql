-- Undo 0026. Laboratory fees become "other" so the old rule fits again.

update public.fee_structures set category = 'other' where category = 'laboratory';
update public.student_fees set category = 'other' where category = 'laboratory';

alter table public.fee_structures drop constraint fee_structures_category_check;
alter table public.fee_structures
    add constraint fee_structures_category_check
    check (category in ('tuition', 'exam', 'development', 'library', 'hostel', 'transport',
                        'other'));

alter table public.student_fees drop constraint student_fees_category_check;
alter table public.student_fees
    add constraint student_fees_category_check
    check (category in ('tuition', 'exam', 'development', 'library', 'hostel', 'transport',
                        'other'));
