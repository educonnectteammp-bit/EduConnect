import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NavigationBar } from 'expo-navigation-bar';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BottomBar, TopBar } from '@/components/chrome';
import { Splash } from '@/components/Splash';
import { ToastProvider } from '@/components/ui';
import { AuthProvider, useAuth } from '@/lib/auth';
import { useNotificationRouting } from '@/lib/notificationRouting';
import { StudentProvider } from '@/lib/student';
import { ThemeProvider, useTheme } from '@/lib/theme';
import { ApiClientError } from '@educonnect/api-client';

/**
 * Signed out, the app opens on the role cards. Without this the router takes the first
 * page it may show, which is a sign-in page with no role chosen.
 */
export const unstable_settings = { anchor: '(auth)/welcome' };

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (count, error) =>
          !(error instanceof ApiClientError && error.status >= 400 && error.status < 500) &&
          count < 2,
      },
    },
  });
}

function Navigator() {
  const { start, user, role } = useAuth();
  // EduConnect AI is for students (A-208); the server checks this too.
  const isStudent = user?.role === 'STUDENT' && !user.limited;
  const { c, dark } = useTheme();
  useNotificationRouting(Boolean(user));
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(c.canvas).catch(() => undefined);
  }, [c.canvas]);
  // The splash covers this until the session check has its answer.
  if (start !== 'ready') return <View style={{ flex: 1, backgroundColor: c.canvas }} />;
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <NavigationBar style={dark ? 'light' : 'dark'} />
      {role ? <TopBar /> : null}
      <View style={{ flex: 1 }}>
        {/* The bars above and below are the app's own, as on the website. */}
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.canvas } }}>
          <Stack.Protected guard={role === null}>
            <Stack.Screen name="(auth)/welcome" options={{ title: 'Welcome' }} />
            <Stack.Screen name="(auth)/sign-in" options={{ title: 'Log in' }} />
            <Stack.Screen name="(auth)/forgot-password" options={{ title: 'Reset password' }} />
            <Stack.Screen name="(auth)/sign-up" options={{ title: 'Create account' }} />
          </Stack.Protected>
          <Stack.Protected guard={role !== null}>
            <Stack.Screen name="(tabs)" options={{ title: 'Home' }} />
          </Stack.Protected>
          <Stack.Protected guard={role === 'family'}>
            <Stack.Screen name="forms" options={{ title: 'Forms' }} />
            <Stack.Screen name="result/[student]/[exam]" options={{ title: 'Result' }} />
            <Stack.Screen name="receipt/[id]" options={{ title: 'Receipt' }} />
          </Stack.Protected>
          <Stack.Protected guard={isStudent}>
            <Stack.Screen name="ai" options={{ title: 'EduConnect AI' }} />
          </Stack.Protected>
          <Stack.Protected guard={role !== null}>
            <Stack.Screen name="inbox/[id]" options={{ title: 'Message' }} />
            <Stack.Screen name="notices/index" options={{ title: 'Notices' }} />
            <Stack.Screen name="events" options={{ title: 'Events' }} />
            <Stack.Screen name="notices/[id]" options={{ title: 'Notice' }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          </Stack.Protected>
        </Stack>
      </View>
      {role ? <BottomBar /> : null}
    </View>
  );
}

export default function RootLayout() {
  const [queryClient] = useState(makeQueryClient);
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <ToastProvider>
            <AuthProvider>
              <StudentGate>
                <Navigator />
              </StudentGate>
              <Splash />
            </AuthProvider>
          </ToastProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

/** Families get the student context; other roles do not call the portal API. */
function StudentGate({ children }: { children: React.ReactNode }) {
  const { role } = useAuth();
  return role === 'family' ? <StudentProvider>{children}</StudentProvider> : <>{children}</>;
}
