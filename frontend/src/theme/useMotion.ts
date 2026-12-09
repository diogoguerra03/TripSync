import { useEffect, useMemo, useState } from 'react';

import { duration, PRESS_SCALE, SECTION_DISTANCE } from './motion';
import { useReducedMotion } from './useReducedMotion';

/**
 * What an animation may do right now. With reduced motion every duration is 0 and nothing
 * translates or scales; opacity may still change (a state is still shown), but at once.
 *
 * Use these functions instead of reading the tokens directly, so that the preference is not
 * something each caller has to remember.
 */
export function useMotion() {
  const reduced = useReducedMotion();
  return useMemo(
    () => ({
      reduced,
      /** A duration from the tokens, or 0 when motion is reduced. */
      ms: (value: number) => (reduced ? duration.instant : value),
      /** A distance in px, or 0 when motion is reduced. */
      distance: (value: number = SECTION_DISTANCE) => (reduced ? 0 : value),
      /** A scale, or 1 (no change) when motion is reduced. */
      scale: (value: number = PRESS_SCALE) => (reduced ? 1 : value),
    }),
    [reduced],
  );
}

/**
 * False while the page is being rendered, hydrated and drawn for the first time, true from the
 * frame after. Animations that start "because something appeared" wait for it, so that opening a
 * screen or reloading a page shows the finished state, not a transition.
 */
export function useMotionReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return ready;
}
