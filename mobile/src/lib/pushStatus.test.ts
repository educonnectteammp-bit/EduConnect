import { describe, expect, it } from 'vitest';
import { pushStatus, type PushInputs } from './pushStatus';

const base: PushInputs = {
  isDevice: true,
  configured: true,
  serverEnabled: true,
  permission: 'granted',
  optedOut: false,
  registered: true,
};

describe('push status shown in Settings', () => {
  it('says push is not set up when the build lacks the Expo project and Firebase file', () => {
    const s = pushStatus({ ...base, configured: false });
    expect(s.state).toBe('not_configured');
    expect(s.title).toBe('Push notifications are not set up for this build');
    expect(s.canToggle).toBe(false);
  });

  it('offers no switch on an emulator or when the college switched push off', () => {
    expect(pushStatus({ ...base, isDevice: false }).canToggle).toBe(false);
    expect(pushStatus({ ...base, serverEnabled: false }).state).toBe('server_disabled');
  });

  it('is on only when registered with permission', () => {
    expect(pushStatus(base).state).toBe('on');
    expect(pushStatus({ ...base, registered: false }).state).toBe('off');
    expect(pushStatus({ ...base, permission: 'denied' }).state).toBe('denied');
    expect(pushStatus({ ...base, permission: 'denied' }).canToggle).toBe(false);
  });

  it('respects the person switching it off, and reports failures', () => {
    expect(pushStatus({ ...base, optedOut: true })).toMatchObject({
      state: 'off',
      canToggle: true,
    });
    expect(pushStatus({ ...base, registered: false, failed: true }).state).toBe('error');
  });
});
