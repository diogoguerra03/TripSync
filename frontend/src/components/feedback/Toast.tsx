import { useEffect, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, radii, shadows, spacing } from '@/theme';

import type { ToastItem } from './toastState';
import { timeLeft } from './toastState';
import { ANIMATION_MS } from './toastTypes';
import { variantStyles } from './variants';

const useNativeDriver = Platform.OS !== 'web';
/** A toast older than this that is drawn again (it moved viewport) does not animate in again. */
const FRESH_MS = 400;
const SLIDE = -8;

type ToastProps = {
  item: ToastItem;
  /** Start the exit animation. */
  onDismiss: (id: string) => void;
  /** The pointer or focus entered (true) or left (false) the toast. */
  onHold: (id: string, source: 'hover' | 'focus', value: boolean) => void;
  reducedMotion: boolean;
};

/** How much of its lifetime a toast has left, 0 to 1. */
function fractionLeft(item: ToastItem): number {
  const left = timeLeft(item, Date.now());
  if (left === null || !item.duration) return 1;
  return Math.min(1, Math.max(0, left / item.duration));
}

/**
 * One toast, drawn from the state it is given: it owns no clock and no timer. The provider keeps
 * the time left and the pause state (hover and focus are reported to it), and removes the toast
 * after its exit animation; this component only animates: the entrance and exit, and a progress
 * bar that is derived from the stored time left, so a toast that appears in another viewport
 * (this one just mounted) continues from where it was, and a paused one stands still.
 */
export function Toast({ item, onDismiss, onHold, reducedMotion }: ToastProps) {
  const { id, title, description, variant, duration, leaving, remaining, since } = item;
  const look = variantStyles[variant];
  const timed = duration !== null;

  // Entrance and exit: opacity, plus a short slide unless motion is reduced.
  const [fresh] = useState(() => Date.now() - item.createdAt < FRESH_MS);
  const [opacity] = useState(() => new Animated.Value(fresh ? 0 : 1));
  const [offset] = useState(() => new Animated.Value(fresh && !reducedMotion ? SLIDE : 0));
  useEffect(() => {
    if (leaving) return;
    const animation = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: reducedMotion ? 0 : ANIMATION_MS,
        useNativeDriver,
      }),
      Animated.timing(offset, {
        toValue: 0,
        duration: reducedMotion ? 0 : ANIMATION_MS,
        useNativeDriver,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [leaving, opacity, offset, reducedMotion]);
  useEffect(() => {
    if (!leaving) return;
    const animation = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 0,
        duration: reducedMotion ? 0 : ANIMATION_MS,
        useNativeDriver,
      }),
      Animated.timing(offset, {
        toValue: reducedMotion ? 0 : SLIDE,
        duration: reducedMotion ? 0 : ANIMATION_MS,
        useNativeDriver,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [leaving, opacity, offset, reducedMotion]);

  // The progress bar follows the stored clock: it starts from the time left right now whenever
  // the clock starts, stops or is replaced (and when this toast is first drawn), runs down while
  // the clock runs and stands still while it is paused.
  const [progress] = useState(() => new Animated.Value(fractionLeft(item)));
  useEffect(() => {
    if (!duration || reducedMotion) return;
    const left = timeLeft({ remaining, since }, Date.now()) ?? 0;
    progress.setValue(Math.min(1, left / duration));
    if (leaving || since === null || left <= 0) return;
    const bar = Animated.timing(progress, {
      toValue: 0,
      duration: left,
      easing: Easing.linear,
      useNativeDriver,
    });
    bar.start();
    return () => bar.stop();
  }, [duration, leaving, reducedMotion, remaining, since, progress]);

  // Whatever held the clock here (a pointer, focus) is gone when this toast is no longer drawn
  // (it moved to another viewport, or left): release it, or the toast could never expire.
  useEffect(
    () => () => {
      onHold(id, 'hover', false);
      onHold(id, 'focus', false);
    },
    [id, onHold],
  );

  return (
    <Animated.View
      style={{ opacity, transform: [{ translateY: offset }] }}
      // Not a live region: what is announced, and how, is the provider's business (the persistent
      // live regions on the web, `announceForAccessibility` natively), so nothing is read twice.
      testID={`toast-${id}`}
    >
      <View
        testID={`toast-card-${id}`}
        style={[styles.card, shadows.md]}
        onPointerEnter={() => onHold(id, 'hover', true)}
        onPointerLeave={() => onHold(id, 'hover', false)}
      >
        <View style={styles.row}>
          <View style={[styles.circle, { backgroundColor: look.tint }]}>
            <Icon name={look.icon} size={22} color={look.color} />
          </View>
          <View style={styles.text}>
            <Text variant="label" numberOfLines={2}>
              {title}
            </Text>
            {description ? (
              <Text variant="caption" color="muted" numberOfLines={3}>
                {description}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss notification"
            onPress={() => onDismiss(id)}
            onFocus={() => onHold(id, 'focus', true)}
            onBlur={() => onHold(id, 'focus', false)}
            style={({ pressed }) => [styles.close, pressed && styles.closePressed]}
          >
            <Icon name="close" size={20} color={colors.muted} />
          </Pressable>
        </View>
        {timed && !reducedMotion ? (
          <View style={styles.track} aria-hidden testID={`toast-progress-${id}`}>
            <Animated.View
              style={[
                styles.bar,
                { backgroundColor: look.color, transform: [{ scaleX: progress }] },
              ]}
            />
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    paddingVertical: spacing.md,
  },
  circle: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, minWidth: 0, gap: 2, paddingTop: spacing.xs },
  // 44 dp target; the negative margins keep the card compact around it.
  close: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    marginVertical: -spacing.sm,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  closePressed: { backgroundColor: colors.surfaceMuted },
  track: { height: 3, backgroundColor: colors.surfaceMuted },
  bar: { height: 3, width: '100%', transformOrigin: 'left', opacity: 0.7 },
});
