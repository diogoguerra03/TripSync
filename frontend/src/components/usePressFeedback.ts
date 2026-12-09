import { useCallback, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

import { duration, easing, PRESS_IN_MS, PRESS_SCALE, useMotion } from '@/theme';

const useNativeDriver = Platform.OS !== 'web';
const curve = Easing.bezier(...easing.standard);

/**
 * Press feedback: what a control looks like under the finger or the pointer is a little smaller
 * (scale 0.97), and it springs back when released. Put `style` on a view *inside* the pressable
 * (not on the pressable itself): the touch target keeps its full size and place, and a transform
 * never moves the layout around it.
 *
 * Nothing runs unless the user presses, so nothing animates during hydration. With reduced motion
 * the control is never scaled (the pressed color still shows).
 */
export function usePressFeedback(enabled: boolean) {
  const { reduced } = useMotion();
  const [scale] = useState(() => new Animated.Value(1));

  const run = useCallback(
    (toValue: number, ms: number) => {
      Animated.timing(scale, { toValue, duration: ms, easing: curve, useNativeDriver }).start();
    },
    [scale],
  );

  const onPressIn = useCallback(() => {
    if (enabled && !reduced) run(PRESS_SCALE, PRESS_IN_MS);
  }, [enabled, reduced, run]);

  const onPressOut = useCallback(() => {
    // Always back to rest, whatever changed while the press was going on (it became disabled, the
    // preference changed).
    if (reduced) scale.setValue(1);
    else run(1, duration.fast);
  }, [reduced, run, scale]);

  return { style: { transform: [{ scale }] }, onPressIn, onPressOut };
}
