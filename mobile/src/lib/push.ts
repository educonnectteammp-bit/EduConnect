/**
 * Expo push registration (ADR-053): ask permission, get the Expo push token for this
 * project, register it with the API (mobile sessions only), and remove it on sign-out
 * or when switched off. The token is kept in secure storage so it can be removed later.
 */
import type { ApiClient } from '@educonnect/api-client';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { config } from './config';

const TOKEN_KEY = 'educonnect.push.token';
const OPT_OUT_KEY = 'educonnect.push.off';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function optedOut(): Promise<boolean> {
  return (await SecureStore.getItemAsync(OPT_OUT_KEY)) === '1';
}

export async function registeredToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function permission(): Promise<'granted' | 'denied' | 'undetermined'> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
}

export function supported(): boolean {
  return Device.isDevice && config.pushConfigured && Boolean(config.projectId);
}

/**
 * Registers this phone. With ask=false (app start) it never shows the permission
 * prompt; it only refreshes an existing registration. Returns whether push is on.
 */
export async function register(api: ApiClient, { ask }: { ask: boolean }): Promise<boolean> {
  if (!supported() || (await optedOut())) return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'EduConnect messages',
      importance: AndroidImportance.HIGH,
      lightColor: '#75281f',
    });
  }
  let status = await permission();
  if (status !== 'granted' && ask) {
    status =
      (await Notifications.requestPermissionsAsync()).status === 'granted' ? 'granted' : 'denied';
  }
  if (status !== 'granted') return false;
  const { data: token } = await Notifications.getExpoPushTokenAsync({
    projectId: config.projectId ?? undefined,
  });
  await api.notifications.registerPushDevice({
    token,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    device_name: Device.modelName ?? null,
    app_version: Application.nativeApplicationVersion ?? null,
  });
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  return true;
}

/** Removes this phone's token from the account (sign-out or switched off). */
export async function unregister(
  api: ApiClient,
  reason: 'signed_out' | 'switched_off',
): Promise<void> {
  const token = await registeredToken();
  if (!token) return;
  try {
    await api.notifications.removePushDevice(
      token,
      reason === 'signed_out' ? 'signed_out' : undefined,
    );
  } finally {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  }
}

export async function setOptedOut(api: ApiClient, off: boolean): Promise<boolean> {
  if (off) {
    await SecureStore.setItemAsync(OPT_OUT_KEY, '1');
    await unregister(api, 'switched_off');
    return false;
  }
  await SecureStore.deleteItemAsync(OPT_OUT_KEY);
  return register(api, { ask: true });
}
