import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

/**
 * Whether the user asked for less motion: the OS setting on native (and changes to it), the
 * `prefers-reduced-motion` media query on the web. Read inside effects only, so the static export
 * never touches `window`; the first render assumes motion is fine.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      const update = () => setReduced(query.matches);
      update();
      query.addEventListener('change', update);
      return () => query.removeEventListener('change', update);
    }
    let active = true;
    // (Promise.resolve: tolerant of a stubbed AccessibilityInfo in tests.)
    Promise.resolve(AccessibilityInfo.isReduceMotionEnabled()).then(
      (enabled) => {
        if (active) setReduced(enabled);
      },
      () => {},
    );
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);

  return reduced;
}
