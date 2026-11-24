import type { ComponentRef, Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, type View } from 'react-native';

import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

type Variant = 'primary' | 'secondary';

type ButtonProps = {
  label: string;
  /** `danger` paints a primary button in the error color (a destructive action). */
  tone?: 'default' | 'danger';
  /** The pressable itself, e.g. to move focus to it. */
  ref?: Ref<ComponentRef<typeof View>>;
  onPress?: () => void;
  variant?: Variant;
  /** Muted, not pressable, and announced as disabled to screen readers. */
  disabled?: boolean;
  /** Shows a spinner, announces a busy state and ignores presses while an action is running. */
  loading?: boolean;
  accessibilityHint?: string;
  /** Overrides the spoken name when the visible label alone is ambiguous (e.g. rows of a list). */
  accessibilityLabel?: string;
};

export function Button({
  label,
  tone = 'default',
  ref,
  onPress,
  variant = 'primary',
  disabled: disabledProp = false,
  loading = false,
  accessibilityHint,
  accessibilityLabel,
}: ButtonProps) {
  const primary = variant === 'primary';
  const disabled = disabledProp || loading;
  const danger = primary && tone === 'danger';
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, busy: loading }}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      style={({ pressed }) => [
        styles.base,
        primary ? styles.primary : styles.secondary,
        danger && styles.danger,
        pressed &&
          !disabled &&
          (primary
            ? danger
              ? styles.dangerPressed
              : styles.primaryPressed
            : styles.secondaryPressed),
        disabled && styles.disabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={colors.muted} style={styles.spinner} aria-hidden />
      ) : null}
      <Text variant="label" color={disabled ? 'muted' : primary ? 'onPrimary' : 'primary'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    cursor: 'pointer',
  },
  spinner: { marginRight: spacing.sm },
  primary: { backgroundColor: colors.primary },
  primaryPressed: { backgroundColor: colors.primaryPressed },
  danger: { backgroundColor: colors.error },
  dangerPressed: { backgroundColor: '#991B1B' },
  secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.primary },
  secondaryPressed: { backgroundColor: colors.primarySoft },
  disabled: {
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    cursor: 'auto',
  },
});
