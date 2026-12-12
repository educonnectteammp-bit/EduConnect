/**
 * What the Settings screen says about push on this phone (pure, unit-tested).
 * Push is never shown as working unless it really can be: a build without an Expo
 * project id and Firebase file says so instead of offering a switch (ADR-053).
 */
export type PushState =
  'unsupported' | 'not_configured' | 'server_disabled' | 'denied' | 'off' | 'on' | 'error';

export interface PushInputs {
  isDevice: boolean;
  configured: boolean;
  serverEnabled: boolean | null;
  permission: 'granted' | 'denied' | 'undetermined';
  optedOut: boolean;
  registered: boolean;
  failed?: boolean;
}

export interface PushStatus {
  state: PushState;
  title: string;
  detail: string;
  /** Whether the on/off switch may be shown. */
  canToggle: boolean;
}

export function pushStatus(i: PushInputs): PushStatus {
  if (!i.isDevice) {
    return {
      state: 'unsupported',
      title: 'Not available here',
      detail: 'Push notifications need a real phone; emulators and the web cannot receive them.',
      canToggle: false,
    };
  }
  if (!i.configured) {
    return {
      state: 'not_configured',
      title: 'Push notifications are not set up for this build',
      detail:
        'This copy of the app was built without an Expo project and Firebase configuration. ' +
        'Messages still arrive in the Inbox, by email and on WhatsApp.',
      canToggle: false,
    };
  }
  if (i.serverEnabled === false) {
    return {
      state: 'server_disabled',
      title: 'Push notifications are switched off by the college',
      detail: 'Messages still arrive in the Inbox.',
      canToggle: false,
    };
  }
  if (i.optedOut) {
    return {
      state: 'off',
      title: 'Off on this phone',
      detail: 'Turn on to get a notification when a new message arrives.',
      canToggle: true,
    };
  }
  if (i.permission === 'denied') {
    return {
      state: 'denied',
      title: 'Blocked in phone settings',
      detail: 'Allow notifications for EduConnect in your phone settings, then come back.',
      canToggle: false,
    };
  }
  if (i.failed) {
    return {
      state: 'error',
      title: 'Could not register this phone',
      detail: 'Check your connection and try again.',
      canToggle: true,
    };
  }
  if (i.registered && i.permission === 'granted') {
    return {
      state: 'on',
      title: 'On for this phone',
      detail: 'You get a notification for every new Inbox message. Quiet hours delay routine ones.',
      canToggle: true,
    };
  }
  return {
    state: 'off',
    title: 'Not turned on yet',
    detail: 'Turn on to get a notification when a new message arrives.',
    canToggle: true,
  };
}
