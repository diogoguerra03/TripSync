import { useCallback, useEffect, useRef, useState } from 'react';

export type LivePriority = 'polite' | 'assertive';
export type LiveTexts = Record<LivePriority, string>;

/** Time between "the region is there and empty" and the text being written: screen readers only announce a change they saw. */
export const LIVE_WRITE_DELAY_MS = 100;
/** How long a text stays in the region before it is emptied (long enough to be read from the first words). */
export const LIVE_HOLD_MS = 1_500;
/** Pause between one message and the next in the same region, so each is a separate change. */
export const LIVE_GAP_MS = 100;

/**
 * The text for two PERSISTENT live regions, one polite and one assertive (web).
 *
 * A live region that is created together with its content is not reliably announced (NVDA, JAWS
 * and VoiceOver announce changes to a region they already know). So the regions are rendered once,
 * empty, and stay; an announcement is written into the right one after a short delay (empty to
 * filled is a change they see), stays a moment and is emptied again, so the same message can be
 * announced twice. Messages for one region go one after another, never over each other.
 *
 * `reset` forgets everything not yet said (a new session must not read out the old one's text).
 */
export function useLiveAnnouncer() {
  const [texts, setTexts] = useState<LiveTexts>({ polite: '', assertive: '' });
  const queues = useRef<Record<LivePriority, string[]>>({ polite: [], assertive: [] });
  // The message being shown per region, kept so an interrupted run (StrictMode's simulated
  // unmount) can put it back instead of losing it.
  const inFlight = useRef<Record<LivePriority, string | null>>({ polite: null, assertive: null });
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const alive = useRef(false);

  const later = useCallback((ms: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      fn();
    }, ms);
    timers.current.add(timer);
  }, []);

  const pump = useCallback(
    function run(priority: LivePriority) {
      if (!alive.current || inFlight.current[priority] !== null) return;
      const next = queues.current[priority].shift();
      if (next === undefined) return;
      inFlight.current[priority] = next;
      later(LIVE_WRITE_DELAY_MS, () => {
        setTexts((t) => ({ ...t, [priority]: next }));
        later(LIVE_HOLD_MS, () => {
          setTexts((t) => ({ ...t, [priority]: '' }));
          later(LIVE_GAP_MS, () => {
            inFlight.current[priority] = null;
            run(priority);
          });
        });
      });
    },
    [later],
  );

  useEffect(() => {
    alive.current = true;
    const pending = timers.current;
    const queued = queues.current;
    const flying = inFlight.current;
    pump('polite');
    pump('assertive');
    return () => {
      alive.current = false;
      pending.forEach(clearTimeout);
      pending.clear();
      for (const priority of ['polite', 'assertive'] as const) {
        const current = flying[priority];
        if (current !== null) queued[priority].unshift(current);
        flying[priority] = null;
      }
      setTexts({ polite: '', assertive: '' });
    };
  }, [pump]);

  const announce = useCallback(
    (priority: LivePriority, text: string) => {
      queues.current[priority].push(text);
      pump(priority);
    },
    [pump],
  );

  const reset = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current.clear();
    // In place: the unmount cleanup holds on to these very objects.
    queues.current.polite.length = 0;
    queues.current.assertive.length = 0;
    inFlight.current.polite = null;
    inFlight.current.assertive = null;
    setTexts({ polite: '', assertive: '' });
  }, []);

  return { texts, announce, reset };
}
