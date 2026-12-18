import { useCallback, useEffect, useRef } from 'react';

import { loadTurnstile, type TurnstileApi } from './script';
import type { TurnstileChallengeProps } from './types';

/** Below this width the "flexible" widget (300 px minimum) would be clipped: the compact one is used. */
const FLEXIBLE_MIN_WIDTH = 300;

/**
 * Web: renders one Turnstile widget in a div and reports its token, expiry and failures. "interaction-only"
 * keeps the form clean: nothing is drawn unless Cloudflare needs the person to do something. One widget per
 * mounted component, removed on unmount (a late script answer after unmount renders nothing), re-armed with
 * `reset` when the gate asks for a fresh challenge. Tokens are only handed to `onToken`: never stored here.
 */
export function TurnstileChallenge({
  siteKey,
  resetSignal,
  onToken,
  onExpired,
  onProblem,
}: TurnstileChallengeProps) {
  const host = useRef<HTMLDivElement | null>(null);
  const widget = useRef<string | null>(null);
  const alive = useRef(true);
  const starting = useRef(false);
  const handlers = useRef({ onToken, onExpired, onProblem });
  useEffect(() => {
    handlers.current = { onToken, onExpired, onProblem };
  });

  const draw = useCallback(
    (api: TurnstileApi) => {
      const el = host.current;
      if (!el || widget.current) return;
      const width = el.getBoundingClientRect().width;
      const id = api.render(el, {
        sitekey: siteKey,
        size: width >= FLEXIBLE_MIN_WIDTH || width === 0 ? 'flexible' : 'compact',
        appearance: 'interaction-only',
        theme: 'light',
        // The gate decides when to start over; nothing loops by itself.
        retry: 'never',
        'refresh-expired': 'manual',
        callback: (token) => handlers.current.onToken(token),
        'expired-callback': () => handlers.current.onExpired(),
        'error-callback': () => {
          handlers.current.onProblem('challenge');
          return true;
        },
        'timeout-callback': () => handlers.current.onProblem('challenge'),
        'unsupported-callback': () => handlers.current.onProblem('challenge'),
      });
      if (id === undefined) handlers.current.onProblem('challenge');
      else widget.current = id;
    },
    [siteKey],
  );

  const start = useCallback(async () => {
    if (starting.current || widget.current) return;
    starting.current = true;
    try {
      const api = await loadTurnstile();
      if (alive.current) draw(api);
    } catch {
      if (alive.current) handlers.current.onProblem('script');
    } finally {
      starting.current = false;
    }
  }, [draw]);

  useEffect(() => {
    alive.current = true;
    void start();
    return () => {
      alive.current = false;
      if (widget.current) {
        try {
          window.turnstile?.remove(widget.current);
        } catch {
          // The widget is gone either way.
        }
        widget.current = null;
      }
    };
  }, [start]);

  const seen = useRef(resetSignal);
  useEffect(() => {
    if (seen.current === resetSignal) return;
    seen.current = resetSignal;
    if (!widget.current) {
      void start(); // the script or the first render failed: try the whole thing again
      return;
    }
    try {
      window.turnstile?.reset(widget.current);
    } catch {
      handlers.current.onProblem('challenge');
    }
  }, [resetSignal, start]);

  return <div ref={host} data-testid="turnstile-host" />;
}
