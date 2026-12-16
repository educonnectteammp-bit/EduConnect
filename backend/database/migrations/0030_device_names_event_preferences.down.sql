delete from public.notification_preferences where category = 'event';
alter table public.notification_preferences
    drop constraint notification_preferences_category_check;
alter table public.notification_preferences
    add constraint notification_preferences_category_check
        check (category in ('all', 'attendance', 'fee', 'exam', 'form',
                            'announcement', 'account', 'general'));

alter table public.user_sessions drop column device_name;
