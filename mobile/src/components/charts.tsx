/** The website's ring, meters and bars, drawn with plain views (no SVG library needed). */
import { View, type ViewStyle } from 'react-native';
import { formatMoney } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import { Badge, T, alpha, type Tone } from './ui';

/** The same words and colours as the website (portal/src/lib/portal.ts). */
export function attendanceTone(
  percentage: number | null,
  threshold: number,
  short: boolean,
): 'neutral' | 'danger' | 'warning' | 'success' {
  if (percentage === null) return 'neutral';
  if (short) return 'danger';
  return percentage < threshold + 5 ? 'warning' : 'success';
}

export function attendanceLabel(
  percentage: number | null,
  threshold: number,
  short: boolean,
): string {
  if (percentage === null) return 'Not enough lectures yet';
  if (short) return 'Below the required attendance';
  return percentage < threshold + 5 ? 'Close to the minimum' : 'On track';
}

interface Attendance {
  percentage: number | null;
  threshold: number;
  short: boolean;
}

export function AttendanceBadge({ percentage, threshold, short }: Attendance) {
  return (
    <Badge
      dot
      tone={attendanceTone(percentage, threshold, short)}
      label={attendanceLabel(percentage, threshold, short)}
    />
  );
}

function useAttendanceColour({ percentage, threshold, short }: Attendance): string {
  const { c } = useTheme();
  const tone = attendanceTone(percentage, threshold, short);
  return tone === 'neutral' ? c['line-strong'] : c[tone];
}

const spoken = ({ percentage, threshold, short }: Attendance) =>
  percentage === null
    ? 'No attendance counted yet'
    : `${percentage}%, required ${threshold}%. ${attendanceLabel(percentage, threshold, short)}`;

/** A horizontal meter with a mark at the required percentage. */
export function AttendanceMeter({
  label,
  small,
  ...attendance
}: Attendance & { label: string; small?: boolean }) {
  const { c } = useTheme();
  const colour = useAttendanceColour(attendance);
  const value = Math.min(100, Math.max(0, attendance.percentage ?? 0));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value), text: spoken(attendance) }}
      style={{
        height: small ? 6 : 10,
        borderRadius: 5,
        overflow: 'hidden',
        backgroundColor: c.subtle,
      }}
    >
      <View
        style={{ width: `${value}%`, height: '100%', borderRadius: 5, backgroundColor: colour }}
      />
      <View
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: `${attendance.threshold}%`,
          width: 2,
          backgroundColor: alpha(c.ink, 0.6),
        }}
      />
    </View>
  );
}

const SIZE = 160;
const EDGE = 3.75;
const STROKE = 12.5;
const HALF = SIZE / 2;

/** One half of the ring, turned `angle` degrees and seen only on its own side. */
function RingHalf({
  side,
  angle,
  colour,
}: {
  side: 'left' | 'right';
  angle: number;
  colour: string;
}) {
  const right = side === 'right';
  const half: ViewStyle = {
    position: 'absolute',
    top: 0,
    left: right ? HALF : 0,
    width: HALF,
    height: SIZE,
    overflow: 'hidden',
  };
  return (
    <View style={half}>
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: right ? -HALF : 0,
          width: SIZE,
          height: SIZE,
          transform: [{ rotate: `${angle}deg` }],
        }}
      >
        <View style={half}>
          <View
            style={{
              position: 'absolute',
              top: EDGE,
              left: (right ? -HALF : 0) + EDGE,
              width: SIZE - 2 * EDGE,
              height: SIZE - 2 * EDGE,
              borderRadius: HALF,
              borderWidth: STROKE,
              borderColor: colour,
            }}
          />
        </View>
      </View>
    </View>
  );
}

/** Something at the top of the ring, turned clockwise around its middle. */
function AtAngle({ angle, style }: { angle: number; style: ViewStyle }) {
  return (
    <View
      style={{
        position: 'absolute',
        width: SIZE,
        height: SIZE,
        alignItems: 'center',
        transform: [{ rotate: `${angle}deg` }],
      }}
    >
      <View style={style} />
    </View>
  );
}

/** The overall percentage as a ring, with a mark at the required percentage. */
export function AttendanceRing({ label, ...attendance }: Attendance & { label: string }) {
  const { c } = useTheme();
  const colour = useAttendanceColour(attendance);
  const { percentage, threshold } = attendance;
  const value = Math.min(100, Math.max(0, percentage ?? 0));
  const angle = (value / 100) * 360;
  const cap: ViewStyle = {
    marginTop: EDGE,
    width: STROKE,
    height: STROKE,
    borderRadius: STROKE / 2,
    backgroundColor: colour,
  };
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value), text: spoken(attendance) }}
      style={{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        style={{
          position: 'absolute',
          top: EDGE,
          left: EDGE,
          right: EDGE,
          bottom: EDGE,
          borderRadius: HALF,
          borderWidth: STROKE,
          borderColor: c.subtle,
        }}
      />
      {value > 0 ? (
        <View style={{ position: 'absolute', width: SIZE, height: SIZE }}>
          <RingHalf side="right" angle={Math.min(angle, 180) - 180} colour={colour} />
          {angle > 180 ? <RingHalf side="left" angle={angle - 360} colour={colour} /> : null}
          {value < 100 ? (
            <>
              <AtAngle angle={0} style={cap} />
              <AtAngle angle={angle} style={cap} />
            </>
          ) : null}
        </View>
      ) : null}
      <AtAngle
        angle={(threshold / 100) * 360}
        style={{ width: 3, height: 20, borderRadius: 2, backgroundColor: c.ink }}
      />
      <T
        maxFontSizeMultiplier={1.2}
        style={{
          fontSize: 26,
          lineHeight: 32,
          fontWeight: '600',
          letterSpacing: -0.6,
          fontVariant: ['tabular-nums'],
        }}
      >
        {percentage === null ? '–' : `${percentage}%`}
      </T>
      <T variant="small" maxFontSizeMultiplier={1.2} style={{ marginTop: 2 }}>
        required {threshold}%
      </T>
    </View>
  );
}

/** Money paid against the whole fee. */
export function FeeMeter({ paid, balance }: { paid: number; balance: number }) {
  const { c } = useTheme();
  const total = paid + balance;
  const share = total > 0 ? Math.min(100, Math.max(0, (paid / total) * 100)) : 0;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Fees paid"
      accessibilityValue={{
        min: 0,
        max: 100,
        now: Math.round(share),
        text: `${formatMoney(paid)} paid, ${formatMoney(balance)} still to pay`,
      }}
      style={{ gap: 8 }}
    >
      <View
        style={{
          height: 12,
          borderRadius: 6,
          overflow: 'hidden',
          backgroundColor: c.accent.soft,
        }}
      >
        <View
          style={{
            width: `${share}%`,
            height: '100%',
            borderRadius: 6,
            backgroundColor: c.success,
          }}
        />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <T variant="small">{formatMoney(paid)} paid</T>
        <T variant="small">{formatMoney(balance)} still to pay</T>
      </View>
    </View>
  );
}

/** Horizontal bars with a name on the left and the figure on the right. */
export function BarList({
  label,
  data,
  max = 100,
}: {
  label: string;
  data: { key: string; label: string; value: number; display: string; tone?: Tone }[];
  max?: number;
}) {
  const { c } = useTheme();
  return (
    <View accessibilityLabel={label} style={{ gap: 10 }}>
      {data.map((d) => (
        <View key={d.key} accessible accessibilityLabel={`${d.label}: ${d.display}`}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              gap: 12,
              marginBottom: 4,
            }}
          >
            <T variant="small" color={c.ink} numberOfLines={1} style={{ flexShrink: 1 }}>
              {d.label}
            </T>
            <T variant="small" color={c.ink} style={{ fontWeight: '500' }}>
              {d.display}
            </T>
          </View>
          <View
            style={{ height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: c.subtle }}
          >
            <View
              style={{
                width: `${max > 0 ? Math.min(100, Math.max(0, (d.value / max) * 100)) : 0}%`,
                height: '100%',
                borderRadius: 5,
                backgroundColor: d.tone === 'danger' ? c.danger : c.brand[500],
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
