import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { useUnreadCount } from '@/screens/shared';

type Icon = ComponentProps<typeof Ionicons>['name'];
const icon = (name: Icon) =>
  function TabBarIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} size={size} color={color as string} />;
  };

/** One tab bar; families and teachers see different tabs (ADR-052). */
export default function TabsLayout() {
  const { role } = useAuth();
  const { c } = useTheme();
  const unread = useUnreadCount().data ?? 0;
  const family = role === 'family';
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.brand[700],
        tabBarInactiveTintColor: c['ink-muted'],
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.line },
        tabBarLabelStyle: { fontSize: 11 },
        tabBarAllowFontScaling: false,
        tabBarBadgeStyle: { backgroundColor: c['danger-solid'], color: '#ffffff' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home-outline') }} />
      <Tabs.Screen
        name="attendance"
        options={{ title: 'Attendance', tabBarIcon: icon('calendar-outline') }}
      />
      <Tabs.Screen
        name="results"
        options={{
          title: 'Results',
          tabBarIcon: icon('ribbon-outline'),
          href: family ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="fees"
        options={{
          title: 'Fees',
          tabBarIcon: icon('wallet-outline'),
          href: family ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: 'Inbox',
          tabBarIcon: icon('mail-outline'),
          tabBarBadge: unread ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarAccessibilityLabel: unread ? `Inbox, ${unread} unread` : 'Inbox',
        }}
      />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('menu-outline') }} />
    </Tabs>
  );
}
