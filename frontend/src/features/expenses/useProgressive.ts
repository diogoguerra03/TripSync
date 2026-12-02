import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** How many rows of a long list are mounted at once. */
export const BATCH = 40;

/**
 * How much of a long list to show now: a batch, then another in each following turn until all of it
 * is there. Mounting up to 1000 rows at once held the browser for about half a second. Everything is
 * still shown; rows have to be memoised, so that each turn only pays for its own.
 */
export function useProgressive(total: number): number {
  const [count, setCount] = useState(BATCH);
  // A list that shrank (emptied, filtered, hidden) forgets the rows it no longer has: when they
  // come back they must not all mount at once.
  const ceiling = Math.max(BATCH, Math.ceil(total / BATCH) * BATCH);
  if (count > ceiling) setCount(ceiling);
  useEffect(() => {
    if (count >= total) return;
    const timer = setTimeout(() => setCount((shown) => shown + BATCH), 0);
    return () => clearTimeout(timer);
  }, [count, total]);
  return Math.min(count, total);
}

/** A callback that keeps its identity and always runs the latest one: for memoised rows. */
export function useStable<A extends unknown[], R>(callback: (...args: A) => R) {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}
