import { describe, expect, it } from 'vitest';
import { appRouteFor, messageIdFrom, pushTarget } from './links';

describe('notification links', () => {
  it('reads the inbox message id from the push payload', () => {
    const id = '3f2b8c1e-0d4a-4b7e-9c55-1a2b3c4d5e6f';
    expect(messageIdFrom({ recipient_id: id, notification_id: 'x' })).toBe(id);
    expect(messageIdFrom({ recipient_id: '../../etc' })).toBeNull();
    expect(messageIdFrom(null)).toBeNull();
    expect(messageIdFrom('text')).toBeNull();
  });

  it('maps portal links to app screens and ignores the rest', () => {
    expect(appRouteFor('/attendance/123')).toBe('/attendance');
    expect(appRouteFor('https://portal.example.org/fees?student=1')).toBe('/fees');
    expect(appRouteFor('/notices/abc-123')).toBe('/notices/abc-123');
    expect(appRouteFor('/notices')).toBe('/notices');
    expect(appRouteFor('/events/abc-123')).toBe('/notices/abc-123');
    expect(appRouteFor('/events')).toBe('/events');
    expect(appRouteFor('/documents/abc')).toBeNull(); // web only (S-52)
    expect(appRouteFor('/queries/9')).toBeNull();
    expect(appRouteFor('/feesx')).toBeNull();
    expect(appRouteFor(null)).toBeNull();
    expect(appRouteFor('/account')).toBe('/settings');
  });

  it('opens the screen a push names, or its message when the app has none', () => {
    const id = '3f2b8c1e-0d4a-4b7e-9c55-1a2b3c4d5e6f';
    expect(pushTarget({ recipient_id: id, link: '/fees' })).toEqual({
      route: '/fees',
      messageId: id,
    });
    expect(pushTarget({ recipient_id: id, link: '/queries/9' })).toEqual({
      route: null,
      messageId: id,
    });
    expect(pushTarget({ recipient_id: id })).toEqual({ route: null, messageId: id });
    expect(pushTarget({ link: 42 })).toEqual({ route: null, messageId: null });
  });
});

describe('EduConnect AI sources (S-96)', () => {
  it('opens the app screen for each guide link, else the web portal', () => {
    const inApp: Record<string, string> = {
      '/': '/',
      '/attendance': '/attendance',
      '/results': '/results',
      '/fees': '/fees',
      '/inbox': '/inbox',
      '/notices': '/notices',
      '/events': '/events',
      '/forms': '/forms',
      '/account': '/settings',
      '/profile': '/settings',
    };
    for (const [link, route] of Object.entries(inApp)) expect(appRouteFor(link)).toBe(route);
    // Web-only screens (A-184, S-57) open in the browser.
    for (const link of ['/documents', '/queries', '/messages']) {
      expect(appRouteFor(link)).toBeNull();
    }
  });
});
