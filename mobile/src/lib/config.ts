import Constants from 'expo-constants';

type Extra = {
  apiBaseUrl?: string;
  portalUrl?: string;
  pushConfigured?: boolean;
  eas?: { projectId?: string };
};

const extra = (Constants.expoConfig?.extra ?? {}) as Extra;

export const config = {
  apiBaseUrl: (extra.apiBaseUrl ?? 'http://localhost:5056').replace(/\/+$/, ''),
  portalUrl: (extra.portalUrl ?? 'http://localhost:4174').replace(/\/+$/, ''),
  /** The Expo project id push tokens belong to; absent in builds without push. */
  projectId: extra.eas?.projectId ?? null,
  /** True only when the build has both the project id and the Firebase file. */
  pushConfigured: Boolean(extra.pushConfigured && extra.eas?.projectId),
};
