/**
 * The mobile design system: the same tokens as the web apps (maroon and gold on warm
 * neutrals, WCAG AA text), light and dark, touch targets of at least 48 dp, text that
 * follows the phone's font size, and animation only when reduced motion is off.
 */
import { Ionicons } from '@expo/vector-icons';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, type Palette } from '@/lib/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand';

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
    default:
      return { fg: c['ink-muted'], bg: c.subtle };
  }
}

// ------------------------------------------------------------------ text

type Variant = 'title' | 'heading' | 'body' | 'muted' | 'small' | 'label' | 'number';

const variants: Record<Variant, TextStyle> = {
  title: { fontSize: 24, lineHeight: 30, fontWeight: '700' },
  heading: { fontSize: 17, lineHeight: 23, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 22 },
  muted: { fontSize: 14, lineHeight: 20 },
  small: { fontSize: 12.5, lineHeight: 17 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  number: { fontSize: 26, lineHeight: 32, fontWeight: '700', fontVariant: ['tabular-nums'] },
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
      {...rest}
      maxFontSizeMultiplier={1.8}
      accessibilityRole={
        variant === 'title' || variant === 'heading' ? 'header' : rest.accessibilityRole
      }
      style={[variants[variant], { color: color ?? fallback }, style]}
    >
      {children}
    </Text>
  );
}

// ------------------------------------------------------------------ layout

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

export function Screen({
  children,
  refreshing,
  onRefresh,
  edges = ['top'],
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  edges?: ('top' | 'bottom')[];
}) {
  const { c } = useTheme();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const keyboardHeight = useAndroidKeyboardRoom(scrollRef, offset);
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: c.canvas }}>
      <ScrollView
        ref={scrollRef}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.screen,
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
    </SafeAreaView>
  );
}

export function Header({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <View style={styles.header}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T variant="title">{title}</T>
        {subtitle ? <T variant="muted">{subtitle}</T> : null}
      </View>
      {right}
    </View>
  );
}

export function Card({
  children,
  style,
  title,
  icon,
  action,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  title?: string;
  icon?: IconName;
  action?: ReactNode;
}) {
  const { c, radius } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card },
        style,
      ]}
    >
      {title ? (
        <View style={styles.cardTitle}>
          {icon ? <Ionicons name={icon} size={18} color={c.brand[700]} /> : null}
          <T variant="heading" style={{ flex: 1 }}>
            {title}
          </T>
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

export function Divider() {
  const { c } = useTheme();
  return (
    <View
      style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line, marginVertical: 10 }}
    />
  );
}

// ------------------------------------------------------------------ controls

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  busy,
  disabled,
  accessibilityHint,
}: {
  label: string;
  onPress(): void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
}) {
  const { c, radius } = useTheme();
  const palette = {
    primary: { bg: c.primary, fg: c['on-primary'], border: c.primary },
    secondary: { bg: c.surface, fg: c.ink, border: c['line-strong'] },
    ghost: { bg: 'transparent', fg: c.brand[700], border: 'transparent' },
    danger: { bg: c['danger-solid'], fg: '#ffffff', border: c['danger-solid'] },
  }[variant];
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: Boolean(off), busy: Boolean(busy) }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderRadius: radius.control,
          opacity: off ? 0.6 : pressed ? 0.85 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={palette.fg} />
      ) : icon ? (
        <Ionicons name={icon} size={18} color={palette.fg} />
      ) : null}
      <Text maxFontSizeMultiplier={1.6} style={[styles.buttonText, { color: palette.fg }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({
  label,
  error,
  hint,
  ...input
}: { label: string; error?: string | null; hint?: string } & TextInputProps) {
  const { c, radius } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <T variant="label">{label}</T>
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
          {
            color: c.ink,
            backgroundColor: c.surface,
            borderRadius: radius.control,
            borderColor: error ? c.danger : focused ? c.brand[600] : c['line-strong'],
            borderWidth: focused || error ? 2 : 1,
          },
        ]}
      />
      {error ? (
        <T variant="small" color={c.danger} accessibilityLiveRegion="polite">
          {error}
        </T>
      ) : hint ? (
        <T variant="small">{hint}</T>
      ) : null}
    </View>
  );
}

export function Segmented<V extends string>({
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
  const { c, radius } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 6 }}>
      <T variant="label">{label}</T>
      <View style={[styles.segmented, { backgroundColor: c.subtle, borderRadius: radius.control }]}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => onChange(o.value)}
              style={[
                styles.segment,
                {
                  borderRadius: radius.control - 2,
                  backgroundColor: on ? c.surface : 'transparent',
                },
              ]}
            >
              <T variant="label" color={on ? c.ink : c['ink-muted']}>
                {o.label}
              </T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ------------------------------------------------------------------ display

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const { c } = useTheme();
  const { fg, bg } = toneColors(c, tone);
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text maxFontSizeMultiplier={1.5} style={{ color: fg, fontSize: 12, fontWeight: '600' }}>
        {label}
      </Text>
    </View>
  );
}

export function Stat({
  label,
  value,
  detail,
  tone = 'neutral',
  icon,
  onPress,
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: Tone;
  icon?: IconName;
  onPress?: () => void;
}) {
  const { c, radius } = useTheme();
  const { fg, bg } = toneColors(c, tone);
  const body = (
    <>
      <Row style={{ gap: 8 }}>
        {icon ? (
          <View style={[styles.statIcon, { backgroundColor: bg }]}>
            <Ionicons name={icon} size={16} color={fg} />
          </View>
        ) : null}
        <T variant="muted" style={{ flex: 1 }}>
          {label}
        </T>
      </Row>
      <T variant="number">{value}</T>
      {detail ? <T variant="small">{detail}</T> : null}
    </>
  );
  const style = [
    styles.stat,
    { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card },
  ];
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}${detail ? `, ${detail}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [...style, { opacity: pressed ? 0.85 : 1 }]}
    >
      {body}
    </Pressable>
  ) : (
    <View
      style={style}
      accessible
      accessibilityLabel={`${label}: ${value}${detail ? `, ${detail}` : ''}`}
    >
      {body}
    </View>
  );
}

/** A horizontal meter with an optional target marker (attendance against 75%). */
export function Meter({
  value,
  target,
  label,
  tone,
}: {
  value: number | null;
  target?: number;
  label: string;
  tone?: Tone;
}) {
  const { c } = useTheme();
  const pct = Math.max(0, Math.min(100, value ?? 0));
  const fill =
    tone === 'danger' ? c['danger-solid'] : tone === 'warning' ? c['warning-solid'] : c.primary;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
      style={[styles.meter, { backgroundColor: c.subtle }]}
    >
      <View style={{ width: `${pct}%`, backgroundColor: fill, height: '100%', borderRadius: 4 }} />
      {target !== undefined ? (
        <View style={[styles.meterTarget, { left: `${target}%`, backgroundColor: c.ink }]} />
      ) : null}
    </View>
  );
}

export function ListRow({
  title,
  subtitle,
  right,
  icon,
  onPress,
  unread,
  accessibilityLabel,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  icon?: IconName;
  onPress?: () => void;
  unread?: boolean;
  accessibilityLabel?: string;
}) {
  const { c } = useTheme();
  const content = (
    <>
      {unread ? <View style={[styles.dot, { backgroundColor: c.primary }]} /> : null}
      {icon ? <Ionicons name={icon} size={20} color={c['ink-muted']} /> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <T variant="body" style={{ fontWeight: unread ? '700' : '500' }} numberOfLines={2}>
          {title}
        </T>
        {subtitle ? (
          <T variant="small" numberOfLines={3}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {right}
      {onPress ? <Ionicons name="chevron-forward" size={18} color={c['ink-faint']} /> : null}
    </>
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? `${unread ? 'Unread. ' : ''}${title}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.listRow,
        { backgroundColor: pressed ? c.subtle : 'transparent' },
      ]}
    >
      {content}
    </Pressable>
  ) : (
    <View style={styles.listRow}>{content}</View>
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
    <Animated.View style={{ height, width, borderRadius: 6, backgroundColor: c.subtle, opacity }} />
  );
}

export function LoadingCards({ label = 'Loading', count = 3 }: { label?: string; count?: number }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={{ gap: 12 }}>
      {Array.from({ length: count }, (_, i) => (
        <Card key={i}>
          <Skeleton height={18} width="45%" />
          <View style={{ height: 10 }} />
          <Skeleton />
          <View style={{ height: 8 }} />
          <Skeleton width="70%" />
        </Card>
      ))}
    </View>
  );
}

export function EmptyState({
  icon = 'file-tray-outline',
  title,
  detail,
}: {
  icon?: IconName;
  title: string;
  detail?: string;
}) {
  const { c } = useTheme();
  return (
    <View style={styles.empty} accessible accessibilityLabel={`${title}. ${detail ?? ''}`}>
      <View style={[styles.emptyIcon, { backgroundColor: c.subtle }]}>
        <Ionicons name={icon} size={22} color={c['ink-muted']} />
      </View>
      <T variant="heading" style={{ textAlign: 'center' }}>
        {title}
      </T>
      {detail ? (
        <T variant="muted" style={{ textAlign: 'center' }}>
          {detail}
        </T>
      ) : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { c } = useTheme();
  return (
    <Card style={{ borderColor: c.danger }}>
      <Row style={{ gap: 8 }}>
        <Ionicons name="alert-circle" size={20} color={c.danger} />
        <T variant="heading" style={{ flex: 1 }}>
          Could not load this
        </T>
      </Row>
      <T variant="muted" accessibilityLiveRegion="polite">
        {message}
      </T>
      {onRetry ? (
        <View style={{ marginTop: 12 }}>
          <Button label="Try again" variant="secondary" icon="refresh" onPress={onRetry} />
        </View>
      ) : null}
    </Card>
  );
}

/** An honest status for something this app does not do, or cannot do in this build. */
export function StatusNote({
  title,
  detail,
  tone = 'info',
  icon = 'information-circle',
  children,
}: {
  title: string;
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
      accessibilityLabel={`${title}. ${detail ?? ''}`}
      style={[styles.note, { backgroundColor: bg, borderRadius: radius.card }]}
    >
      <Ionicons name={icon} size={20} color={fg} />
      <View style={{ flex: 1, gap: 4 }}>
        <T variant="label" color={fg}>
          {title}
        </T>
        {detail ? (
          <T variant="small" color={c.ink}>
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
  const show = useCallback((message: string, tone: ToastTone = 'success') => {
    const id = next.current++;
    setItems((list) => [...list.slice(-2), { id, message, tone }]);
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 4000);
  }, []);
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <SafeAreaView edges={['bottom']} pointerEvents="box-none" style={styles.toastHost}>
        {items.map((t) => (
          <View
            key={t.id}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            style={[styles.toast, { backgroundColor: c.ink, borderRadius: radius.control }]}
          >
            <Ionicons
              name={
                t.tone === 'danger'
                  ? 'alert-circle'
                  : t.tone === 'info'
                    ? 'information-circle'
                    : 'checkmark-circle'
              }
              size={18}
              color={c.canvas}
            />
            <Text maxFontSizeMultiplier={1.5} style={{ color: c.canvas, flex: 1, fontSize: 14 }}>
              {t.message}
            </Text>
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
  screen: { padding: 16, paddingBottom: 32, gap: 14 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 2 },
  card: { borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 8 },
  cardTitle: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  button: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
  input: { minHeight: 48, paddingHorizontal: 12, fontSize: 16 },
  segmented: { flexDirection: 'row', padding: 4, gap: 4 },
  segment: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' },
  stat: { flex: 1, minWidth: 150, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 4 },
  statIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  meter: { height: 10, borderRadius: 5, overflow: 'hidden', position: 'relative' },
  meterTarget: { position: 'absolute', top: -2, bottom: -2, width: 2, opacity: 0.6 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingVertical: 10,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 28, paddingHorizontal: 12 },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  note: { flexDirection: 'row', gap: 10, padding: 14 },
  toastHost: { position: 'absolute', left: 12, right: 12, bottom: 72, gap: 8 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
});
