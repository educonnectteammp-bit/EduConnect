"""Notification engine (Phase 8, ADR-034 to ADR-038).

The pipeline, one module per concern:

    event generation   the modules that own the data write a notification per recipient
                       in their own transaction (attendance_alerts, fee_notify,
                       result_service, communication_jobs, announcement_service ...) via
                       services.notify; nothing is sent while the request runs
    catalogue          the triggers, their default channels and every template code with
                       its variables and built-in email / suggested WhatsApp text
    rules              per-college trigger settings, quiet hours and who may get what
    recipients         contacts, contact health, preferences and WhatsApp consent
    templates          variable catalogue, validation, rendering (text, HTML, WhatsApp)
    planner            turns a new notification into one delivery per external channel
                       (rendered, addressed, or skipped with a reason)
    queue              claiming due deliveries, retries with exponential backoff,
                       dead-lettering, lease recovery and status roll-up
    providers          Brevo (email), Meta WhatsApp Cloud API, and mocks for tests
    webhooks           provider callbacks: verification, idempotent storage, status updates
    worker             the background loop (python -m tasks.notification_worker)
    admin              dashboard, delivery log, reports, retries, templates, triggers
"""
