/** Inputs for login and account creation: password with Show/Hide, 6-box code, steps. */
import { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { Field, T } from '@/components/ui';
import { passwordStrength } from '@/lib/signupForm';
import { useTheme } from '@/lib/theme';

export function PasswordField({
  label,
  error,
  hint,
  showStrength,
  value,
  ...input
}: {
  label: string;
  error?: string | null;
  hint?: string;
  showStrength?: boolean;
  value: string;
} & Omit<TextInputProps, 'secureTextEntry' | 'value'>) {
  const { c } = useTheme();
  const [visible, setVisible] = useState(false);
  const strength = showStrength ? passwordStrength(value) : null;
  const color = strength === 'Strong' ? c.success : strength === 'Okay' ? c.warning : c.danger;
  return (
    <View style={{ gap: 4 }}>
      <Field
        label={label}
        value={value}
        error={error}
        hint={hint}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        {...input}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        {strength ? (
          <T variant="small" color={color} accessibilityLiveRegion="polite">
            Password strength: {strength}
          </T>
        ) : (
          <View />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`
          }
          onPress={() => setVisible((v) => !v)}
          hitSlop={8}
        >
          <T variant="label" color={c.brand[700]}>
            {visible ? 'Hide' : 'Show'}
          </T>
        </Pressable>
      </View>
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
                height: 54,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.control,
                borderWidth: active || error ? 2 : 1,
                borderColor: error ? c.danger : active ? c.brand[600] : c['line-strong'],
                backgroundColor: c.surface,
              }}
            >
              <T variant="heading">{value[i] ?? ''}</T>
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
        <T variant="small" color={c.danger} accessibilityLiveRegion="polite">
          {error}
        </T>
      ) : null}
    </View>
  );
}

export function Steps({ steps, current }: { steps: string[]; current: number }) {
  const { c } = useTheme();
  return (
    <View
      style={{ gap: 6 }}
      accessible
      accessibilityLabel={`Step ${current + 1} of ${steps.length}: ${steps[current]}`}
    >
      <T variant="small">
        Step {current + 1} of {steps.length}: {steps[current]}
      </T>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {steps.map((name, i) => (
          <View
            key={name}
            style={{
              flex: 1,
              height: 5,
              borderRadius: 3,
              backgroundColor: i < current ? c.brand[700] : i === current ? c.gold[500] : c.line,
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
