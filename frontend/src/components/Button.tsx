import {
  useImperativeHandle,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type Ref,
} from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { usePressFeedback } from '@/components/usePressFeedback';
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
  /**
   * `compact` is lighter to look at (a 32 px high shape) for a row of actions inside a card. The
   * pressable around it is still at least 44 x 44: only what is drawn is smaller, so the target
   * is as easy to hit and the rows around it are not any tighter.
   */
  size?: 'default' | 'compact';
  /** `compact` only: the drawn shape fills the width it is given, so that two buttons side by side are one size. */
  fill?: boolean;
  /** A small glyph before the label, in the label's colour. Left out by default. */
  icon?: ComponentProps<typeof Icon>['name'];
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
  size = 'default',
  fill = false,
  icon,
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
  const feedback = usePressFeedback(!off);
  const compact = size === 'compact';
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
      onPressIn={feedback.onPressIn}
      onPressOut={feedback.onPressOut}
      style={[styles.target, off && styles.targetOff]}
    >
      {({ pressed }) => {
        const tint = off
          ? 'muted'
          : primary
            ? 'onPrimary'
            : ghost && tone === 'danger'
              ? 'error'
              : pressed
                ? 'onPrimarySoft'
                : 'primary';
        const ink = colors[tint];
        return (
          <Animated.View
            style={[
              styles.base,
              compact && styles.compact,
              compact && fill && styles.compactFill,
              primary ? styles.primary : ghost ? styles.ghost : styles.secondary,
              danger && styles.danger,
              pressed &&
                !off &&
                (primary
                  ? danger
                    ? styles.dangerPressed
                    : styles.primaryPressed
                  : styles.softPressed),
              off && (ghost ? styles.ghostOff : styles.off),
              feedback.style,
            ]}
          >
            {loading ? (
              <ActivityIndicator color={colors.muted} style={styles.spinner} aria-hidden />
            ) : null}
            {icon ? (
              <View style={styles.icon}>
                <Icon name={icon} size={18} color={ink} />
              </View>
            ) : null}
            <Text variant="label" color={tint} style={icon ? styles.withIcon : undefined}>
              {label}
            </Text>
          </Animated.View>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The touch target: always at least 44 px high, whatever is drawn inside it.
  target: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    justifyContent: 'center',
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  targetOff: { cursor: 'auto' },
  // No `flexGrow`: the target is a column, so it would grow the drawn shape in HEIGHT. Yoga (native) can
  // measure a content-sized column with the room left as an upper bound and give it all to a
  // growing child (the button filled the screen on a phone); the web does not. The width is
  // the default cross-axis stretch, the height is `minHeight` plus what the label needs.
  base: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: spacing.lg,
    // Pills are for badges and choices; an action is a rounded rectangle.
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  compact: { alignSelf: 'center', minHeight: 32, paddingHorizontal: spacing.md },
  compactFill: { alignSelf: 'stretch' },
  spinner: { marginRight: spacing.sm },
  icon: { marginRight: spacing.sm },
  // With a glyph beside it a long label may wrap rather than push the button wider than its room.
  withIcon: { flexShrink: 1, textAlign: 'center' },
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
  },
  ghostOff: {},
});
