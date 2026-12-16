-- Undo 0027.
alter table public.announcements drop column event_registration, drop column event_organizer;
drop index public.notification_recipients_archive_idx;
alter table public.notification_recipients drop column archived_at;
