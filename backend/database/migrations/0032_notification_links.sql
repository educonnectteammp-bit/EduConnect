-- Phase 11 (student spec S-62, S-79; plan M1).
-- Every notice carries one in-app path (such as /fees or /notices/<id>) used by the
-- inbox on the web and the phone and by push notifications. One function decides it
-- from what the notice is about, so every producer, including those that insert rows
-- directly, gets the same answer; a producer may still set data.link itself.
-- Paths are the portal's for families and the staff app's for staff notices.

alter table public.notifications
    add column link_path text
        check (link_path is null
               or (length(link_path) <= 300 and link_path ~ '^/[A-Za-z0-9/_-]*$'));

create or replace function private.notification_link(
    p_category text, p_template text, p_source_type text, p_source_id uuid, p_data jsonb
)
returns text
language sql
immutable
set search_path = ''
as $$
    select case
        when p_data ->> 'link' ~ '^/[A-Za-z0-9/_-]*$' then p_data ->> 'link'
        when p_source_type = 'announcement' and p_data ->> 'kind' = 'event'
            then '/events/' || p_source_id::text
        when p_source_type = 'announcement' then '/notices/' || p_source_id::text
        when p_source_type = 'feedback_query' then '/queries/' || p_source_id::text
        when p_source_type = 'form' and p_data ->> 'assignment_id' ~ '^[0-9a-f-]{36}$'
            then '/forms/' || (p_data ->> 'assignment_id')
        when p_category = 'attendance' then '/attendance'
        when p_category = 'fee' then '/fees'
        when p_category = 'exam' or p_source_type = 'examination_subject' then '/results'
        when p_category = 'form' then '/forms'
        -- Staff approvers' queues.
        when p_template = 'class_request' then '/class-requests'
        when p_template = 'signup_received'
             or p_data ->> 'kind' in ('signup_request', 'parent_link_request',
                                      'guardian_removal_request')
            then '/signups'
        -- A person's own account: link codes, guardians, class choice, sign-in, security.
        when p_source_type in ('profile', 'guardian_removal_request', 'enrollment_request')
             or p_template = 'guardian_linked'
            then '/account'
        when p_category = 'account' then '/'
        else null
    end
$$;

create or replace function private.set_notification_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.link_path is null then
        new.link_path := private.notification_link(
            new.category, new.template_code, new.source_type, new.source_id, new.data);
    end if;
    return new;
end;
$$;

create trigger trg_notifications_link
    before insert on public.notifications
    for each row execute function private.set_notification_link();

update public.notifications
set link_path = private.notification_link(category, template_code, source_type, source_id, data)
where link_path is null;
