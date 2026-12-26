import { Tabs } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';

/**
 * The main sections, each kept as it was while another is open. Families and teachers see
 * different ones (ADR-052). The bar that switches between them is drawn around every page
 * (components/chrome.tsx, from app/_layout.tsx), so the router draws none here.
 */
export default function TabsLayout() {
  const { role } = useAuth();
  const { c } = useTheme();
  return (
    <Tabs
      tabBar={() => null}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.canvas } }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="attendance" options={{ title: 'Attendance' }} />
      <Tabs.Screen name="inbox" options={{ title: 'Inbox' }} />
      <Tabs.Protected guard={role === 'family'}>
        <Tabs.Screen name="results" options={{ title: 'Results' }} />
        <Tabs.Screen name="fees" options={{ title: 'Fees' }} />
      </Tabs.Protected>
    </Tabs>
  );
}
