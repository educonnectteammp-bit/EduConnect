drop trigger trg_notifications_link on public.notifications;
drop function private.set_notification_link();
drop function private.notification_link(text, text, text, uuid, jsonb);
alter table public.notifications drop column link_path;
