/**
 * The opening splash: the EduConnect logo on cream, once per start of the app.
 *
 * Android first shows its own picture (expo-splash-screen in app.config.ts). This screen
 * draws the same logo in the same place, takes over without a visible change, brings in
 * the name and then fades out over the real first screen. The session check runs behind it
 * from the first moment. When the server is slow or silent, it says so.
 */
import * as NativeSplash from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import { Button, T } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { splashColors } from '@/lib/palette';
import { SPLASH_LOGO, SPLASH_TIMES, splashStage } from '@/lib/splash';

// The native picture stays until the logo below is drawn.
NativeSplash.preventAutoHideAsync().catch(() => undefined);
NativeSplash.setOptions({ duration: 120, fade: true });

/**
 * Android can close the app's window and keep the app itself in memory. Opening it again
 * then shows the still logo while the session is checked, without the animation.
 */
let played = false;

const ENTER = Easing.bezier(0.22, 1, 0.36, 1);
const half = SPLASH_LOGO.size / 2;
/** The name with the space above it. */
const NAME_HEIGHT = 14 + 36;

export function Splash() {
  const [returning] = useState(played);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    played = true;
  }, []);
  return gone ? null : <SplashScreen returning={returning} onGone={() => setGone(true)} />;
}

function SplashScreen({ returning, onGone }: { returning: boolean; onGone: () => void }) {
  const { start, retry } = useAuth();
  // The phone's own setting, which the native picture follows too, not the app's.
  const dark = useColorScheme() === 'dark';
  const c = dark ? splashColors.dark : splashColors.light;
  const { width, height } = useWindowDimensions();
  // How far the logo rises to make room for the name, and on small phones for a message.
  const rise = height < 640 ? 84 : 28;

  const [drawn, setDrawn] = useState(false);
  const [calm, setCalm] = useState<boolean | null>(returning ? true : null);
  const [elapsed, setElapsed] = useState(0);
  const [retries, setRetries] = useState(0);
  const [skipped, setSkipped] = useState(false);
  const [progress] = useState(() => new Animated.Value(0));
  const [name] = useState(() => new Animated.Value(0));
  const [leaving] = useState(() => new Animated.Value(1));

  const minimum = returning || skipped ? 0 : calm ? SPLASH_TIMES.calm : SPLASH_TIMES.minimum;
  const stage = splashStage(start, elapsed, minimum);

  useEffect(() => {
    // Never wait for a picture that cannot be read.
    const timer = setTimeout(() => setDrawn(true), 500);
    if (!returning) {
      AccessibilityInfo.isReduceMotionEnabled()
        .then(setCalm)
        .catch(() => setCalm(false));
    }
    return () => clearTimeout(timer);
  }, [returning]);

  useEffect(() => {
    if (drawn) NativeSplash.hide();
  }, [drawn]);

  const begun = drawn && calm !== null;
  useEffect(() => {
    if (!begun) return;
    const show = (value: Animated.Value, duration: number, delay: number) =>
      Animated.timing(value, { toValue: 1, duration, delay, easing: ENTER, useNativeDriver: true });
    // With reduced motion the logo stays where it is and the name appears under it.
    const animation = calm
      ? show(name, 150, 0)
      : Animated.parallel([show(progress, 800, 120), show(name, 500, 520)]);
    animation.start();
    return () => animation.stop();
  }, [begun, calm, name, progress]);

  // After "Try again" the logo is already there, so the waiting text shows at once.
  useEffect(() => {
    if (!begun) return;
    const base = retries ? SPLASH_TIMES.status : 0;
    const steps = [0, SPLASH_TIMES.calm, SPLASH_TIMES.minimum, SPLASH_TIMES.status];
    const timers = [...steps, SPLASH_TIMES.note]
      .filter((time) => time >= base)
      .map((time) => setTimeout(() => setElapsed(time), time - base));
    return () => timers.forEach(clearTimeout);
  }, [begun, retries]);

  const leave = stage === 'leaving';
  useEffect(() => {
    if (!leave) return;
    const animation = Animated.timing(leaving, {
      toValue: 0,
      duration: SPLASH_TIMES.leave,
      easing: Easing.in(Easing.quad),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => finished && onGone());
    return () => animation.stop();
  }, [leave, leaving, onGone]);

  const tryAgain = useCallback(() => {
    setElapsed(SPLASH_TIMES.status);
    setRetries((count) => count + 1);
    retry();
  }, [retry]);

  const light = Math.max(width, height) * 1.1;
  const centre = { x: width / 2, y: height / 2 };
  return (
    <Animated.View
      style={[styles.fill, { backgroundColor: c.canvas, opacity: leaving }]}
      // A tap ends the animation as soon as the app is ready, and never reaches what is
      // underneath.
      onStartShouldSetResponder={() => true}
      onResponderRelease={() => setSkipped(true)}
      pointerEvents={leave ? 'none' : 'auto'}
      testID="splash"
    >
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View
        style={StyleSheet.absoluteFill}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: calm ? 1 : progress }]}>
          <Light size={light} x={0} y={0} color={c.peach} />
          <Light size={light} x={width} y={height} color={c.lilac} />
          <Light size={300} x={centre.x - 34} y={centre.y - rise - 22} color={c.glow} />
          <Light size={300} x={centre.x + 40} y={centre.y - rise + 30} color={c.glowLilac} />
        </Animated.View>
        <Rising progress={progress} by={rise}>
          <Animated.Image
            source={require('../../assets/splash-logo.png')}
            fadeDuration={0}
            onLoadEnd={() => setDrawn(true)}
            style={[
              styles.logo,
              {
                transform: [
                  {
                    scale: progress.interpolate({
                      inputRange: [0, 1],
                      outputRange: [SPLASH_LOGO.nativeSize / SPLASH_LOGO.size, 1],
                    }),
                  },
                ],
              },
            ]}
          />
        </Rising>
        <Rising progress={progress} by={rise}>
          <Animated.View
            style={[
              styles.name,
              {
                opacity: name,
                transform: [
                  {
                    translateY: calm
                      ? 0
                      : name.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }),
                  },
                ],
              },
            ]}
          >
            <Text style={[styles.nameText, { color: c.ink }]} allowFontScaling={false}>
              EduConnect
            </Text>
          </Animated.View>
        </Rising>
      </View>
      <View
        style={[styles.status, { marginTop: half + NAME_HEIGHT + (calm ? 20 : 32 - rise) }]}
        accessibilityLiveRegion="polite"
        pointerEvents="box-none"
      >
        {stage === 'checking' || stage === 'slow' || stage === 'unreachable' ? (
          <ScrollView contentContainerStyle={styles.message} alwaysBounceVertical={false}>
            {stage === 'unreachable' ? (
              <>
                <T variant="heading" color={c.ink} style={styles.centred}>
                  We can&apos;t reach EduConnect
                </T>
                <Line color={c.muted}>
                  You are still signed in, but the server did not answer. Check your connection and
                  try again.
                </Line>
                <Button label="Try again" icon="refresh" onPress={tryAgain} />
              </>
            ) : (
              <>
                <ActivityIndicator color={c.accent} />
                <Line color={c.muted}>Checking your session…</Line>
                {stage === 'slow' ? (
                  <Line color={c.muted}>
                    {'The server may be waking up.\nThis can take a minute.'}
                  </Line>
                ) : null}
              </>
            )}
          </ScrollView>
        ) : null}
      </View>
    </Animated.View>
  );
}

/** Starts in the exact middle of the window, where Android draws its picture. */
function Rising({
  progress,
  by,
  children,
}: {
  progress: Animated.Value;
  by: number;
  children: ReactNode;
}) {
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [0, -by] });
  return (
    <Animated.View style={[styles.middle, { transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

function Line({ color, children }: { color: string; children: ReactNode }) {
  return (
    <T variant="muted" color={color} style={styles.centred} textBreakStrategy="balanced">
      {children}
    </T>
  );
}

/** A soft round light around a point. */
function Light({ size, x, y, color }: { size: number; x: number; y: number; color: string }) {
  return (
    <Image
      source={require('../../assets/splash-glow.png')}
      fadeDuration={0}
      style={{
        position: 'absolute',
        width: size,
        height: size,
        left: x - size / 2,
        top: y - size / 2,
        tintColor: color,
      }}
    />
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  middle: { position: 'absolute', top: '50%', left: 0, right: 0, alignItems: 'center' },
  logo: { position: 'absolute', top: -half, width: SPLASH_LOGO.size, height: SPLASH_LOGO.size },
  name: { position: 'absolute', top: half + 14 },
  nameText: { fontSize: 28, lineHeight: 36, fontWeight: '700', letterSpacing: -0.4 },
  status: { position: 'absolute', top: '50%', bottom: 0, left: 0, right: 0 },
  message: { alignItems: 'center', gap: 10, paddingHorizontal: 32, paddingBottom: 32 },
  centred: { textAlign: 'center', maxWidth: 340 },
});
