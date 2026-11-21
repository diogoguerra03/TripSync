import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, radii, shadows, spacing } from '@/theme';

import type { ToastInternal } from './toastContext';
import type { ToastItem } from './toastState';
import { ANIMATION_MS } from './toastTypes';
import { variantStyles } from './variants';

const useNativeDriver = Platform.OS !== 'web';
/** A toast older than this that is drawn again (it moved viewport) does not animate in again. */
const FRESH_MS = 400;
const SLIDE = -8;

type ToastProps = {
  item: ToastItem;
  timing: ToastInternal['timing'];
  /** Start the exit animation. */
  onDismiss: (id: string) => void;
  /** The exit animation is over: take it off the screen. */
  onGone: (id: string) => void;
  reducedMotion: boolean;
  /** False while the app is in the background: the clock waits. */
  appActive: boolean;
};

/**
 * One toast. It owns its clock: a timed toast dismisses itself after `duration`, unless the pointer
 * is over it, focus is inside it or the app is in the background, which pause the clock (and the
 * progress bar). Persistent toasts have neither clock nor bar. Every timer and animation is
 * cleaned up when it leaves or unmounts.
 */
export function Toast({ item, timing, onDismiss, onGone, reducedMotion, appActive }: ToastProps) {
  const { id, title, description, variant, duration, rev, leaving } = item;
  const look = variantStyles[variant];
  const isError = variant === 'error';
  const timed = duration !== null;

  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused || !appActive;

  // Entrance and exit: opacity, plus a short slide unless motion is reduced.
  const [fresh] = useState(() => Date.now() - item.createdAt < FRESH_MS);
  const [opacity] = useState(() => new Animated.Value(fresh ? 0 : 1));
  const [offset] = useState(() => new Animated.Value(fresh && !reducedMotion ? SLIDE : 0));
  useEffect(() => {
    if (leaving) return;
    const animation = Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: ANIMATION_MS, useNativeDriver }),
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
      Animated.timing(opacity, { toValue: 0, duration: ANIMATION_MS, useNativeDriver }),
      Animated.timing(offset, {
        toValue: reducedMotion ? 0 : SLIDE,
        duration: reducedMotion ? 0 : ANIMATION_MS,
        useNativeDriver,
      }),
    ]);
    animation.start();
    const done = setTimeout(() => onGone(id), ANIMATION_MS);
    return () => {
      animation.stop();
      clearTimeout(done);
    };
  }, [leaving, id, onGone, opacity, offset, reducedMotion]);

  // The clock. `remaining` survives pauses and a move to another viewport (see `timing`).
  const [progress] = useState(() => new Animated.Value(1));
  const remaining = useRef(duration ?? 0);
  const seenRev = useRef<number | null>(null);
  useEffect(() => {
    if (duration === null || leaving) return;
    if (seenRev.current !== rev) {
      // First run, or replaced by a toast with the same id: a full lifetime (unless this is the
      // same toast moving to another viewport, which carries on with the time it had left).
      const kept = seenRev.current === null ? timing.current.get(id) : undefined;
      remaining.current = kept && kept.rev === rev ? kept.remaining : duration;
      seenRev.current = rev;
    }
    if (paused) return;
    const store = timing.current;
    const startedAt = Date.now();
    const timer = setTimeout(() => onDismiss(id), remaining.current);
    let bar: Animated.CompositeAnimation | undefined;
    if (!reducedMotion) {
      progress.setValue(remaining.current / duration);
      bar = Animated.timing(progress, {
        toValue: 0,
        duration: remaining.current,
        easing: Easing.linear,
        useNativeDriver,
      });
      bar.start();
    }
    return () => {
      clearTimeout(timer);
      bar?.stop();
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
      store.set(id, { rev, remaining: remaining.current });
    };
  }, [duration, id, leaving, onDismiss, paused, progress, reducedMotion, rev, timing]);

  return (
    <Animated.View
      style={{ opacity, transform: [{ translateY: offset }] }}
      testID={`toast-${id}`}
      // Web: a live region, announced without taking focus. (Native announces from the provider.)
      {...(Platform.OS === 'web'
        ? {
            role: isError ? 'alert' : 'status',
            'aria-live': isError ? 'assertive' : 'polite',
            'aria-atomic': true,
          }
        : {})}
    >
      <View
        testID={`toast-card-${id}`}
        style={[styles.card, shadows.md]}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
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
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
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
