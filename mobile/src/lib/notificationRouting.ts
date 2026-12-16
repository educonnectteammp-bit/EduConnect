/**
 * A tapped push notification opens the screen its link names (data.link, set by the
 * server for every notice, S-62): Fees, Attendance, a notice and so on. The message is
 * marked read on the way. When the app has no such screen (questions and documents are
 * on the web), the Inbox message opens instead, with its link to the portal. Only after
 * sign-in: a tap while signed out opens sign-in, and the target opens once the person
 * is in.
 */
import { useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useEffect, useRef } from 'react';
import { api } from './api';
import { pushTarget } from './links';

export function useNotificationRouting(signedIn: boolean) {
  const last = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!signedIn || !last) return;
    const key = last.notification.request.identifier;
    if (handled.current === key) return;
    const { route, messageId } = pushTarget(last.notification.request.content.data);
    if (!route && !messageId) return;
    handled.current = key;
    if (route) {
      if (messageId) {
        api()
          .notifications.markRead(messageId)
          .then(() => queryClient.invalidateQueries({ queryKey: ['inbox'] }))
          .catch(() => undefined); // the message stays unread; nothing else depends on it
      }
      router.push(route as Href);
    } else if (messageId) {
      router.push({ pathname: '/inbox/[id]', params: { id: messageId } });
    }
  }, [last, signedIn, queryClient]);
}
