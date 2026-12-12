/**
 * A tapped push notification opens its Inbox message (data.recipient_id, set by the
 * server's push planner). Only after sign-in: a tap while signed out opens sign-in, and
 * the message is opened once the person is in.
 */
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { messageIdFrom } from './links';

export function useNotificationRouting(signedIn: boolean) {
  const last = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!signedIn || !last) return;
    const key = last.notification.request.identifier;
    if (handled.current === key) return;
    const id = messageIdFrom(last.notification.request.content.data);
    if (!id) return;
    handled.current = key;
    router.push({ pathname: '/inbox/[id]', params: { id } });
  }, [last, signedIn]);
}
