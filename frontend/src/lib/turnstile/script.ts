/**
 * Loads Cloudflare's Turnstile script once (web only). Explicit rendering, so nothing is drawn until a widget is
 * rendered by the component. No other script, no retry loop: a failed load rejects, removes its own tag so a
 * later attempt starts clean, and the caller decides (the user presses "Try again").
 */
export type TurnstileRenderOptions = {
  sitekey: string;
  callback: (token: string) => void;
  'expired-callback': () => void;
  'error-callback': (code?: string) => boolean | void;
  'timeout-callback': () => void;
  'unsupported-callback': () => void;
  size: 'flexible' | 'compact' | 'normal';
  appearance: 'always' | 'execute' | 'interaction-only';
  theme: 'light' | 'dark' | 'auto';
  retry: 'auto' | 'never';
  'refresh-expired': 'auto' | 'manual' | 'never';
};

export type TurnstileApi = {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const TURNSTILE_SCRIPT_ID = 'tripsync-turnstile-script';
export const SCRIPT_TIMEOUT_MS = 15_000;

let loading: Promise<TurnstileApi> | null = null;

export function loadTurnstile(timeoutMs: number = SCRIPT_TIMEOUT_MS): Promise<TurnstileApi> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('turnstile needs a browser'));
  }
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    document.getElementById(TURNSTILE_SCRIPT_ID)?.remove(); // a tag left by an earlier failure
    const tag = document.createElement('script');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (reason: string) => {
      clearTimeout(timer);
      tag.remove();
      loading = null;
      reject(new Error(reason));
    };
    tag.id = TURNSTILE_SCRIPT_ID;
    tag.src = TURNSTILE_SCRIPT_SRC;
    tag.async = true;
    tag.defer = true;
    tag.onload = () => {
      clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else fail('turnstile script did not define the API');
    };
    tag.onerror = () => fail('turnstile script could not be loaded');
    timer = setTimeout(() => fail('turnstile script timed out'), timeoutMs);
    document.head.appendChild(tag);
  });
  return loading;
}

/** For tests: forget a loaded or failed script. */
export function resetTurnstileLoader() {
  loading = null;
  if (typeof document !== 'undefined') document.getElementById(TURNSTILE_SCRIPT_ID)?.remove();
}
