import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { View } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';

import { turnstileConfig } from './config';
import { TurnstileChallenge } from './TurnstileChallenge';
import type { CaptchaProblem } from './types';
import { useScreenFocused } from './useScreenFocused';

export const CAPTCHA_NOT_CONFIGURED_MESSAGE =
  'Signing in is unavailable right now because the security check is not set up. Please try again later.';
export const CAPTCHA_UNSUPPORTED_MESSAGE =
  'The security check is not available in this version of the app yet.';
export const CAPTCHA_SCRIPT_MESSAGE =
  'The security check could not be loaded. Check your connection or turn off content blockers for this site, then try again.';
export const CAPTCHA_FAILED_MESSAGE = 'The security check did not complete. Please try again.';
export const CAPTCHA_WAIT_MESSAGE = 'The security check is still running. Try again in a moment.';

/** `shown`: the widget already displays this problem, so the form need not repeat it in its own banner. */
export type CaptchaTake =
  { ok: true; token?: string } | { ok: false; message: string; shown?: boolean };

export type Captcha = {
  /** Whether this build asks for a challenge at all (see `config.ts`). */
  required: boolean;
  /** The widget and its failure notice, to be placed in the form; null when nothing is required. */
  widget: ReactElement | null;
  /**
   * Hands out the current token at most once. After it, the challenge must be restarted with `refresh()`
   * once the request that used it has finished, whatever its outcome. With the challenge off it succeeds
   * with no token; when a token cannot be had it fails with a message to show and consumes nothing.
   */
  take: () => CaptchaTake;
  /** Starts a fresh challenge. Call after every request that used a token. */
  refresh: () => void;
};

const noop = () => {};

const MESSAGES: Record<CaptchaProblem, string> = {
  script: CAPTCHA_SCRIPT_MESSAGE,
  challenge: CAPTCHA_FAILED_MESSAGE,
  unsupported: CAPTCHA_UNSUPPORTED_MESSAGE,
};

/**
 * One challenge for one form. The token lives only in a ref (never state storage, never persisted or
 * logged), is taken once and is never offered again until a new challenge has produced one.
 */
export function useCaptcha(): Captcha {
  const config = useMemo(() => turnstileConfig(), []);
  const focused = useScreenFocused();
  const token = useRef<string | null>(null);
  const problemRef = useRef<CaptchaProblem | null>(null);
  const [problem, setProblem] = useState<CaptchaProblem | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const onToken = useCallback((value: string) => {
    token.current = value;
    problemRef.current = null;
    setProblem(null);
  }, []);
  const restart = useCallback(() => {
    token.current = null;
    problemRef.current = null;
    setProblem(null);
    setResetSignal((n) => n + 1);
  }, []);
  const onProblem = useCallback((next: CaptchaProblem) => {
    token.current = null;
    problemRef.current = next;
    setProblem(next);
  }, []);

  const take = useCallback((): CaptchaTake => {
    if (config.mode === 'off') return { ok: true };
    if (config.mode === 'misconfigured') {
      return { ok: false, message: CAPTCHA_NOT_CONFIGURED_MESSAGE, shown: true };
    }
    if (problemRef.current) {
      return { ok: false, message: MESSAGES[problemRef.current], shown: true };
    }
    const value = token.current;
    if (!value) return { ok: false, message: CAPTCHA_WAIT_MESSAGE };
    token.current = null; // single use: gone before the request is even built
    return { ok: true, token: value };
  }, [config.mode]);

  // A screen that is covered gives up its challenge (Expo Router keeps the screens beneath mounted);
  // a fresh one starts when it is on top again.
  useEffect(() => {
    if (focused) return;
    token.current = null;
    problemRef.current = null;
  }, [focused]);

  // With the challenge off there is nothing to restart (and nothing to re-render).
  const refresh = config.mode === 'on' ? restart : noop;

  let widget: ReactElement | null = null;
  if (config.mode === 'misconfigured') {
    widget = <Banner tone="error" message={CAPTCHA_NOT_CONFIGURED_MESSAGE} />;
  } else if (config.mode === 'on' && focused) {
    widget = (
      <View>
        <TurnstileChallenge
          siteKey={config.siteKey}
          resetSignal={resetSignal}
          onToken={onToken}
          onExpired={restart}
          onProblem={onProblem}
        />
        {problem ? (
          <Banner
            tone="error"
            message={MESSAGES[problem]}
            action={
              problem === 'unsupported' ? undefined : (
                <Button label="Try again" variant="ghost" onPress={restart} />
              )
            }
          />
        ) : null}
      </View>
    );
  }

  return { required: config.mode !== 'off', widget, take, refresh };
}
