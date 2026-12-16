import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/ui';
import { AuthProvider, useAuth } from '@/lib/auth';
import { useNotificationRouting } from '@/lib/notificationRouting';
import { StudentProvider } from '@/lib/student';
import { ThemeProvider, useTheme } from '@/lib/theme';
import { ApiClientError } from '@educonnect/api-client';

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
  const { ready, user, role } = useAuth();
  // EduConnect AI is for students (A-208); the server checks this too.
  const isStudent = user?.role === 'STUDENT' && !user.limited;
  const { c, dark } = useTheme();
  useNotificationRouting(Boolean(user));
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(c.canvas).catch(() => undefined);
  }, [c.canvas]);
  if (!ready) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: c.canvas,
        }}
      >
        <ActivityIndicator color={c.primary} accessibilityLabel="Starting EduConnect" />
      </View>
    );
  }
  const screen = {
    headerStyle: { backgroundColor: c.surface },
    headerTintColor: c.ink,
    headerTitleStyle: { color: c.ink },
    contentStyle: { backgroundColor: c.canvas },
    headerBackButtonDisplayMode: 'minimal' as const,
  };
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack screenOptions={screen}>
        <Stack.Protected guard={role === null}>
          <Stack.Screen name="(auth)/welcome" options={{ headerShown: false }} />
          <Stack.Screen name="(auth)/sign-in" options={{ title: '' }} />
          <Stack.Screen name="(auth)/forgot-password" options={{ title: 'Reset password' }} />
          <Stack.Screen name="(auth)/sign-up" options={{ title: '' }} />
        </Stack.Protected>
        <Stack.Protected guard={role !== null}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Home' }} />
        </Stack.Protected>
        <Stack.Protected guard={role === 'family'}>
          <Stack.Screen name="fees" options={{ title: 'Fees' }} />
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
          <Stack.Screen name="password" options={{ title: 'Change password' }} />
          <Stack.Screen name="sessions" options={{ title: 'Signed-in devices' }} />
        </Stack.Protected>
      </Stack>
    </>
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
