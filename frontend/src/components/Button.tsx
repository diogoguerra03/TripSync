import { useImperativeHandle, useRef, type ComponentRef, type Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, type View } from 'react-native';

import { Text } from '@/components/Text';
import { useWebBusy } from '@/components/useWebBusy';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

type Variant = 'primary' | 'secondary' | 'ghost';

type ButtonProps = {
  label: string;
  /** `danger` paints a primary button in the error color (a destructive action), or only the
   * text of a `ghost` one (a destructive action that should not stand out). */
  tone?: 'default' | 'danger';
  /** The pressable itself, e.g. to move focus to it. */
  ref?: Ref<ComponentRef<typeof View>>;
  onPress?: () => void;
  /** `ghost` has no fill and no outline, for the least prominent action. */
  variant?: Variant;
  /** Muted, not pressable, and announced as disabled to screen readers. */
  disabled?: boolean;
  /** Shows a spinner, announces a busy state and ignores presses while an action is running. */
  loading?: boolean;
  /**
   * Cannot be used right now, but keeps the keyboard focus: for a button that stops being usable
   * while it is the one being pressed (e.g. Save once everything is saved).
   */
  inactive?: boolean;
  /** For a button that shows or hides something: whether it is showing. */
  expanded?: boolean;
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
  inactive = false,
  expanded,
  accessibilityHint,
  accessibilityLabel,
}: ButtonProps) {
  const primary = variant === 'primary';
  const ghost = variant === 'ghost';
  const off = disabledProp || loading || inactive;
  const danger = primary && tone === 'danger';
  // While loading the element is NOT disabled, even if the caller says it is: on the web that
  // would throw the keyboard focus (often on this very button) back to the top of the page. It
  // only ignores presses, and `useWebBusy` says so to assistive technology.
  const blocked = disabledProp && !loading;
  const node = useRef<ComponentRef<typeof View>>(null);
  useImperativeHandle(ref, () => node.current as ComponentRef<typeof View>, []);
  useWebBusy(node, loading || inactive, blocked);
  return (
    <Pressable
      ref={node}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy: loading, expanded }}
      aria-busy={loading}
      aria-expanded={expanded}
      disabled={blocked || undefined}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [
        styles.base,
        primary ? styles.primary : ghost ? styles.ghost : styles.secondary,
        danger && styles.danger,
        pressed &&
          !off &&
          (primary ? (danger ? styles.dangerPressed : styles.primaryPressed) : styles.softPressed),
        off && (ghost ? styles.ghostOff : styles.off),
      ]}
    >
      {({ pressed }) => (
        <>
          {loading ? (
            <ActivityIndicator color={colors.muted} style={styles.spinner} aria-hidden />
          ) : null}
          <Text
            variant="label"
            color={
              off
                ? 'muted'
                : primary
                  ? 'onPrimary'
                  : ghost && tone === 'danger'
                    ? 'error'
                    : pressed
                      ? 'onPrimarySoft'
                      : 'primary'
            }
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: spacing.lg,
    // Pills are for badges and choices; an action is a rounded rectangle.
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    cursor: 'pointer',
  },
  spinner: { marginRight: spacing.sm },
  primary: { backgroundColor: colors.primary },
  primaryPressed: { backgroundColor: colors.primaryPressed },
  danger: { backgroundColor: colors.error },
  dangerPressed: { backgroundColor: colors.errorPressed },
  secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.primary },
  ghost: { backgroundColor: 'transparent' },
  softPressed: { backgroundColor: colors.primarySoft },
  off: {
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    cursor: 'auto',
  },
  ghostOff: { cursor: 'auto' },
});
