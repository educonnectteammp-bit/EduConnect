-- Phase 9 (student spec S-58, S-72; plan M8, A-205).
-- A signed-in device can carry a name the app reports (the phone's model); the browser
-- and kind of device are read from the stored user agent when listed, so no columns.
-- Families can choose email and WhatsApp for events apart from other announcements.

alter table public.user_sessions
    add column device_name text
        check (device_name is null or (length(device_name) between 1 and 100));

alter table public.notification_preferences
    drop constraint notification_preferences_category_check;
alter table public.notification_preferences
    add constraint notification_preferences_category_check
        check (category in ('all', 'attendance', 'fee', 'exam', 'form',
                            'announcement', 'event', 'account', 'general'));
