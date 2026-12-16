-- 0027 Student inbox and events (student master spec Phase 6, S-41, S-44; register A-202).
--
--   notification_recipients.archived_at   a person files a message away; it leaves the
--                                         inbox list but is kept (and still searchable
--                                         under "Archived"). Per person, not per message.
--   announcements.event_organizer         who runs an event (events only)
--   announcements.event_registration      how to register, or "no registration" (events only)

alter table public.notification_recipients add column archived_at timestamptz;
create index notification_recipients_archive_idx
    on public.notification_recipients (profile_id, archived_at);

alter table public.announcements
    add column event_organizer text
        check (event_organizer is null or length(trim(event_organizer)) between 1 and 200),
    add column event_registration text
        check (event_registration is null or length(trim(event_registration)) between 1 and 500);
