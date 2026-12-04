import { supabase } from '@/lib/supabase';

import { messageForAuthError, NETWORK_MESSAGE } from './AuthProvider';

/**
 * The way back from Google (sign-in and sign-up are one flow, Supabase OAuth with PKCE; it starts in
 * `AuthProvider.signInWithGoogle`). Google returns to Supabase, which returns to /auth/callback with
 * a one-time code that only this browser can exchange (it holds the verifier). The session then
 * arrives like any other, through the auth state listener of `AuthProvider`. Linking to an existing
 * account with the same verified email is Supabase's job: nothing here looks at email addresses.
 *
 * Nothing from the provider or the address is ever shown or logged: messages are picked by code.
 */

export const GOOGLE_FAILED_MESSAGE = 'We could not sign you in with Google. Please try again.';
export const GOOGLE_EXPIRED_MESSAGE =
  'This sign-in attempt expired or was already used. Please try again from this browser.';
export const GOOGLE_CANCELLED_MESSAGE = 'You cancelled Google sign-in. Nothing was changed.';

export type OAuthFailure = { ok: false; cancelled: boolean; message: string };
export type OAuthOutcome = { ok: true } | OAuthFailure;

const failure = (message: string, cancelled = false): OAuthFailure => ({
  ok: false,
  cancelled,
  message,
});

/** Codes meaning the attempt itself is stale: starting again is the way out. */
const STALE_CODES = new Set([
  'bad_code_verifier',
  'bad_oauth_callback',
  'bad_oauth_state',
  'flow_state_expired',
  'flow_state_not_found',
  'pkce_code_verifier_not_found',
]);

type Params = Record<string, string | string[] | undefined>;

export type CallbackRequest =
  { kind: 'code'; code: string } | { kind: 'failed'; failure: OAuthFailure } | { kind: 'empty' };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Reads what came back: from the query, or from the fragment (`#` in the router's params). */
export function readCallback(params: Params): CallbackRequest {
  const fragment = new URLSearchParams(first(params['#'])?.replace(/^#/, '') ?? '');
  const read = (name: string) => first(params[name]) || fragment.get(name) || undefined;

  const error = read('error');
  const errorCode = read('error_code');
  if (error || errorCode) {
    // Declining at Google comes back as a bare access_denied; refusals by Supabase carry a code.
    if (error === 'access_denied' && !errorCode) {
      return { kind: 'failed', failure: failure(GOOGLE_CANCELLED_MESSAGE, true) };
    }
    const stale = errorCode !== undefined && STALE_CODES.has(errorCode);
    return {
      kind: 'failed',
      failure: failure(stale ? GOOGLE_EXPIRED_MESSAGE : GOOGLE_FAILED_MESSAGE),
    };
  }
  const code = read('code');
  return code ? { kind: 'code', code } : { kind: 'empty' };
}

async function exchange(code: string): Promise<OAuthOutcome> {
  try {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return { ok: true };
    const specific = messageForAuthError(error);
    if (specific) return failure(specific);
    const stale =
      error.name === 'AuthPKCECodeVerifierMissingError' ||
      (typeof error.code === 'string' && STALE_CODES.has(error.code));
    return failure(stale ? GOOGLE_EXPIRED_MESSAGE : GOOGLE_FAILED_MESSAGE);
  } catch {
    return failure(NETWORK_MESSAGE);
  }
}

let latest: { code: string; outcome: Promise<OAuthOutcome> } | null = null;

/**
 * Exchanges a code exactly once: a second call for the same code (a remount, a double effect) gets
 * the same answer instead of spending the code again.
 */
export function completeOAuthSignIn(code: string): Promise<OAuthOutcome> {
  if (latest?.code === code) return latest.outcome;
  const attempt = { code, outcome: exchange(code) };
  latest = attempt;
  // A used code cannot sign anyone in again (for example by going back to it after logging out).
  void attempt.outcome.then((result) => {
    if (result.ok) attempt.outcome = Promise.resolve(failure(GOOGLE_EXPIRED_MESSAGE));
  });
  return attempt.outcome;
}
