/**
 * The mobile design system: the website's parts (packages/ui) at phone width, from the same
 * tokens: cream pages, white cards, peach and lavender accents, WCAG AA text, light and dark.
 * Touch targets reach at least 44 dp, text follows the phone's font size, and animation runs
 * only when reduced motion is off. The bars around every page are in chrome.tsx, the rings
 * and meters in charts.tsx.
 */
import { router, type Href } from 'expo-router';
import {
  Children,
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { shadows } from '@educonnect/ui/tokens';
import { useAuth } from '@/lib/auth';
import { FONT, useTheme, type Palette } from '@/lib/theme';
import { Icon, type IconName } from './Icon';

export type { IconName };
export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand' | 'accent';

export function toneColors(c: Palette, tone: Tone): { fg: string; bg: string } {
  switch (tone) {
    case 'success':
      return { fg: c.success, bg: c['success-soft'] };
    case 'warning':
      return { fg: c.warning, bg: c['warning-soft'] };
    case 'danger':
      return { fg: c.danger, bg: c['danger-soft'] };
    case 'info':
      return { fg: c.info, bg: c['info-soft'] };
    case 'brand':
      return { fg: c.brand[700], bg: c.brand[50] };
    case 'accent':
      return { fg: c.accent.ink, bg: c.accent.soft };
    default:
      return { fg: c['ink-muted'], bg: c.subtle };
  }
}

/** A token colour, partly see-through: `alpha(c.line, 0.7)` is the website's `line/70`. */
export function alpha(hex: string, opacity: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
}

/** The peach to lavender wash behind page heroes and highlighted cards. */
export function wash(from: string, middle: string, to: string): ViewStyle {
  return {
    backgroundColor: middle,
    backgroundImage: `linear-gradient(120deg, ${from}, ${middle}, ${to})`,
  };
}

// ------------------------------------------------------------------ text

type Variant = 'title' | 'heading' | 'strong' | 'body' | 'muted' | 'small' | 'label' | 'number';

const variants: Record<Variant, TextStyle> = {
  title: { fontSize: 24, lineHeight: 32, fontWeight: '600', letterSpacing: -0.6 },
  heading: { fontSize: 17, lineHeight: 24, fontWeight: '600', letterSpacing: -0.2 },
  strong: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  body: { fontSize: 14, lineHeight: 20 },
  muted: { fontSize: 14, lineHeight: 20 },
  small: { fontSize: 12, lineHeight: 16 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  number: {
    fontSize: 22,
    lineHeight: 30,
    fontWeight: '600',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
};

export function T({
  variant = 'body',
  color,
  style,
  children,
  ...rest
}: {
  variant?: Variant;
  color?: string;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
} & Omit<ComponentProps<typeof Text>, 'style'>) {
  const { c } = useTheme();
  const fallback = variant === 'muted' || variant === 'small' ? c['ink-muted'] : c.ink;
  return (
    <Text
      maxFontSizeMultiplier={1.8}
      {...rest}
      accessibilityRole={
        variant === 'title' || variant === 'heading' ? 'header' : rest.accessibilityRole
      }
      style={[styles.font, variants[variant], { color: color ?? fallback }, style]}
    >
      {children}
    </Text>
  );
}

// ------------------------------------------------------------------ pages

/**
 * Android draws apps edge to edge, so the window no longer shrinks for the keyboard and
 * the lower fields of a form stay hidden under it. While the keyboard is open, leave
 * room under the content and scroll the focused field into view. (iOS uses
 * KeyboardAvoidingView in the form screens.)
 */
function useAndroidKeyboardRoom(
  scrollRef: RefObject<ScrollViewInstance | null>,
  offset: RefObject<number>,
): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      const keyboardHeight = event.endCoordinates.height;
      setHeight(keyboardHeight);
      const input = TextInput.State.currentlyFocusedInput();
      if (!input) return;
      // After the padding is laid out, lift the focused field above the keyboard.
      setTimeout(() => {
        input.measureInWindow((_x, y, _w, h) => {
          const visibleBottom = Dimensions.get('window').height - keyboardHeight - 24;
          const overlap = y + h - visibleBottom;
          if (overlap > 0) {
            scrollRef.current?.scrollTo({ y: offset.current + overlap, animated: true });
          }
        });
      }, 50);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [scrollRef, offset]);
  return height;
}

function Scroller({
  children,
  refreshing,
  onRefresh,
  style,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const keyboardHeight = useAndroidKeyboardRoom(scrollRef, offset);
  return (
    <ScrollView
      ref={scrollRef}
      onScroll={(event) => {
        offset.current = event.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={16}
      contentContainerStyle={[
        style,
        keyboardHeight ? { paddingBottom: keyboardHeight + 32 } : null,
      ]}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={Boolean(refreshing)}
            onRefresh={onRefresh}
            tintColor={c.brand[600]}
            colors={[c.primary]}
          />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  );
}

/** A screen before sign-in: no bars, cream fading into lavender. */
export function Screen({
  children,
  edges = ['top'],
  gradient,
  centred,
}: {
  children: ReactNode;
  edges?: ('top' | 'bottom')[];
  gradient?: boolean;
  /** Short content sits in the middle of the screen. */
  centred?: boolean;
}) {
  const { c } = useTheme();
  return (
    <View
      style={[
        { flex: 1, backgroundColor: c.canvas },
        gradient
          ? {
              backgroundImage: `linear-gradient(to bottom right, ${c.canvas}, ${c.canvas} 50%, ${c.brand[50]})`,
            }
          : null,
      ]}
    >
      <SafeAreaView edges={edges} style={{ flex: 1 }}>
        <Scroller style={[styles.screen, centred ? styles.centred : null]}>{children}</Scroller>
      </SafeAreaView>
    </View>
  );
}

export interface Crumb {
  label: string;
  href?: Href;
}

/** Where this page is, as on the website; every step but the last goes there. */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  const { c } = useTheme();
  return (
    <View accessibilityLabel="Breadcrumb" style={styles.crumbs}>
      {items.map((item, i) => {
        const last = i === items.length - 1;
        return (
          <Fragment key={`${item.label}-${i}`}>
            {i > 0 ? <Icon name="chevron-right" size={14} color={c['ink-faint']} /> : null}
            {item.href && !last ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={item.label}
                hitSlop={{ top: 14, bottom: 14, left: 6, right: 6 }}
                onPress={() => router.dismissTo(item.href!)}
              >
                <T variant="small">{item.label}</T>
              </Pressable>
            ) : (
              <T
                variant="small"
                color={last ? c.ink : undefined}
                numberOfLines={1}
                style={last ? { fontWeight: '500', flexShrink: 1 } : null}
              >
                {item.label}
              </T>
            )}
          </Fragment>
        );
      })}
    </View>
  );
}

/**
 * A page after sign-in, between the bars of chrome.tsx: breadcrumbs, the title, then the
 * content in steps of 24 dp. `hero` draws the title on the peach to lavender card.
 */
export function Page({
  crumbs,
  title,
  description,
  leading,
  actions,
  hero,
  extra,
  children,
  refreshing,
  onRefresh,
}: {
  /** The steps after "Home". Leave out on Home itself; null shows no breadcrumbs. */
  crumbs?: Crumb[] | null;
  title: string;
  description?: string;
  leading?: ReactNode;
  actions?: ReactNode;
  hero?: boolean;
  /** Chips under the description. */
  extra?: ReactNode;
  children?: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const { c, radius } = useTheme();
  const { width } = useWindowDimensions();
  const { role } = useAuth();
  const teacher = role === 'teacher';
  const home: Crumb = { label: teacher ? 'Dashboard' : 'Home', href: '/' };
  const trail = crumbs ? [home, ...crumbs] : teacher && crumbs !== null ? [home] : null;
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Scroller refreshing={refreshing} onRefresh={onRefresh} style={styles.page}>
        <View style={{ gap: 12 }}>
          {trail ? <Breadcrumbs items={trail} /> : null}
          <View
            style={[
              { gap: 16 },
              hero
                ? [
                    styles.hero,
                    wash(c.accent.soft, c.surface, c.brand[50]),
                    { borderColor: alpha(c.line, 0.7), borderRadius: radius.card },
                  ]
                : null,
            ]}
          >
            <View
              style={{
                // On the narrowest phones the picture goes above, so a long surname stays whole.
                flexDirection: width < 384 && leading ? 'column' : 'row',
                alignItems: width < 384 && leading ? 'flex-start' : hero ? 'center' : 'flex-start',
                gap: 16,
              }}
            >
              {leading}
              <View style={{ flexShrink: 1, flexGrow: 1, minWidth: 0 }}>
                <T variant="title">{title}</T>
                {description ? (
                  <T variant="muted" style={{ marginTop: 6 }}>
                    {description}
                  </T>
                ) : null}
                {extra}
              </View>
            </View>
            {actions ? <Row style={{ gap: 8 }}>{actions}</Row> : null}
          </View>
        </View>
        {children}
        <T variant="small" color={c['ink-faint']}>
          {teacher
            ? 'EduConnect · Smart College Management'
            : 'EduConnect · Smart College Management and Parent Notification System'}
        </T>
      </Scroller>
    </View>
  );
}

/** Cards one after the other, closer together than the sections of a page. */
export function Cards({ children }: { children: ReactNode }) {
  return <View style={{ gap: 16 }}>{children}</View>;
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

export function Divider() {
  const { c } = useTheme();
  return <View style={{ height: 1, backgroundColor: alpha(c.line, 0.7) }} />;
}

// ------------------------------------------------------------------ cards

/** A decorative icon in a rounded pastel tile. */
export function IconTile({
  icon,
  tone = 'brand',
  size = 40,
  background,
}: {
  icon: IconName;
  tone?: Tone;
  size?: number;
  background?: string;
}) {
  const { c, radius } = useTheme();
  const { fg, bg } = toneColors(c, tone);
  return (
    <View
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          backgroundColor: background ?? bg,
          borderRadius: size > 40 ? radius.tile : radius.control,
        },
      ]}
    >
      <Icon name={icon} size={size > 44 ? 24 : 20} color={fg} />
    </View>
  );
}

/**
 * A white card. With a title it starts with the icon tile, title and description of the
 * website's CardHeader. `flush` leaves out the padding, for rows with lines between them.
 */
export function Card({
  children,
  style,
  title,
  description,
  icon,
  tone = 'brand',
  badge,
  action,
  below,
  flush,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  title?: string;
  description?: string;
  icon?: IconName;
  tone?: Tone;
  /** Right after the title's last word. */
  badge?: ReactNode;
  /** Beside the title: a link or a badge. */
  action?: ReactNode;
  /** Under the title: links and buttons too wide to stand beside it. */
  below?: ReactNode;
  flush?: boolean;
}) {
  const { c, radius } = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: c.surface,
          borderColor: alpha(c.line, 0.7),
          borderRadius: radius.card,
        },
        style,
      ]}
    >
      {title ? (
        <View style={styles.cardHeader}>
          <View
            style={{
              flexDirection: 'row',
              gap: 12,
              alignItems: description ? 'flex-start' : 'center',
            }}
          >
            {icon ? <IconTile icon={icon} tone={tone} /> : null}
            <View style={{ flex: 1, minWidth: 0 }}>
              {badge ? (
                <Row style={{ columnGap: 8, rowGap: 4 }}>
                  <T variant="heading">{title}</T>
                  {badge}
                </Row>
              ) : (
                <T variant="heading">{title}</T>
              )}
              {description ? (
                <T variant="muted" style={{ marginTop: 2 }}>
                  {description}
                </T>
              ) : null}
            </View>
            {action ? <View style={{ alignSelf: 'center', flexShrink: 0 }}>{action}</View> : null}
          </View>
          {below ? <View style={{ marginTop: 8 }}>{below}</View> : null}
        </View>
      ) : null}
      {children ? (
        <View style={flush ? null : [styles.cardBody, title ? null : { paddingTop: 20 }]}>
          {children}
        </View>
      ) : null}
    </View>
  );
}

/** "View all ›" beside a card's title. */
export function CardLink({
  label,
  onPress,
  accessibilityLabel,
  external,
}: {
  label: string;
  onPress(): void;
  accessibilityLabel?: string;
  /** Opens the web portal. */
  external?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={external ? 'Opens the web portal' : undefined}
      onPress={onPress}
      hitSlop={{ left: 8, right: 8, top: 2, bottom: 2 }}
      style={({ pressed }) => [styles.cardLink, { opacity: pressed ? 0.6 : 1 }]}
    >
      <T variant="label" color={c.brand[700]}>
        {label}
      </T>
      <Icon
        name={external ? 'external-link' : 'chevron-right'}
        size={external ? 14 : 16}
        color={c.brand[700]}
      />
    </Pressable>
  );
}

/** Rows of a flush card, with a line between neighbours. */
export function PanelList({
  children,
  label,
  tight,
}: {
  children: ReactNode;
  label?: string;
  /** The rows reach the bottom of the card. */
  tight?: boolean;
}) {
  const { c } = useTheme();
  const rows = Children.toArray(children);
  return (
    <View accessibilityLabel={label} style={{ paddingBottom: tight ? 0 : 8 }}>
      {rows.map((row, i) => (
        <View
          key={i}
          style={i ? { borderTopWidth: 1, borderTopColor: alpha(c.line, 0.7) } : undefined}
        >
          {row}
        </View>
      ))}
    </View>
  );
}

export function PanelRow({
  leading,
  title,
  strong,
  detail,
  badges,
  trailing,
  children,
  onPress,
  external,
  accessibilityLabel,
}: {
  leading?: ReactNode;
  title: string;
  /** Heavier, for what is not read yet. */
  strong?: boolean;
  detail?: string;
  /** Under the text, when they do not fit beside it. */
  badges?: ReactNode;
  trailing?: ReactNode;
  children?: ReactNode;
  onPress?: () => void;
  external?: boolean;
  accessibilityLabel?: string;
}) {
  const { c } = useTheme();
  const content = (
    <>
      {leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <T variant="label" style={strong ? { fontWeight: '600' } : null}>
          {title}
        </T>
        {detail ? (
          <T variant="small" style={{ marginTop: 2 }}>
            {detail}
          </T>
        ) : null}
        {badges ? <Row style={{ gap: 6, marginTop: 6 }}>{badges}</Row> : null}
        {children}
      </View>
      {trailing}
    </>
  );
  if (!onPress) return <View style={styles.panelRow}>{content}</View>;
  return (
    <Pressable
      accessibilityRole={external ? 'link' : 'button'}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={external ? 'Opens the web portal' : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.panelRow,
        pressed ? { backgroundColor: alpha(c.subtle, 0.6) } : null,
      ]}
    >
      {content}
    </Pressable>
  );
}

export function PanelEmpty({ children }: { children: ReactNode }) {
  return (
    <T variant="muted" style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 24 }}>
      {children}
    </T>
  );
}

/** "Showing 20 of 45 lectures" and the button for the next ones, under a list. */
export function ShowMore({
  shown,
  total,
  what,
  busy,
  onPress,
}: {
  shown: number;
  total: number;
  what: string;
  busy?: boolean;
  onPress(): void;
}) {
  const { c } = useTheme();
  return (
    <View style={[styles.showMore, { borderTopColor: alpha(c.line, 0.7) }]}>
      <T variant="muted">
        Showing {shown} of {total} {what}
      </T>
      <Button label="Show more" variant="secondary" size="sm" busy={busy} onPress={onPress} />
    </View>
  );
}

/** One table row as the website shows it on a phone: a heading, then name and value pairs. */
export function RecordRow({
  title,
  detail,
  rows,
  children,
}: {
  title: string;
  /** A second line of the heading. */
  detail?: string;
  rows: { label: string; value: ReactNode }[];
  children?: ReactNode;
}) {
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 12 }}>
      <View>
        <T variant="strong">{title}</T>
        {detail ? <T variant="small">{detail}</T> : null}
      </View>
      {rows.map((row) => (
        <View key={row.label} style={{ flexDirection: 'row', gap: 12 }}>
          <T variant="small" style={{ width: 118, lineHeight: 20 }}>
            {row.label}
          </T>
          <View style={{ flex: 1, minWidth: 0 }}>
            {typeof row.value === 'string' || typeof row.value === 'number' ? (
              <T>{row.value}</T>
            ) : (
              row.value
            )}
          </View>
        </View>
      ))}
      {children}
    </View>
  );
}

/** Label above value, with lines between, as on the website's settings page. */
export function DescriptionList({
  items,
}: {
  /** With `onPress` the value is a link; with `badge` it is drawn as one. */
  items: { label: string; value: string; onPress?: () => void; badge?: Tone }[];
}) {
  const { c } = useTheme();
  return (
    <View>
      {items.map((item, i) => (
        <View
          key={item.label}
          accessible={!item.onPress}
          accessibilityLabel={`${item.label}: ${item.value}`}
          style={[
            { paddingVertical: 10, gap: 4 },
            i ? { borderTopWidth: 1, borderTopColor: alpha(c.line, 0.7) } : null,
          ]}
        >
          <T variant="muted">{item.label}</T>
          {item.badge ? (
            <Row style={{ marginTop: 2 }}>
              <Badge label={item.value} tone={item.badge} />
            </Row>
          ) : item.onPress ? (
            <T
              variant="label"
              color={c.brand[700]}
              accessibilityRole="link"
              onPress={item.onPress}
              style={{ paddingVertical: 4 }}
            >
              {item.value}
            </T>
          ) : (
            <T selectable>{item.value}</T>
          )}
        </View>
      ))}
    </View>
  );
}

// ------------------------------------------------------------------ figures

const WideCard = createContext(false);

/** Figures two by two; the last of an odd number takes the whole row. */
export function StatGrid({ children }: { children: ReactNode }) {
  const { width } = useWindowDimensions();
  const cards = Children.toArray(children);
  const roomy = (width - 32 - 12) / 2 >= 208;
  const rows = Array.from({ length: Math.ceil(cards.length / 2) }, (_, i) =>
    cards.slice(i * 2, i * 2 + 2),
  );
  return (
    <View style={{ gap: 12 }}>
      {rows.map((pair, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 12 }}>
          {pair.map((card, j) => (
            <WideCard.Provider key={j} value={roomy || pair.length === 1}>
              {card}
            </WideCard.Provider>
          ))}
        </View>
      ))}
    </View>
  );
}

/** One figure on a pastel card. */
export function StatCard({
  label,
  value,
  hint,
  problem,
  tone = 'neutral',
  icon,
  onPress,
}: {
  label: string;
  value: string;
  hint?: string;
  /** Says the hint in red: something is late or short. */
  problem?: boolean;
  tone?: Tone;
  icon: IconName;
  onPress?: () => void;
}) {
  const { c, radius } = useTheme();
  const wide = useContext(WideCard);
  const { fg, bg } = toneColors(c, tone);
  const border =
    tone === 'brand'
      ? alpha(c.brand[200], 0.6)
      : tone === 'accent'
        ? alpha(c.accent.line, 0.7)
        : tone === 'neutral'
          ? alpha(c.line, 0.7)
          : alpha(fg, 0.15);
  const longest = Math.max(...value.split(' ').map((word) => word.length));
  const size = longest > 10 ? 16 : longest > 8 ? 20 : wide ? 26 : 22;
  const tile = <IconTile icon={icon} tone={tone} size={44} background={c.surface} />;
  const text = (
    <View style={wide ? { flex: 1, minWidth: 0 } : null}>
      <T variant="label" color={c['ink-muted']}>
        {label}
      </T>
      <T variant="number" style={{ fontSize: size, lineHeight: size * 1.36, marginTop: 4 }}>
        {value}
      </T>
      {hint ? (
        <T
          variant="small"
          color={problem ? c.danger : undefined}
          style={{ marginTop: 6, fontWeight: problem ? '500' : '400' }}
        >
          {hint}
        </T>
      ) : null}
    </View>
  );
  const style: ViewStyle = {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: border,
    borderRadius: radius.card,
    backgroundColor: tone === 'neutral' ? c.surface : bg,
    padding: wide ? 20 : 16,
    gap: 12,
    flexDirection: wide ? 'row' : 'column',
    boxShadow: shadows.card,
  };
  const body = wide ? (
    <>
      {text}
      {tile}
    </>
  ) : (
    <>
      {tile}
      {text}
    </>
  );
  const spoken = `${label}: ${value}${hint ? `, ${hint}` : ''}`;
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      onPress={onPress}
      style={({ pressed }) => [style, { opacity: pressed ? 0.8 : 1 }]}
    >
      {body}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={spoken} style={style}>
      {body}
    </View>
  );
}

/** Small pastel boxes in a row: "Present 9", "To do 1". */
export function MiniStats({
  items,
  valueFirst,
}: {
  items: { label: string; value: string | number; tone: Tone }[];
  valueFirst?: boolean;
}) {
  const { c, radius } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {items.map((item) => (
        <View
          key={item.label}
          accessible
          accessibilityLabel={`${item.label}: ${item.value}`}
          style={{
            flex: 1,
            alignItems: 'center',
            paddingHorizontal: 4,
            paddingVertical: 8,
            borderRadius: radius.control,
            backgroundColor: toneColors(c, item.tone).bg,
            flexDirection: valueFirst ? 'column-reverse' : 'column',
          }}
        >
          <T variant="small">{item.label}</T>
          <T variant="strong" style={{ fontSize: 17, lineHeight: 24 }}>
            {String(item.value)}
          </T>
        </View>
      ))}
    </View>
  );
}

export function QuickActions({
  items,
}: {
  items: { label: string; icon: IconName; tone: Tone; onPress(): void; external?: boolean }[];
}) {
  const { c, radius } = useTheme();
  const rows = Array.from({ length: Math.ceil(items.length / 3) }, (_, i) =>
    items.slice(i * 3, i * 3 + 3),
  );
  return (
    <View accessibilityLabel="Quick actions" style={{ gap: 8 }}>
      {rows.map((row, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
          {row.map((item) => (
            <Pressable
              key={item.label}
              accessibilityRole={item.external ? 'link' : 'button'}
              accessibilityLabel={item.label}
              accessibilityHint={item.external ? 'Opens the web portal' : undefined}
              onPress={item.onPress}
              style={({ pressed }) => [
                styles.quick,
                {
                  backgroundColor: c.surface,
                  borderColor: alpha(c.line, 0.7),
                  borderRadius: radius.card,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <IconTile icon={item.icon} tone={item.tone} />
              <T
                variant="small"
                color={c.ink}
                style={{ fontWeight: '500', textAlign: 'center' }}
                maxFontSizeMultiplier={1.4}
              >
                {item.label}
              </T>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

// ------------------------------------------------------------------ small marks

export function Badge({
  label,
  tone = 'neutral',
  dot,
}: {
  label: string;
  tone?: Tone;
  dot?: boolean;
}) {
  const { c } = useTheme();
  const { fg, bg } = toneColors(c, tone);
  return (
    <View style={styles.hug}>
      <View
        style={[styles.badge, { backgroundColor: tone === 'neutral' ? alpha(c.line, 0.6) : bg }]}
      >
        {dot ? (
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} />
        ) : null}
        <Text
          maxFontSizeMultiplier={1.5}
          style={[
            styles.font,
            { color: fg, fontSize: 12, lineHeight: 16, fontWeight: '600', flexShrink: 1 },
          ]}
        >
          {label}
        </Text>
      </View>
    </View>
  );
}

/** A plain fact in a hero: "Division A · Semester 3". */
export function Chip({ label }: { label: string }) {
  const { c } = useTheme();
  return (
    <View
      style={[
        styles.chip,
        { backgroundColor: alpha(c.surface, 0.8), borderColor: alpha(c.line, 0.7) },
      ]}
    >
      <T variant="small" color={c.ink} style={{ fontWeight: '500' }}>
        {label}
      </T>
    </View>
  );
}

/** Initials in a colour that follows the name, the same one as on the website. */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const { c } = useTheme();
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = [words[0], words.length > 1 ? words[words.length - 1] : undefined]
    .map((word) => (word ? Array.from(word)[0] : ''))
    .join('')
    .toUpperCase();
  let sum = 0;
  for (const letter of name) sum = (sum + (letter.codePointAt(0) ?? 0)) % 997;
  const tones = [
    { bg: c.brand[50], fg: c.brand[800] },
    { bg: c.accent.soft, fg: c.accent.ink },
    { bg: c['info-soft'], fg: c.info },
    { bg: c['success-soft'], fg: c.success },
  ] as const;
  const tone = tones[sum % 4]!;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        styles.tile,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: tone.bg },
      ]}
    >
      <Text
        allowFontScaling={false}
        style={[
          styles.font,
          { color: tone.fg, fontWeight: '600', fontSize: size > 40 ? 16 : size > 32 ? 14 : 12 },
        ]}
      >
        {initials}
      </Text>
    </View>
  );
}

/** "30 Dec" on a pastel square, in front of an event or a deadline. */
export function DateTile({ value, tone = 'accent' }: { value: string | null; tone?: Tone }) {
  const { c, radius } = useTheme();
  const { fg, bg } = toneColors(c, tone);
  const date = value
    ? /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00`)
      : new Date(value)
    : null;
  const month = date?.toLocaleDateString('en-IN', { month: 'short' }) ?? '';
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        styles.tile,
        { width: 48, height: 48, borderRadius: radius.control, backgroundColor: bg },
      ]}
    >
      <Text
        allowFontScaling={false}
        style={[styles.font, { color: fg, fontSize: 16, lineHeight: 20, fontWeight: '600' }]}
      >
        {date ? date.getDate() : '–'}
      </Text>
      {date ? (
        <Text
          allowFontScaling={false}
          style={[styles.font, { color: fg, fontSize: 11, lineHeight: 14, fontWeight: '500' }]}
        >
          {month}
        </Text>
      ) : null}
    </View>
  );
}

// ------------------------------------------------------------------ controls

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  trailingIcon,
  busy,
  disabled,
  block,
  selected,
  accessibilityLabel,
  accessibilityHint,
}: {
  label: string;
  onPress(): void;
  variant?: 'primary' | 'secondary' | 'tonal' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  icon?: IconName;
  trailingIcon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  /** As wide as the form around it. */
  block?: boolean;
  /** One of several choices: says whether it is the chosen one. */
  selected?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  const { c, radius } = useTheme();
  const palette = {
    primary: { bg: c.primary, fg: c['on-primary'], border: c.primary },
    secondary: { bg: c.surface, fg: c.ink, border: alpha(c['line-strong'], 0.5) },
    tonal: { bg: c.brand[50], fg: c.brand[800], border: c.brand[300] },
    ghost: { bg: 'transparent', fg: c['ink-muted'], border: 'transparent' },
    danger: { bg: c['danger-solid'], fg: '#ffffff', border: c['danger-solid'] },
  }[variant];
  const off = disabled || busy;
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: Boolean(off), busy: Boolean(busy), selected }}
      disabled={off}
      onPress={onPress}
      hitSlop={2}
      style={({ pressed }) => [
        styles.button,
        size === 'sm' ? { paddingHorizontal: 14, gap: 6 } : null,
        {
          backgroundColor:
            pressed && variant === 'ghost'
              ? c.subtle
              : pressed && variant === 'primary'
                ? c['primary-active']
                : palette.bg,
          borderColor: palette.border,
          borderRadius: radius.control,
          opacity: off ? 0.6 : pressed && variant !== 'primary' ? 0.85 : 1,
        },
        variant === 'primary' && !off ? { boxShadow: shadows.card } : null,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={palette.fg} />
      ) : icon ? (
        <Icon name={icon} size={16} color={palette.fg} />
      ) : null}
      <Text maxFontSizeMultiplier={1.6} style={[styles.buttonText, { color: palette.fg }]}>
        {label}
      </Text>
      {trailingIcon ? <Icon name={trailingIcon} size={16} color={palette.fg} /> : null}
    </Pressable>
  );
  return block ? button : <View style={styles.hug}>{button}</View>;
}

/** A link in running forms: "Forgot password?", "Change email address". */
export function TextLink({
  label,
  onPress,
  disabled,
  tight,
  accessibilityLabel,
}: {
  label: string;
  onPress(): void;
  accessibilityLabel?: string;
  disabled?: boolean;
  /** No room of its own: beside other words. */
  tight?: boolean;
}) {
  const { c } = useTheme();
  const link = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={tight ? { top: 14, bottom: 12, left: 8, right: 8 } : 2}
      style={({ pressed }) => ({
        minHeight: tight ? undefined : 40,
        justifyContent: 'center',
        flexShrink: 1,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <T variant="label" color={disabled ? c['ink-faint'] : c.brand[700]}>
        {label}
      </T>
    </Pressable>
  );
  return tight ? link : <View style={styles.hug}>{link}</View>;
}

/** A 44 dp square with only an icon; the label is spoken. */
export function IconButton({
  icon,
  label,
  onPress,
  disabled,
  color,
  expanded,
  children,
}: {
  icon: IconName;
  label: string;
  onPress(): void;
  disabled?: boolean;
  color?: string;
  expanded?: boolean;
  children?: ReactNode;
}) {
  const { c, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), expanded }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={2}
      style={({ pressed }) => [
        styles.tile,
        {
          width: 44,
          height: 44,
          borderRadius: radius.control,
          backgroundColor: pressed ? c.subtle : 'transparent',
          opacity: disabled ? 0.4 : 1,
        },
      ]}
    >
      <Icon name={icon} size={20} color={color ?? c['ink-muted']} />
      {children}
    </Pressable>
  );
}

/** "All  Unread  Archived": the chosen one is lavender. */
export function ChoicePills<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: { value: V; label: string }[];
  onChange(value: V): void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Row style={{ gap: 8 }}>
        {options.map((option) => (
          <Button
            key={option.value}
            label={option.label}
            variant={option.value === value ? 'tonal' : 'secondary'}
            selected={option.value === value}
            onPress={() => onChange(option.value)}
          />
        ))}
      </Row>
    </View>
  );
}

/** What a field looks like around its input: label above, error or hint below. */
function FieldFrame({
  label,
  labelAction,
  error,
  hint,
  children,
}: {
  label?: string;
  labelAction?: ReactNode;
  error?: string | null;
  hint?: string;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      {labelAction ? (
        <View style={styles.labelRow}>
          <T variant="label" style={{ flexShrink: 1 }}>
            {label}
          </T>
          {labelAction}
        </View>
      ) : label ? (
        <T variant="label">{label}</T>
      ) : null}
      {children}
      {error ? (
        <T
          variant="small"
          color={c.danger}
          accessibilityLiveRegion="polite"
          style={{ fontWeight: '500' }}
        >
          {error}
        </T>
      ) : hint ? (
        <T variant="small">{hint}</T>
      ) : null}
    </View>
  );
}

function useFieldBox(error: boolean, focused: boolean): ViewStyle {
  const { c, radius } = useTheme();
  const colour = error ? c.danger : c.brand[600];
  return {
    backgroundColor: c.surface,
    borderWidth: 1,
    borderRadius: radius.control,
    borderColor: error || focused ? colour : c['line-strong'],
    ...(focused ? { boxShadow: `0 0 0 4px ${alpha(colour, 0.2)}` } : null),
  };
}

export function Field({
  label,
  hideLabel,
  labelAction,
  error,
  hint,
  icon,
  trailing,
  ...input
}: {
  label: string;
  /** Only spoken: the placeholder says what to type. */
  hideLabel?: boolean;
  /** A small link at the right end of the label's line. */
  labelAction?: ReactNode;
  error?: string | null;
  hint?: string;
  icon?: IconName;
  /** At the right end inside the box, for example Show/Hide. */
  trailing?: ReactNode;
} & TextInputProps) {
  const { c } = useTheme();
  const [focused, setFocused] = useState(false);
  const box = useFieldBox(Boolean(error), focused);
  return (
    <FieldFrame
      label={hideLabel ? undefined : label}
      labelAction={labelAction}
      error={error}
      hint={hint}
    >
      <View style={[box, { flexDirection: 'row', alignItems: 'center' }]}>
        {icon ? (
          <View style={{ paddingLeft: 14 }}>
            <Icon name={icon} size={18} color={c['ink-faint']} />
          </View>
        ) : null}
        <TextInput
          {...input}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={c['ink-faint']}
          onFocus={(e) => {
            setFocused(true);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          maxFontSizeMultiplier={1.6}
          style={[
            styles.input,
            { color: c.ink, paddingLeft: icon ? 10 : 16, outlineWidth: 0 },
            input.multiline ? { minHeight: 88, textAlignVertical: 'top', paddingTop: 11 } : null,
            input.style,
          ]}
        />
        {trailing}
      </View>
    </FieldFrame>
  );
}

/** A box that opens a list to choose from, like the website's drop-down fields. */
export function SelectField<V extends string>({
  label,
  value,
  options,
  onChange,
  placeholder = 'Choose',
  error,
  hint,
  disabled,
}: {
  label: string;
  value: V | '';
  options: { value: V; label: string }[];
  onChange(value: V): void;
  placeholder?: string;
  error?: string | null;
  hint?: string;
  disabled?: boolean;
}) {
  const { c, radius } = useTheme();
  const [open, setOpen] = useState(false);
  const box = useFieldBox(Boolean(error), open);
  const chosen = options.find((option) => option.value === value);
  return (
    <FieldFrame label={label} error={error} hint={hint}>
      <Pressable
        accessibilityRole="combobox"
        accessibilityLabel={label}
        accessibilityValue={{ text: chosen?.label ?? placeholder }}
        accessibilityHint={error ?? hint}
        accessibilityState={{ disabled: Boolean(disabled), expanded: open }}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={[box, styles.select, { opacity: disabled ? 0.6 : 1 }]}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.6}
          style={[styles.selectText, { color: chosen ? c.ink : c['ink-muted'] }]}
        >
          {chosen?.label ?? placeholder}
        </Text>
        <Icon name="chevron-down" size={18} color={c['ink-muted']} />
      </Pressable>
      <Dialog open={open} title={label} onClose={() => setOpen(false)}>
        <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 4 }}>
          {options.map((option) => {
            const on = option.value === value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={option.label}
                onPress={() => {
                  setOpen(false);
                  if (!on) onChange(option.value);
                }}
                style={({ pressed }) => [
                  styles.option,
                  {
                    borderRadius: radius.control,
                    backgroundColor: on ? c.brand[50] : pressed ? c.subtle : 'transparent',
                  },
                ]}
              >
                <T
                  color={on ? c.brand[800] : c.ink}
                  style={{ flex: 1, fontSize: 15, fontWeight: on ? '600' : '400' }}
                >
                  {option.label}
                </T>
                {on ? <Icon name="check" size={18} color={c.brand[700]} /> : null}
              </Pressable>
            );
          })}
        </View>
      </Dialog>
    </FieldFrame>
  );
}

const longDate = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const monthTitle = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' });
const pad = (n: number) => String(n).padStart(2, '0');
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** The days of "2026-12" in weeks from Monday; null before the first and after the last. */
export function monthWeeks(month: string): (number | null)[][] {
  const [year, number] = month.split('-').map(Number) as [number, number];
  const before = (new Date(year, number - 1, 1).getDay() + 6) % 7;
  const length = new Date(year, number, 0).getDate();
  const cells: (number | null)[] = [
    ...Array.from({ length: before }, () => null),
    ...Array.from({ length }, (_, i) => i + 1),
  ];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** "December 2026" from "2026-12". */
export function monthLabel(month: string): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return monthTitle.format(new Date(year, number - 1, 1));
}

/** "2026-12" one month earlier (-1) or later (+1). */
function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  const date = new Date(year, number - 1 + by, 1);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

/** The month name between two arrows. */
export function MonthStepper({
  month,
  onEarlier,
  onLater,
}: {
  month: string;
  onEarlier?: () => void;
  onLater?: () => void;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <IconButton
        icon="chevron-left"
        label="Earlier month"
        disabled={!onEarlier}
        onPress={() => onEarlier?.()}
      />
      <T
        variant="strong"
        accessibilityLiveRegion="polite"
        style={{ minWidth: 128, textAlign: 'center' }}
      >
        {monthLabel(month)}
      </T>
      <IconButton
        icon="chevron-right"
        label="Later month"
        disabled={!onLater}
        onPress={() => onLater?.()}
      />
    </View>
  );
}

/** A date ("2026-12-25") chosen from a month. `clearable` offers no date at all. */
export function DateField({
  label,
  value,
  onChange,
  min,
  max,
  clearable,
  error,
  hint,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  min?: string;
  max?: string;
  clearable?: boolean;
  error?: string | null;
  hint?: string;
}) {
  const { c, radius } = useTheme();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState('');
  const box = useFieldBox(Boolean(error), open);
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const shown = month || thisMonth;
  const text = value ? longDate.format(new Date(`${value}T00:00:00`)).replace(/\//g, '-') : '';
  return (
    <FieldFrame label={label} error={error} hint={hint}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: text || 'No date chosen' }}
        accessibilityHint="Opens a calendar"
        onPress={() => {
          Keyboard.dismiss();
          setMonth((value || max || `${thisMonth}-01`).slice(0, 7));
          setOpen(true);
        }}
        style={[box, styles.select]}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={[styles.selectText, { color: text ? c.ink : c['ink-muted'] }]}
        >
          {text || 'dd-mm-yyyy'}
        </Text>
        <Icon name="calendar-days" size={16} color={c['ink-muted']} />
      </Pressable>
      <Dialog
        open={open}
        title={label}
        onClose={() => setOpen(false)}
        footer={
          clearable && value ? (
            <Button
              label="Clear the date"
              variant="secondary"
              block
              onPress={() => {
                setOpen(false);
                onChange('');
              }}
            />
          ) : undefined
        }
      >
        <View style={{ alignItems: 'center', gap: 8 }}>
          <MonthStepper
            month={shown}
            onEarlier={
              min && shown <= min.slice(0, 7) ? undefined : () => setMonth(shiftMonth(shown, -1))
            }
            onLater={
              max && shown >= max.slice(0, 7) ? undefined : () => setMonth(shiftMonth(shown, 1))
            }
          />
          <View style={{ alignSelf: 'stretch' }}>
            <View style={{ flexDirection: 'row' }}>
              {WEEKDAYS.map((day) => (
                <T key={day} variant="small" style={styles.weekday} maxFontSizeMultiplier={1.2}>
                  {day}
                </T>
              ))}
            </View>
            {monthWeeks(shown).map((week, w) => (
              <View key={w} style={{ flexDirection: 'row' }}>
                {week.map((day, i) => {
                  if (day === null) return <View key={i} style={{ flex: 1, height: 44 }} />;
                  const date = `${shown}-${pad(day)}`;
                  const on = date === value;
                  const off = Boolean((min && date < min) || (max && date > max));
                  return (
                    <Pressable
                      key={i}
                      accessibilityRole="button"
                      accessibilityLabel={`${day} ${monthLabel(shown)}`}
                      accessibilityState={{ selected: on, disabled: off }}
                      disabled={off}
                      onPress={() => {
                        setOpen(false);
                        onChange(date);
                      }}
                      style={({ pressed }) => [
                        styles.day,
                        {
                          borderRadius: radius.control,
                          backgroundColor: on
                            ? c['brand-solid']
                            : pressed
                              ? c.subtle
                              : 'transparent',
                        },
                      ]}
                    >
                      <T
                        color={on ? '#ffffff' : off ? c['ink-faint'] : c.ink}
                        maxFontSizeMultiplier={1.3}
                        style={{ fontWeight: on ? '600' : '400', opacity: off ? 0.6 : 1 }}
                      >
                        {day}
                      </T>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </Dialog>
    </FieldFrame>
  );
}

/** Fields two by two above a list, closed by a line. */
export function FilterBar({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: 20,
        paddingVertical: 16,
        gap: 12,
        borderBottomWidth: 1,
        borderBottomColor: c.line,
      }}
    >
      {children}
    </View>
  );
}

/** Two fields side by side. */
export function Pair({ children }: { children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      {Children.toArray(children).map((child, i) => (
        <View key={i} style={{ flex: 1, minWidth: 0 }}>
          {child}
        </View>
      ))}
    </View>
  );
}

// ------------------------------------------------------------------ dialogs

/** A window over the page, with a title and a close button. */
export function Dialog({
  open,
  title,
  description,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose(): void;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const { c, radius, reduceMotion } = useTheme();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.backdrop,
          { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 },
        ]}
      >
        <Pressable
          accessibilityLabel="Close"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.dialog,
            {
              backgroundColor: c.surface,
              borderRadius: radius.card,
              maxHeight: height - insets.top - insets.bottom - 32,
            },
          ]}
        >
          <View style={styles.dialogHeader}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T variant="heading" style={{ fontSize: 18, lineHeight: 26 }}>
                {title}
              </T>
              {description ? <T variant="muted">{description}</T> : null}
            </View>
            <View style={{ marginTop: -6, marginRight: -8 }}>
              <IconButton icon="x" label="Close" onPress={onClose} />
            </View>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 20 }}
          >
            {children}
          </ScrollView>
          {footer ? (
            <View style={[styles.dialogFooter, { borderTopColor: c.line }]}>{footer}</View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

/** "Sign out on every device?" with its two buttons side by side. */
export function ConfirmDialog({
  open,
  title,
  detail,
  confirmLabel,
  tone = 'danger',
  busy,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  detail?: string;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm(): void;
  onCancel(): void;
  children?: ReactNode;
}) {
  const { c, radius, reduceMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const cancel = () => {
    if (!busy) onCancel();
  };
  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={cancel}
    >
      <View
        style={[
          styles.backdrop,
          { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 },
        ]}
      >
        <Pressable accessible={false} onPress={cancel} style={StyleSheet.absoluteFill} />
        <View
          accessibilityViewIsModal
          accessibilityRole="alert"
          style={[
            styles.dialog,
            { backgroundColor: c.surface, borderRadius: radius.card, padding: 20 },
          ]}
        >
          <View style={{ flexDirection: 'row', gap: 16 }}>
            <IconTile
              icon={tone === 'danger' ? 'triangle-alert' : 'circle-question-mark'}
              tone={tone === 'danger' ? 'danger' : 'brand'}
            />
            <View style={{ flex: 1, minWidth: 0, paddingTop: 6, gap: 8 }}>
              <T variant="heading" style={{ fontSize: 18 }}>
                {title}
              </T>
              {detail ? <T variant="muted">{detail}</T> : null}
              {children}
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 24 }}>
            <View style={{ flex: 1 }}>
              <Button label="Cancel" variant="secondary" block disabled={busy} onPress={onCancel} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label={confirmLabel}
                variant={tone}
                size="sm"
                block
                busy={busy}
                onPress={onConfirm}
              />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ------------------------------------------------------------------ states

export function Skeleton({
  height = 16,
  width = '100%',
}: {
  height?: number;
  width?: number | `${number}%`;
}) {
  const { c, reduceMotion } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.6));
  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.6, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity, reduceMotion]);
  return (
    <Animated.View style={{ height, width, borderRadius: 8, backgroundColor: c.subtle, opacity }} />
  );
}

export function LoadingCards({ label = 'Loading', count = 3 }: { label?: string; count?: number }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={{ gap: 16 }}>
      {Array.from({ length: count }, (_, i) => (
        <Card key={i}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Skeleton height={40} width={40} />
            <Skeleton height={18} width="45%" />
          </View>
          <Skeleton />
          <Skeleton width="70%" />
        </Card>
      ))}
    </View>
  );
}

export function EmptyState({
  icon = 'inbox',
  title,
  detail,
  action,
}: {
  icon?: IconName;
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  const { c, radius } = useTheme();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: c.brand[50], borderRadius: radius.card }]}>
        <Icon name={icon} size={24} color={c.brand[700]} />
      </View>
      <T variant="heading" style={{ textAlign: 'center', fontSize: 16 }}>
        {title}
      </T>
      {detail ? (
        <T variant="muted" style={{ textAlign: 'center' }}>
          {detail}
        </T>
      ) : null}
      {action ? <View style={{ marginTop: 10 }}>{action}</View> : null}
    </View>
  );
}

export function ErrorState({
  title = "We couldn't load this",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const { c, radius } = useTheme();
  return (
    <View style={styles.empty}>
      <View
        style={[styles.emptyIcon, { backgroundColor: c['danger-soft'], borderRadius: radius.card }]}
      >
        <Icon name="circle-alert" size={24} color={c.danger} />
      </View>
      <T variant="heading" style={{ textAlign: 'center', fontSize: 16 }}>
        {title}
      </T>
      <T variant="muted" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>
        {message}
      </T>
      {onRetry ? (
        <View style={{ marginTop: 10 }}>
          <Button label="Try again" variant="secondary" size="sm" onPress={onRetry} />
        </View>
      ) : null}
    </View>
  );
}

const CALLOUT_ICON: Record<Tone, IconName> = {
  success: 'circle-check',
  warning: 'triangle-alert',
  danger: 'circle-alert',
  info: 'info',
  brand: 'info',
  accent: 'info',
  neutral: 'info',
};

/** A coloured message in the page: what went well, what to look at, what went wrong. */
export function Callout({
  title,
  detail,
  tone = 'info',
  icon,
  children,
}: {
  title?: string;
  detail?: string;
  tone?: Tone;
  icon?: IconName;
  children?: ReactNode;
}) {
  const { c, radius } = useTheme();
  const { fg, bg } = toneColors(c, tone);
  return (
    <View
      accessible={!children}
      accessibilityRole={tone === 'danger' ? 'alert' : undefined}
      accessibilityLabel={children ? undefined : [title, detail].filter(Boolean).join('. ')}
      style={[
        styles.callout,
        { backgroundColor: bg, borderColor: alpha(fg, 0.2), borderRadius: radius.tile },
      ]}
    >
      <Icon name={icon ?? CALLOUT_ICON[tone]} size={20} color={fg} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        {title ? (
          <T variant="strong" color={fg}>
            {title}
          </T>
        ) : null}
        {detail ? (
          <T variant="muted" accessibilityLiveRegion={tone === 'danger' ? 'polite' : undefined}>
            {detail}
          </T>
        ) : null}
        {children}
      </View>
    </View>
  );
}

// ------------------------------------------------------------------ toasts

type ToastTone = 'success' | 'danger' | 'info';
interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}
const ToastContext = createContext<(message: string, tone?: ToastTone) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const { c, radius } = useTheme();
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const remove = useCallback(
    (id: number) => setItems((list) => list.filter((t) => t.id !== id)),
    [],
  );
  const show = useCallback(
    (message: string, tone: ToastTone = 'success') => {
      const id = next.current++;
      setItems((list) => [...list.slice(-2), { id, message, tone }]);
      setTimeout(() => remove(id), 5000);
    },
    [remove],
  );
  return (
    <ToastContext.Provider value={show}>
      {children}
      <SafeAreaView edges={['bottom']} pointerEvents="box-none" style={styles.toastHost}>
        {items.map((t) => (
          <View
            key={t.id}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            style={[
              styles.toast,
              {
                backgroundColor: c.surface,
                borderColor: alpha(c['line-strong'], 0.5),
                borderRadius: radius.tile,
              },
            ]}
          >
            <IconTile icon={CALLOUT_ICON[t.tone]} tone={t.tone} size={36} />
            <T variant="strong" style={{ flex: 1 }} maxFontSizeMultiplier={1.5}>
              {t.message}
            </T>
            <View style={{ marginVertical: -4, marginRight: -8 }}>
              <IconButton icon="x" label="Dismiss" onPress={() => remove(t.id)} />
            </View>
          </View>
        ))}
      </SafeAreaView>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

const styles = StyleSheet.create({
  font: { fontFamily: FONT },
  screen: { padding: 16, paddingBottom: 32, gap: 14 },
  page: { paddingHorizontal: 16, paddingVertical: 24, gap: 24 },
  centred: { flexGrow: 1, justifyContent: 'center' },
  crumbs: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  hero: { borderWidth: 1, padding: 20, boxShadow: shadows.card },
  tile: { alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  card: { borderWidth: 1, boxShadow: shadows.card },
  cardHeader: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 12, gap: 4 },
  cardBody: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20, gap: 16 },
  cardLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    minHeight: 40,
  },
  panelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  showMore: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  // As wide as what is in it: at the start of a column, in the middle of a row.
  hug: { flexDirection: 'row', flexShrink: 1 },
  quick: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 14,
    alignItems: 'center',
    gap: 8,
    boxShadow: shadows.card,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 1,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  button: {
    minHeight: 44,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  buttonText: {
    fontFamily: FONT,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
  },
  input: {
    fontFamily: FONT,
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    paddingRight: 16,
    paddingVertical: 8,
    fontSize: 16,
  },
  select: {
    minHeight: 44,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  selectText: { fontFamily: FONT, flex: 1, fontSize: 16 },
  option: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  weekday: { flex: 1, textAlign: 'center', fontWeight: '500', paddingBottom: 4 },
  day: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' },
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    backgroundColor: 'rgba(23, 21, 31, 0.5)',
  },
  dialog: { width: '100%', maxWidth: 448, overflow: 'hidden', boxShadow: shadows.overlay },
  dialogHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 8,
  },
  dialogFooter: { borderTopWidth: 1, paddingHorizontal: 20, paddingVertical: 16 },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 48, paddingHorizontal: 24 },
  emptyIcon: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  callout: {
    flexDirection: 'row',
    gap: 12,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  toastHost: { position: 'absolute', left: 16, right: 16, bottom: 80, gap: 8 },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    padding: 14,
    boxShadow: shadows.overlay,
  },
});
