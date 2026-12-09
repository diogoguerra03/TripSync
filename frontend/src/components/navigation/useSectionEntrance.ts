import { useEffect, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

import { duration, easing, useMotion, useMotionReady } from '@/theme';

const useNativeDriver = Platform.OS !== 'web';
const curve = Easing.bezier(...easing.enter);

type Entrance<T> = { value: T; opacity: Animated.Value; x: Animated.Value };

/**
 * The entrance of a section that has just been chosen: it fades in while sliding 12 px from the
 * side it comes from (a later section from the right, an earlier one from the left), over
 * `duration.navigation`. The section that was shown is hidden at once, so it can neither be seen
 * nor reached during the entrance.
 *
 * The entrance is decided while rendering the change, so the section's first frame is already
 * the start of it (never a full frame and then a jump back). Its style exists only while it runs:
 * at rest a section has no transform and no opacity of its own. Nothing runs for the section a
 * page opens on, before the page is ready, or with reduced motion. Choosing again mid-way simply
 * starts the next entrance; sections stay mounted (nothing is remounted to be animated).
 *
 * `order` lists the sections in the order they are drawn, for the direction.
 */
export function useSectionEntrance<T>(value: T, order: readonly T[]) {
  const motion = useMotion();
  const ready = useMotionReady();
  const [shown, setShown] = useState(value);
  const [entrance, setEntrance] = useState<Entrance<T> | null>(null);
  if (shown !== value) {
    setShown(value);
    const side = Math.sign(order.indexOf(value) - order.indexOf(shown));
    setEntrance(
      ready && !motion.reduced
        ? {
            value,
            opacity: new Animated.Value(0),
            x: new Animated.Value(side * motion.distance()),
          }
        : null,
    );
  }

  useEffect(() => {
    if (!entrance) return;
    const ms = duration.navigation;
    const run = Animated.parallel([
      Animated.timing(entrance.opacity, {
        toValue: 1,
        duration: ms,
        easing: curve,
        useNativeDriver,
      }),
      Animated.timing(entrance.x, { toValue: 0, duration: ms, easing: curve, useNativeDriver }),
    ]);
    run.start(({ finished }) => {
      if (finished) setEntrance((current) => (current === entrance ? null : current));
    });
    return () => run.stop();
  }, [entrance]);

  /** The extra style of a section: only the one entering has any. */
  return (section: T) =>
    entrance && entrance.value === section
      ? { opacity: entrance.opacity, transform: [{ translateX: entrance.x }] }
      : null;
}
