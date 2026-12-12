import { describe, expect, it } from 'vitest';
import { appRouteFor, messageIdFrom } from './links';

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
    expect(appRouteFor('/queries/9')).toBeNull();
    expect(appRouteFor('/feesx')).toBeNull();
    expect(appRouteFor(null)).toBeNull();
  });
});
