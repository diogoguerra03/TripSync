import { useEffect } from 'react';

import type { TurnstileChallengeProps } from './types';

/**
 * Native (Android, iOS): not supported yet. Cloudflare has no native widget: it runs in a WebView on a page
 * served from a hostname the widget allows (see docs/TURNSTILE.md, "Native"). Until that is built and checked
 * on a real device this reports the problem at once, so a build that has the challenge turned on refuses to
 * submit protected forms instead of sending them without a token.
 */
export function TurnstileChallenge({ onProblem }: TurnstileChallengeProps) {
  useEffect(() => {
    onProblem('unsupported');
  }, [onProblem]);
  return null;
}
