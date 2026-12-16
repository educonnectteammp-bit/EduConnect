-- 0026 Laboratory fees (student master spec S-35, register A-201): a fee category of
-- its own, so the portal's breakdown shows tuition, examination, laboratory, library
-- and other fees as the spec lists them.

alter table public.fee_structures drop constraint fee_structures_category_check;
alter table public.fee_structures
    add constraint fee_structures_category_check
    check (category in ('tuition', 'exam', 'laboratory', 'development', 'library', 'hostel',
                        'transport', 'other'));

alter table public.student_fees drop constraint student_fees_category_check;
alter table public.student_fees
    add constraint student_fees_category_check
    check (category in ('tuition', 'exam', 'laboratory', 'development', 'library', 'hostel',
                        'transport', 'other'));
