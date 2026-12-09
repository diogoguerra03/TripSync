import {
  useImperativeHandle,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type Ref,
} from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, type View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { usePressFeedback } from '@/components/usePressFeedback';
import { useWebBusy } from '@/components/useWebBusy';
import { colors, DISABLED_OPACITY, MIN_TOUCH, radii } from '@/theme';

type IconButtonProps = {
  /** The spoken name: an icon alone says nothing. */
  label: string;
  onPress: () => void;
  iconSize?: number;
  /** `neutral` is drawn in the text color (a dialog's Close). */
  tone?: 'primary' | 'neutral';
  disabled?: boolean;
  /**
   * Cannot be used right now, but keeps the keyboard focus: for a control that stops being usable
   * while it is the one being pressed (the last day, the last month, Close during a request).
   */
  inactive?: boolean;
  /** A spinner instead of the icon; presses are ignored and it is announced as busy. */
  loading?: boolean;
  /** Busy without a spinner of its own (one is shown nearby). */
  busy?: boolean;
  /** For a button that opens a menu: whether it is open. */
  expanded?: boolean;
  /** With `expanded`: what opens is not a menu (a calendar shown in the page). */
  disclosure?: boolean;
  ref?: Ref<ComponentRef<typeof View>>;
  /**
   * `compact` draws a 32 px circle. The pressable around it stays 44 x 44, so the target is as
   * easy to hit and the layout is as roomy; only what is drawn is lighter.
   */
  size?: 'default' | 'compact';
} & (
  | { icon: ComponentProps<typeof Icon>['name']; glyph?: never }
  /** A text character in place of an icon (the calendar's arrows). */
  | { glyph: string; icon?: never }
);

/** A round button with only an icon, at the minimum touch size. */
export function IconButton({
  icon,
  glyph,
  label,
  onPress,
  iconSize = 20,
  tone = 'primary',
  disabled = false,
  inactive = false,
  loading = false,
  busy = false,
  expanded,
  disclosure = false,
  ref,
  size = 'default',
}: IconButtonProps) {
  // While busy the button is NOT disabled: on the web that would throw the keyboard focus (which
  // is often on this very button) back to the top of the page. It only ignores presses.
  const waiting = loading || busy;
  const off = disabled || inactive || waiting;
  const neutral = tone === 'neutral';
  const node = useRef<ComponentRef<typeof View>>(null);
  useImperativeHandle(ref, () => node.current as ComponentRef<typeof View>, []);
  useWebBusy(node, waiting || inactive, disabled);
  const feedback = usePressFeedback(!off);
  const compact = size === 'compact';
  return (
    <Pressable
      ref={node}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: waiting, expanded }}
      aria-busy={waiting}
      aria-expanded={expanded}
      aria-haspopup={expanded === undefined || disclosure ? undefined : 'menu'}
      disabled={disabled || undefined}
      onPress={off ? undefined : onPress}
      onPressIn={feedback.onPressIn}
      onPressOut={feedback.onPressOut}
      style={[styles.target, (disabled || inactive || busy) && styles.disabled]}
    >
      {({ pressed }) => (
        <Animated.View
          style={[
            styles.button,
            compact && styles.compact,
            (pressed || expanded) && !off && (neutral ? styles.neutralActive : styles.active),
            feedback.style,
          ]}
        >
          {loading ? (
            <ActivityIndicator color={colors.primary} aria-hidden />
          ) : glyph !== undefined ? (
            <Text variant="heading" color={neutral ? 'text' : 'primary'} aria-hidden>
              {glyph}
            </Text>
          ) : (
            <Icon
              name={icon!}
              size={compact ? Math.min(iconSize, 18) : iconSize}
              color={neutral ? colors.text : colors.primary}
            />
          )}
        </Animated.View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The touch target: 44 x 44 whatever is drawn inside it.
  target: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  button: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compact: { width: 32, height: 32 },
  active: { backgroundColor: colors.primarySoft },
  neutralActive: { backgroundColor: colors.surfaceMuted },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
});
