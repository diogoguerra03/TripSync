import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

import { duration, easing, useMotion, useMotionReady } from '@/theme';

const useNativeDriver = Platform.OS !== 'web';
const curve = Easing.bezier(...easing.standard);

/**
 * An animated number that glides to `target` (a selection indicator moving to another item).
 *
 * - `null` means "not measured yet": the value is not touched, and the caller draws nothing.
 * - The first real target, every target before the page is ready (hydration, first frame) and
 *   every change of `layout` (a resize, another number of items) is applied at once: an indicator
 *   never travels from a wrong place, and opening or reloading a page shows the finished state.
 * - Later changes take `duration.navigation` with the standard curve, or nothing with reduced
 *   motion. A change while a glide runs starts from where the indicator is (Animated stops the
 *   running animation of the value), so rapid selections never queue up or jump back.
 *
 * Only `transform` values are meant to be driven with it, so the native driver can run it.
 */
export function useGlide(target: number | null, layout: unknown = null): Animated.Value {
  const motion = useMotion();
  const ready = useMotionReady();
  const [value] = useState(() => new Animated.Value(target ?? 0));
  const placed = useRef(false);
  const lastLayout = useRef(layout);
  const lastTarget = useRef<number | null>(null);

  useEffect(() => {
    if (target === null) return;
    const relayout = lastLayout.current !== layout;
    lastLayout.current = layout;
    const moved = lastTarget.current !== target;
    lastTarget.current = target;
    const ms = motion.ms(duration.navigation);
    if (!placed.current || relayout || !ready || ms === 0) {
      value.stopAnimation();
      value.setValue(target);
      placed.current = true;
      return;
    }
    // Something else changed (the preference, readiness): the value is already on its way.
    if (!moved) return;
    Animated.timing(value, {
      toValue: target,
      duration: ms,
      easing: curve,
      useNativeDriver,
    }).start();
  }, [target, layout, motion, ready, value]);

  // Nothing keeps running for a component that is gone.
  useEffect(() => () => value.stopAnimation(), [value]);

  return value;
}
