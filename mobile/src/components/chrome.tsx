/**
 * The bars around every page after sign-in, as on the website: the brand, bell and account
 * menu above; the main sections and "More" below. They stay in place while pages change.
 */
import { STRINGS } from '@educonnect/api-client';
import { shadows } from '@educonnect/ui/tokens';
import { router, usePathname, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/lib/auth';
import { openPortal } from '@/lib/portal';
import { tabOf, type TabName } from '@/lib/tabs';
import { FONT, useTheme, type ThemePreference } from '@/lib/theme';
import { useUnreadCount } from '@/screens/inbox';
import { Icon, type IconName } from './Icon';
import { Avatar, IconButton, T, alpha, wash } from './ui';

export const TOP_BAR = 64;
export const BOTTOM_BAR = 64;

const t = STRINGS.nav;

/** The orange cap and the name. */
export function Brand({ caption }: { caption?: string }) {
  const { c, radius } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 }}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          width: 40,
          height: 40,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.control,
          backgroundColor: c.accent.base,
          backgroundImage: `linear-gradient(to bottom right, ${c.accent.base}, ${c.accent.strong})`,
          boxShadow: shadows.card,
        }}
      >
        <Icon name="graduation-cap" size={22} color="#25243a" />
      </View>
      <View style={{ flexShrink: 1 }}>
        <T
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={{ fontSize: 16, lineHeight: 20, fontWeight: '600', letterSpacing: -0.4 }}
        >
          EduConnect
        </T>
        {caption ? (
          <T variant="small" numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ marginTop: 2 }}>
            {caption}
          </T>
        ) : null}
      </View>
    </View>
  );
}

/** A red number on the corner of an icon. */
function Count({ value, style }: { value: number; style?: object }) {
  const { c } = useTheme();
  if (!value) return null;
  return (
    <View style={[styles.count, { backgroundColor: c['danger-solid'] }, style]}>
      <Text allowFontScaling={false} style={styles.countText}>
        {value > 99 ? '99+' : value}
      </Text>
    </View>
  );
}

export function TopBar() {
  const { c } = useTheme();
  const { user, role } = useAuth();
  const insets = useSafeAreaInsets();
  const unread = useUnreadCount().data ?? 0;
  const [menu, setMenu] = useState(false);
  if (!user) return null;
  return (
    <View
      style={{
        paddingTop: insets.top,
        backgroundColor: c.canvas,
        borderBottomWidth: 1,
        borderBottomColor: alpha(c.line, 0.6),
      }}
    >
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="EduConnect home"
          onPress={() => router.dismissTo('/')}
          style={{ flex: 1, minWidth: 0, justifyContent: 'center', minHeight: 44 }}
        >
          <Brand caption={role === 'family' ? 'Parents & Students' : undefined} />
        </Pressable>
        {user.limited ? null : (
          <IconButton
            icon="bell"
            label={t.notifications(unread)}
            onPress={() => router.dismissTo('/inbox')}
          >
            <Count value={unread} style={{ position: 'absolute', top: 1, left: 27 }} />
          </IconButton>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Account menu, ${user.full_name}`}
          accessibilityState={{ expanded: menu }}
          onPress={() => setMenu(true)}
          style={({ pressed }) => [styles.account, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Avatar name={user.full_name} size={32} />
          <Icon name="chevron-down" size={16} color={c['ink-muted']} />
        </Pressable>
      </View>
      <UserMenu open={menu} onClose={() => setMenu(false)} />
    </View>
  );
}

/** A panel floating over the page, closed by a tap beside it or the Back button. */
function Popover({
  open,
  label,
  onClose,
  place,
  children,
}: {
  open: boolean;
  label: string;
  onClose(): void;
  place: { top?: number; bottom?: number; left?: number; right?: number; width?: number };
  children: ReactNode;
}) {
  const { c, radius, reduceMotion } = useTheme();
  const { height } = useWindowDimensions();
  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={onClose}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Close ${label}`}
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <View
        accessibilityLabel={label}
        accessibilityViewIsModal
        style={[
          {
            position: 'absolute',
            maxHeight: height - 160,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: alpha(c.line, 0.7),
            borderRadius: radius.card,
            backgroundColor: c.surface,
            boxShadow: shadows.overlay,
          },
          place,
        ]}
      >
        <ScrollView style={{ flexGrow: 0 }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}

const THEMES: { value: ThemePreference; label: string; icon: IconName }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'system', label: 'Device', icon: 'monitor' },
];

/** Light, dark, or the same as the phone. */
export function ThemeChooser({ hideLabel }: { hideLabel?: boolean }) {
  const { c, radius, preference, setPreference } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Theme" style={{ gap: 8 }}>
      {hideLabel ? null : (
        <T variant="small" style={{ fontWeight: '500' }}>
          Theme
        </T>
      )}
      <View
        style={{
          flexDirection: 'row',
          gap: 4,
          padding: 4,
          borderRadius: radius.control,
          backgroundColor: c.subtle,
        }}
      >
        {THEMES.map(({ value, label, icon }) => {
          const on = value === preference;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked: on }}
              onPress={() => setPreference(value)}
              style={[
                styles.theme,
                // On the settings page there is room for the word beside the picture.
                hideLabel ? { flexDirection: 'row', gap: 6 } : null,
                on ? { backgroundColor: c.surface, boxShadow: shadows.card } : null,
              ]}
            >
              <Icon name={icon} size={16} color={on ? c.ink : c['ink-muted']} />
              <T
                variant="small"
                color={on ? c.ink : c['ink-muted']}
                maxFontSizeMultiplier={1.3}
                style={{ fontWeight: '500' }}
              >
                {label}
              </T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function UserMenu({ open, onClose }: { open: boolean; onClose(): void }) {
  const { c } = useTheme();
  const { user, signOut } = useAuth();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [leaving, setLeaving] = useState(false);
  if (!user) return null;
  const row = (
    icon: IconName,
    label: string,
    onPress: () => void,
    options?: { busy?: boolean },
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: options?.busy }}
      disabled={options?.busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuRow,
        { backgroundColor: pressed ? c.subtle : 'transparent' },
      ]}
    >
      {options?.busy ? (
        <ActivityIndicator size="small" color={c['ink-muted']} />
      ) : (
        <Icon name={icon} size={16} color={c['ink-muted']} />
      )}
      <T variant="label">{label}</T>
    </Pressable>
  );
  return (
    <Popover
      open={open}
      label="account menu"
      onClose={onClose}
      place={{ top: insets.top + 58, right: 12, width: Math.min(288, width - 24) }}
    >
      <View
        style={[
          { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
          wash(c.accent.soft, c.surface, c.brand[50]),
        ]}
      >
        <Avatar name={user.full_name} size={40} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T variant="strong" numberOfLines={1}>
            {user.full_name}
          </T>
          <T variant="small" numberOfLines={1}>
            {user.email}
          </T>
          {user.institution ? (
            <T variant="small" numberOfLines={1}>
              {user.institution.name}
            </T>
          ) : null}
        </View>
      </View>
      <View
        style={{
          padding: 12,
          borderTopWidth: 1,
          borderBottomWidth: 1,
          borderColor: alpha(c.line, 0.7),
        }}
      >
        <ThemeChooser />
      </View>
      <View style={{ padding: 6 }}>
        {row('user-round', 'Account and security', () => {
          onClose();
          router.navigate('/settings');
        })}
        {row(
          'log-out',
          'Sign out',
          () => {
            setLeaving(true);
            void signOut('local').finally(() => {
              setLeaving(false);
              onClose();
            });
          },
          { busy: leaving },
        )}
      </View>
    </Popover>
  );
}

interface MenuItem {
  label: string;
  icon: IconName;
  href?: Href;
  /** A page the app does not have: opens on the web portal. */
  web?: string;
}

function useMenu(): MenuItem[] {
  const { user, role } = useAuth();
  const settings: MenuItem = { label: t.settings, icon: 'settings', href: '/settings' };
  if (!user || user.limited) return [settings];
  const notices: MenuItem = { label: t.notices, icon: 'megaphone', href: '/notices' };
  const events: MenuItem = { label: t.events, icon: 'calendar-days', href: '/events' };
  if (role !== 'family') return [notices, events, settings];
  return [
    notices,
    events,
    { label: t.forms, icon: 'clipboard-list', href: '/forms' },
    { label: t.documents, icon: 'folder-open', web: '/documents' },
    { label: t.askOffice, icon: 'message-square', web: '/queries' },
    { label: t.myDetails, icon: 'user-round', web: '/profile' },
    ...(user.role === 'STUDENT'
      ? [{ label: t.ai, icon: 'sparkles' as const, href: '/ai' as const }]
      : []),
    settings,
    { label: t.messageSettings, icon: 'bell-ring', web: '/messages' },
    { label: t.serviceStatus, icon: 'activity', web: '/status' },
  ];
}

const TABS: Record<Exclude<TabName, 'more'>, { label: string; icon: IconName; href: Href }> = {
  home: { label: t.home, icon: 'house', href: '/' },
  attendance: { label: t.attendance, icon: 'calendar-check', href: '/attendance' },
  results: { label: t.results, icon: 'award', href: '/results' },
  fees: { label: t.fees, icon: 'wallet', href: '/fees' },
  inbox: { label: t.inbox, icon: 'inbox', href: '/inbox' },
};

function Tab({
  label,
  icon,
  on,
  badge = 0,
  expanded,
  onPress,
}: {
  label: string;
  icon: IconName;
  on: boolean;
  badge?: number;
  expanded?: boolean;
  onPress(): void;
}) {
  const { c } = useTheme();
  const colour = on ? c.brand[800] : c['ink-muted'];
  return (
    <Pressable
      accessibilityRole={expanded === undefined ? 'tab' : 'button'}
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      accessibilityState={{ selected: on, expanded }}
      onPress={onPress}
      style={styles.tab}
    >
      {/* A new view per state: Android loses the round corners when a clear background gets a colour. */}
      <View
        key={on ? 'on' : 'off'}
        style={[styles.tabIcon, { backgroundColor: on ? c.brand[50] : 'transparent' }]}
      >
        <Icon name={icon} size={20} color={colour} />
        <Count value={badge} style={{ position: 'absolute', top: -4, left: 28 }} />
      </View>
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        style={[styles.tabLabel, { color: colour, fontWeight: on ? '600' : '500' }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function BottomBar() {
  const { c, radius } = useTheme();
  const { user, role } = useAuth();
  const insets = useSafeAreaInsets();
  const active = tabOf(usePathname());
  const unread = useUnreadCount().data ?? 0;
  const [more, setMore] = useState(false);
  const pathname = usePathname();
  const menu = useMenu();
  const names: Exclude<TabName, 'more'>[] = user?.limited
    ? ['home', 'inbox']
    : role === 'family'
      ? ['home', 'attendance', 'results', 'fees', 'inbox']
      : ['home', 'attendance', 'inbox'];
  const pairs = Array.from({ length: Math.ceil(menu.length / 2) }, (_, i) =>
    menu.slice(i * 2, i * 2 + 2),
  );
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        paddingBottom: insets.bottom,
        backgroundColor: c.surface,
        borderTopWidth: 1,
        borderTopColor: alpha(c.line, 0.7),
      }}
    >
      {names.map((name) => (
        <Tab
          key={name}
          label={TABS[name].label}
          icon={TABS[name].icon}
          on={!more && active === name}
          badge={name === 'inbox' ? unread : 0}
          onPress={() => router.dismissTo(TABS[name].href)}
        />
      ))}
      <Tab
        label={t.more}
        icon={more ? 'x' : 'menu'}
        on={more || active === 'more'}
        expanded={more}
        onPress={() => setMore(true)}
      />
      <Popover
        open={more}
        label="menu"
        onClose={() => setMore(false)}
        place={{ left: 12, right: 12, bottom: insets.bottom + BOTTOM_BAR + 12 }}
      >
        <View style={{ padding: 12, gap: 4 }}>
          {pairs.map((pair, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 4 }}>
              {pair.map((item) => {
                const on = item.href !== undefined && pathname.startsWith(String(item.href));
                return (
                  <Pressable
                    key={item.label}
                    accessibilityRole="link"
                    accessibilityLabel={item.label}
                    accessibilityHint={item.web ? 'Opens the web portal' : undefined}
                    accessibilityState={{ selected: on }}
                    onPress={() => {
                      setMore(false);
                      if (item.web) openPortal(item.web);
                      else if (item.href) router.navigate(item.href);
                    }}
                    style={({ pressed }) => [
                      styles.menuItem,
                      {
                        borderRadius: radius.control,
                        backgroundColor: on ? c.brand[50] : pressed ? c.subtle : 'transparent',
                      },
                    ]}
                  >
                    <Icon name={item.icon} size={20} color={c.brand[700]} />
                    <T
                      variant="label"
                      color={on ? c.brand[800] : c.ink}
                      style={{ flexShrink: 1, fontWeight: on ? '600' : '500' }}
                    >
                      {item.label}
                    </T>
                    {item.web ? (
                      <Icon name="external-link" size={12} color={c['ink-faint']} />
                    ) : null}
                  </Pressable>
                );
              })}
              {pair.length === 1 ? <View style={{ flex: 1 }} /> : null}
            </View>
          ))}
        </View>
      </Popover>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    height: TOP_BAR,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 12,
  },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 6,
  },
  count: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: {
    fontFamily: FONT,
    color: '#ffffff',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
  },
  theme: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: 8,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    height: BOTTOM_BAR,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  tabIcon: {
    width: 48,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: { fontFamily: FONT, fontSize: 11, lineHeight: 14, letterSpacing: -0.3 },
  menuItem: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
});
