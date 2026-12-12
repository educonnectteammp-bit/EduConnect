delete from public.notification_deliveries where channel = 'push';
alter table public.notification_deliveries
    drop constraint notification_deliveries_channel_check,
    add constraint notification_deliveries_channel_check check (channel in ('email', 'whatsapp')),
    drop constraint notification_deliveries_provider_check,
    add constraint notification_deliveries_provider_check
        check (provider is null or provider in ('brevo', 'meta_whatsapp', 'mock'));
drop table public.push_devices;
