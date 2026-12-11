"""Delivery states and the notification roll-up (ADR-035).

Per channel (notification_deliveries.status):

    pending ──claim──> sending ──accepted──> accepted ──webhook──> delivered ──> read
       ^                  │  │                    └──webhook──> failed (bounce, undeliverable)
       │                  │  └──permanent error──> failed
       └─retry_scheduled <┘     temporary error; after max_attempts ──> dead
    skipped    never sent (reason recorded)       cancelled  no longer relevant when due

"accepted" is only the provider taking the message: it is counted as sent, never as
delivered. Delivered and read come from the provider's webhooks.

The notification itself (notifications.status) summarises its channels:

    processing      a channel is still pending, sending or waiting for a retry
    sent            nothing failed, and the person was reached by at least one channel
                    (the in-app inbox counts when they have an account)
    partially_sent  something failed, but the person was reached another way
    failed          nobody was reached: no account, and every channel failed or skipped
"""

from __future__ import annotations

import psycopg

ACTIVE = ("pending", "sending", "retry_scheduled")
SUCCESS = ("accepted", "delivered", "read")
FAILURE = ("failed", "dead")
RANK = {"accepted": 1, "delivered": 2, "read": 3}


def rollup(conn: psycopg.Connection, notification_id: str) -> str:
    counts = dict(
        conn.execute(
            "select status, count(*) from public.notification_deliveries "
            "where notification_id = %s group by status",
            (notification_id,),
        ).fetchall()
    )
    in_app = conn.execute(
        "select exists (select 1 from public.notification_recipients "
        "where notification_id = %s and profile_id is not null)",
        (notification_id,),
    ).fetchone()
    reached_in_app = bool(in_app and in_app[0])
    ok = sum(counts.get(s, 0) for s in SUCCESS)
    bad = sum(counts.get(s, 0) for s in FAILURE)
    if any(counts.get(s, 0) for s in ACTIVE):
        status = "processing"
    elif ok or reached_in_app:
        status = "partially_sent" if bad else "sent"
    else:
        status = "failed"
    conn.execute(
        "update public.notifications set status = %s where id = %s and status <> %s",
        (status, notification_id, status),
    )
    return status
