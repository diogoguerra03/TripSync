import { isNetworkAuthError } from '@/api/sessionErrors';
import { supabase } from '@/lib/supabase';
import { verifyClient } from '@/lib/supabase/verify';

import {
  messageForAuthError,
  RATE_LIMIT_MESSAGE,
  WEAK_PASSWORD_MESSAGE,
} from '@/features/auth/AuthProvider';

/**
 * Change password for a signed-in account. Passwords stay entirely inside Supabase Auth: no TripSync
 * endpoint ever sees one, and nothing here is logged (messages are chosen by error code).
 *
 * What is, and is not, enforced by the server:
 *  - The CURRENT password is checked by Supabase itself (`signInWithPassword` on a throwaway client that
 *    cannot touch the app's session). That is a real credential check, but it is a separate request
 *    from the update: the update does not depend on it. The same value is also sent as
 *    `current_password`, which Supabase enforces when the project requires it
 *    (GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD).
 *  - When the project asks for reauthentication (the "secure password change" setting) the update fails
 *    with `reauthentication_needed`: a code is then emailed (`reauthenticate()`), and the update is
 *    repeated with that code as `nonce`. That step is enforced by Supabase.
 *  - A password equal to the current one is refused here and by Supabase (`same_password`).
 *  - Supabase does NOT end other sessions by itself. After a successful change the other sessions are
 *    signed out (`signOut({ scope: 'others' })`); access tokens already issued stay valid until they
 *    expire (the JWT expiry of the project, one hour by default) and cannot be recalled.
 *  - The "Password changed" notification email is Supabase's (enabled in its dashboard); TripSync sends none.
 */

export const INVALID_CURRENT_MESSAGE = 'The current password is not correct.';
export const SAME_AS_CURRENT_MESSAGE = 'Choose a password different from your current one.';
export const SESSION_ENDED_MESSAGE =
  'Your session has ended. Sign in again to change your password.';
export const CHANGE_FAILED_MESSAGE = 'We could not change your password. Please try again.';
export const CHANGE_UNCERTAIN_MESSAGE =
  "We couldn't confirm the change. Try signing in with the new password before trying again.";
export const CODE_INVALID_MESSAGE =
  'That code is not correct or has expired. Check it or ask for a new one.';
export const CODE_SENT_MESSAGE = 'We emailed you a code. Enter it to confirm the change.';
export const CODE_NOT_SENT_MESSAGE = "We couldn't send the confirmation code. Please try again.";
export const NETWORK_FAILURE_MESSAGE =
  'Could not reach the server. Check your connection and try again.';

export const CHANGE_TIMEOUT_MS = 20_000;

export type OtherSessions = 'signedOut' | 'unconfirmed';

export type PasswordAccount =
  | { kind: 'password'; email: string }
  /** Signs in only with Google (or another provider): there is no TripSync password to change. */
  | { kind: 'provider' }
  | { kind: 'failed'; message: string };

export type ChangeResult =
  | { ok: true; others: OtherSessions }
  | {
      ok: false;
      message: string;
      field?: 'current' | 'password' | 'code';
      needsCode?: boolean;
      ended?: boolean;
    };

type AuthFailure = { name?: unknown; code?: unknown; status?: unknown };

function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), CHANGE_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Which way this account signs in, asked of Supabase (identities are not in the app's own API). */
export async function loadPasswordAccount(): Promise<PasswordAccount> {
  try {
    const { data, error } = await bounded(supabase.auth.getUser());
    if (error || !data.user) {
      return { kind: 'failed', message: failureMessage(error) };
    }
    const identities = data.user.identities ?? [];
    const email = data.user.email ?? '';
    return identities.some((i) => i.provider === 'email') && email
      ? { kind: 'password', email }
      : { kind: 'provider' };
  } catch {
    return { kind: 'failed', message: NETWORK_FAILURE_MESSAGE };
  }
}

function failureMessage(error: AuthFailure | null): string {
  if (!error) return CHANGE_FAILED_MESSAGE;
  if (error.name === 'AuthSessionMissingError') return SESSION_ENDED_MESSAGE;
  return messageForAuthError(error) ?? CHANGE_FAILED_MESSAGE;
}

/** Whether the typed current password is right, asked of Supabase. */
async function checkCurrent(
  email: string,
  current: string,
  captchaToken?: string,
): Promise<ChangeResult | null> {
  const client = verifyClient();
  try {
    const { error } = await bounded(
      client.auth.signInWithPassword({
        email,
        password: current,
        ...(captchaToken ? { options: { captchaToken } } : {}),
      }),
    );
    if (!error) return null;
    if (error.code === 'invalid_credentials') {
      return { ok: false, message: INVALID_CURRENT_MESSAGE, field: 'current' };
    }
    const specific = messageForAuthError(error);
    return { ok: false, message: specific ?? CHANGE_FAILED_MESSAGE };
  } catch {
    return { ok: false, message: NETWORK_FAILURE_MESSAGE };
  } finally {
    // The throwaway session lives in memory only; drop it at once.
    void client.auth.signOut({ scope: 'local' }).catch(() => {});
  }
}

export async function changePassword(input: {
  email: string;
  current: string;
  next: string;
  /** The emailed code, only on the second attempt. */
  code?: string;
  /**
   * The single-use security-check token for the current-password check (a sign-in request, which Supabase
   * protects when CAPTCHA is on). Not needed on the code step: that attempt makes no sign-in request.
   */
  captchaToken?: string;
}): Promise<ChangeResult> {
  if (input.current === input.next) {
    return { ok: false, message: SAME_AS_CURRENT_MESSAGE, field: 'password' };
  }
  // The code step already proved the current password once; a repeat would only spend an attempt.
  if (!input.code) {
    const wrong = await checkCurrent(input.email, input.current, input.captchaToken);
    if (wrong) return wrong;
  }
  let error: AuthFailure | null;
  try {
    // Not cut off by `bounded`: giving up while the change is on its way would skip signing out the
    // other sessions if it then succeeds.
    ({ error } = await supabase.auth.updateUser({
      password: input.next,
      current_password: input.current,
      ...(input.code ? { nonce: input.code } : {}),
    }));
  } catch {
    return { ok: false, message: CHANGE_UNCERTAIN_MESSAGE };
  }
  if (!error) return { ok: true, others: await signOutOthers() };
  switch (error.code) {
    case 'same_password':
      return { ok: false, message: SAME_AS_CURRENT_MESSAGE, field: 'password' };
    case 'weak_password':
      return { ok: false, message: WEAK_PASSWORD_MESSAGE, field: 'password' };
    case 'reauthentication_needed':
      return requestCode();
    case 'reauthentication_not_valid':
      return { ok: false, message: CODE_INVALID_MESSAGE, field: 'code', needsCode: true };
    case 'current_password_mismatch':
    case 'current_password_required':
      return { ok: false, message: INVALID_CURRENT_MESSAGE, field: 'current' };
  }
  if (error.name === 'AuthSessionMissingError' || error.status === 401) {
    return { ok: false, message: SESSION_ENDED_MESSAGE, ended: true };
  }
  if (error.status === 429) return { ok: false, message: RATE_LIMIT_MESSAGE };
  if (isNetworkAuthError(error) || (typeof error.status === 'number' && error.status >= 500)) {
    return { ok: false, message: CHANGE_UNCERTAIN_MESSAGE };
  }
  return { ok: false, message: CHANGE_FAILED_MESSAGE };
}

/** Emails a code; the form then asks for it. */
export async function requestCode(): Promise<Extract<ChangeResult, { ok: false }>> {
  try {
    const { error } = await bounded(supabase.auth.reauthenticate());
    if (!error) return { ok: false, message: CODE_SENT_MESSAGE, needsCode: true };
    return { ok: false, message: messageForAuthError(error) ?? CODE_NOT_SENT_MESSAGE };
  } catch {
    return { ok: false, message: CODE_NOT_SENT_MESSAGE };
  }
}

async function signOutOthers(): Promise<OtherSessions> {
  try {
    const { error } = await bounded(supabase.auth.signOut({ scope: 'others' }));
    return error ? 'unconfirmed' : 'signedOut';
  } catch {
    return 'unconfirmed';
  }
}
