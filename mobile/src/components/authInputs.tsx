/** Inputs for login and account creation: password with Show/Hide, 6-box code, steps. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Pressable,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { Field, T, TextLink, alpha } from '@/components/ui';
import { passwordStrength } from '@/lib/signupForm';
import { useTheme } from '@/lib/theme';

const BARS = { Weak: 1, Okay: 2, Strong: 3 } as const;

/** Password with Show/Hide beside its label and, for a new one, a meter of three bars. */
export function PasswordField({
  label,
  labelAction,
  showStrength,
  value,
  ...input
}: {
  label: string;
  labelAction?: ReactNode;
  error?: string | null;
  hint?: string;
  showStrength?: boolean;
  value: string;
} & Omit<TextInputProps, 'secureTextEntry' | 'value'>) {
  const { c } = useTheme();
  const [visible, setVisible] = useState(false);
  const strength = showStrength ? passwordStrength(value) : null;
  const colour =
    strength === 'Strong'
      ? c['success-solid']
      : strength === 'Okay'
        ? c['warning-solid']
        : c['danger-solid'];
  return (
    <View style={{ gap: 6 }}>
      <Field
        label={label}
        value={value}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        {...input}
        labelAction={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            {labelAction}
            <TextLink
              tight
              label={visible ? 'Hide' : 'Show'}
              accessibilityLabel={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
              onPress={() => setVisible((v) => !v)}
            />
          </View>
        }
      />
      {strength ? (
        <View
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={`Password strength: ${strength}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
        >
          <View style={{ flex: 1, flexDirection: 'row', gap: 4 }}>
            {[1, 2, 3].map((bar) => (
              <View
                key={bar}
                style={{
                  flex: 1,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: bar <= BARS[strength] ? colour : c.line,
                }}
              />
            ))}
          </View>
          <T variant="small">Password strength: {strength}</T>
        </View>
      ) : null}
    </View>
  );
}

/** Six boxes over one hidden input, so typing, pasting and SMS/email autofill all work. */
export function CodeBoxes({
  value,
  onChange,
  error,
  label = 'Code from the email',
}: {
  value: string;
  onChange(value: string): void;
  error?: string | null;
  label?: string;
}) {
  const { c, radius } = useTheme();
  const input = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ gap: 6 }}>
      <T variant="label">{label}</T>
      <Pressable
        onPress={() => input.current?.focus()}
        accessibilityLabel={`${label}, ${value.length} of 6 digits typed`}
        style={{ flexDirection: 'row', gap: 8 }}
      >
        {Array.from({ length: 6 }, (_, i) => {
          const active = focused && i === Math.min(value.length, 5);
          return (
            <View
              key={i}
              style={{
                flex: 1,
                height: 52,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.control,
                borderWidth: 1,
                borderColor: error ? c.danger : active ? c.brand[600] : c['line-strong'],
                backgroundColor: c.surface,
                ...(active
                  ? { boxShadow: `0 0 0 4px ${alpha(error ? c.danger : c.brand[600], 0.2)}` }
                  : null),
              }}
            >
              <T variant="heading" style={{ fontSize: 18 }}>
                {value[i] ?? ''}
              </T>
            </View>
          );
        })}
      </Pressable>
      <TextInput
        ref={input}
        value={value}
        onChangeText={(text) => onChange(text.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={6}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityLabel={label}
        style={{ position: 'absolute', opacity: 0, height: 1, width: 1 }}
      />
      {error ? (
        <T
          variant="small"
          color={c.danger}
          accessibilityLiveRegion="polite"
          style={{ fontWeight: '500' }}
        >
          {error}
        </T>
      ) : null}
    </View>
  );
}

/** "Step 2 of 3" with a bar per step. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  const { c } = useTheme();
  return (
    <View
      style={{ gap: 8, marginBottom: 4 }}
      accessible
      accessibilityLabel={`Step ${current + 1} of ${steps.length}: ${steps[current]}`}
    >
      <T variant="label" color={c['ink-muted']}>
        Step {current + 1} of {steps.length}: <T variant="label">{steps[current]}</T>
      </T>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {steps.map((name, i) => (
          <View
            key={name}
            style={{
              flex: 1,
              height: 6,
              borderRadius: 3,
              backgroundColor:
                i < current ? c.brand[700] : i === current ? c.accent.strong : c.line,
            }}
          />
        ))}
      </View>
    </View>
  );
}

/** Seconds left until `until` (Date.now() value), ticking once a second. */
export function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}
