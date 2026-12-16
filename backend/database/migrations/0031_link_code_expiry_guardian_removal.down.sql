drop table public.guardian_removal_requests;

alter table public.institutions drop column link_code_hours;

-- Hashed codes cannot be turned back into plain ones: clear them; the API of the
-- earlier version makes a new code on the student's next visit.
delete from public.student_link_codes;
alter table public.student_link_codes
    drop constraint student_link_codes_institution_hash_key,
    drop column code_hash,
    drop column code_secret,
    drop column expires_at,
    drop column generated_count,
    drop column window_started_at,
    add column code text not null check (code ~ '^[1-9][0-9]{5}$'),
    add constraint student_link_codes_institution_id_code_key unique (institution_id, code);

create or replace function private.new_link_code(p_institution uuid)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
    candidate text;
begin
    loop
        candidate := (100000 + (('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
                      ::bit(32)::bigint % 900000))::text;
        exit when not exists (
            select 1 from public.student_link_codes
            where institution_id = p_institution and code = candidate
        );
    end loop;
    return candidate;
end;
$$;
