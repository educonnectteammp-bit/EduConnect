/** The website's frame around sign-in, sign-up and password pages: the name on cream
 * fading into lavender, one white card, and links under it. */
import { shadows } from '@educonnect/ui/tokens';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { alpha, Screen, T } from '@/components/ui';
import { useTheme } from '@/lib/theme';
import { Brand } from './chrome';

export function AuthFrame({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen edges={['top', 'bottom']} gradient centred>
        <View style={{ alignItems: 'center', marginBottom: 12 }}>
          <Brand caption="Students, Parents & Teachers" />
        </View>
        <View
          style={{
            gap: 24,
            padding: 24,
            borderWidth: 1,
            borderRadius: 24,
            borderColor: alpha(c.line, 0.6),
            backgroundColor: c.surface,
            boxShadow: shadows.raised,
          }}
        >
          <View style={{ gap: 8 }}>
            <T variant="title">{title}</T>
            {description ? <T variant="muted">{description}</T> : null}
          </View>
          <View style={{ gap: 16 }}>{children}</View>
        </View>
        {footer ? (
          <View style={{ alignItems: 'center', gap: 8, marginTop: 8 }}>{footer}</View>
        ) : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}
