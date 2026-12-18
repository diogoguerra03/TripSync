import { isNetworkAuthError } from '@/api/sessionErrors';
import {
  exchangingVerifier,
  keepingEveryVerifier,
  keepingVerifier,
  recoveryClient,
  signOutRecovery,
} from '@/lib/supabase/recovery';

import {
  messageForAuthError,
  NETWORK_MESSAGE,
  RATE_LIMIT_MESSAGE,
  WEAK_PASSWORD_MESSAGE,
} from './AuthProvider';
import { callbackParam, type CallbackParams } from './callbackParams';
import { normalizeEmail } from './validation';

/**
 * Web password recovery (Supabase, PKCE): ask for an email, open its link in the same browser, choose
 * a new password. A successful change then revokes every session of that account (see
 * `signOutEverywhere`). Everything runs on the recovery client (`@/lib/supabase/recovery`), never on
 * the app's own session. Nothing from the server or the address is shown or logged: messages are picked
 * by code.
 */

/** Where the emailed link returns to (see `ResetPasswordScreen`). */
export const RESET_PATH = '/reset-password';

export const REQUEST_FAILED_MESSAGE = 'We could not send the request. Please try again.';
export const LINK_EXPIRED_MESSAGE =
  'This reset link has expired or was already used. Request a new one and open the newest email.';
export const LINK_OTHER_BROWSER_MESSAGE =
  'Open the reset link in the browser where you asked for it, or request a new one here.';
export const LINK_FAILED_MESSAGE = 'We could not open this reset link. Request a new one.';
export const SAME_PASSWORD_MESSAGE = 'Choose a password you have not been using.';
export const UPDATE_FAILED_MESSAGE = 'We could not change your password. Please try again.';
export const UPDATE_UNCERTAIN_MESSAGE =
  "We couldn't confirm the change. Try again, or try signing in with the new password. Your other sessions have not been signed out.";
export const MAYBE_CHANGED_MESSAGE =
  'This is already your password, so your change may have gone through. Your other sessions have not been signed out: to do that, choose a different password here.';
export const UNCERTAIN_ENDED_MESSAGE =
  "We couldn't confirm the change, and this reset link can no longer be used. Try signing in with the new password. To sign out your other sessions, request a new link and choose another password.";

export const RECOVERY_TIMEOUT_MS = 20_000;

type AuthFailure = { name?: unknown; code?: unknown; status?: unknown };

/** supabase-js has no deadline of its own. */
function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), RECOVERY_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Nothing about the account or the link was decided: the same thing can be tried again. */
function isTransient(error: AuthFailure): boolean {
  const status = typeof error.status === 'number' ? error.status : undefined;
  return isNetworkAuthError(error) || status === 429 || (status !== undefined && status >= 500);
}

// ---- asking for the email

export type RequestResult = { ok: true } | { ok: false; message: string };

/**
 * Codes the server only answers for an address it knows (a cooldown between two emails, an address
 * its mail service refuses): saying so would tell whoever asks that the account exists.
 */
const ACCOUNT_DEPENDENT_CODES = new Set([
  'over_email_send_rate_limit',
  'email_address_not_authorized',
  'user_not_found',
  'user_banned',
]);

export async function requestPasswordReset(
  email: string,
  captchaToken?: string,
): Promise<RequestResult> {
  try {
    const { error } = await bounded(
      keepingVerifier(() =>
        recoveryClient().auth.resetPasswordForEmail(normalizeEmail(email), {
          redirectTo: `${window.location.origin}${RESET_PATH}`,
          ...(captchaToken ? { captchaToken } : {}),
        }),
      ),
    );
    if (!error) return { ok: true };
    if (typeof error.code === 'string' && ACCOUNT_DEPENDENT_CODES.has(error.code)) {
      return { ok: true };
    }
    return { ok: false, message: messageForAuthError(error) ?? REQUEST_FAILED_MESSAGE };
  } catch {
    return { ok: false, message: NETWORK_MESSAGE };
  }
}

// ---- the link

export type RecoveryLink =
  { kind: 'code'; code: string } | { kind: 'failed'; message: string } | { kind: 'empty' };

export function readRecoveryLink(params: CallbackParams): RecoveryLink {
  const read = callbackParam(params);
  const error = read('error');
  const errorCode = read('error_code');
  if (error || errorCode) {
    if (errorCode === 'over_request_rate_limit')
      return { kind: 'failed', message: RATE_LIMIT_MESSAGE };
    // A used, replaced or old link comes back as access_denied (otp_expired).
    const expired = errorCode === 'otp_expired' || error === 'access_denied';
    return { kind: 'failed', message: expired ? LINK_EXPIRED_MESSAGE : LINK_FAILED_MESSAGE };
  }
  const code = read('code');
  return code ? { kind: 'code', code } : { kind: 'empty' };
}

export type ExchangeOutcome =
  { ok: true; email: string } | { ok: false; message: string; retry: boolean };

const STALE_CODES = new Set(['flow_state_expired', 'flow_state_not_found', 'otp_expired']);

/**
 * The recovery under way, if any. Only in memory. `unsure`: a change was sent and not answered.
 * `changed`: the password is changed and signing out the other sessions can still be tried.
 */
type Recovery = { email: string; unsure: boolean; changed: boolean };
let recovery: Recovery | null = null;
/** Changes and sign-outs under way. They run one at a time, and never reject. */
let busy: Promise<unknown> = Promise.resolve();
let opening = 0;
/** The reset screen has something of its own to show: a form, a retry or the outcome. */
let held = false;
let latest: { code: string; outcome: Promise<ExchangeOutcome> } | null = null;

async function exchange(code: string): Promise<ExchangeOutcome> {
  const failure = (message: string, retry = false) => ({ ok: false, message, retry }) as const;
  try {
    // A newer link must not replace the session an earlier change is still signing out with.
    await busy;
    const auth = recoveryClient().auth;
    const { data, error } = await bounded(
      exchangingVerifier(() => auth.exchangeCodeForSession(code)),
    );
    if (error) {
      if (error.name === 'AuthPKCECodeVerifierMissingError') {
        return failure(LINK_OTHER_BROWSER_MESSAGE);
      }
      if (isTransient(error)) return failure(messageForAuthError(error) ?? NETWORK_MESSAGE, true);
      if (error.code === 'bad_code_verifier') return failure(LINK_OTHER_BROWSER_MESSAGE);
      const stale = typeof error.code === 'string' && STALE_CODES.has(error.code);
      return failure(stale ? LINK_EXPIRED_MESSAGE : LINK_FAILED_MESSAGE);
    }
    // supabase-js marks the verifier it made for a recovery: nothing else may set a password here.
    if ((data as { redirectType?: string | null }).redirectType !== 'recovery') {
      await signOutRecovery();
      return failure(LINK_FAILED_MESSAGE);
    }
    recovery = { email: data.user?.email ?? '', unsure: false, changed: false };
    return { ok: true, email: recovery.email };
  } catch {
    return failure(NETWORK_MESSAGE, true);
  }
}

/** Exchanges a code once: a remount gets the same answer instead of spending the code again. */
export function openRecovery(code: string): Promise<ExchangeOutcome> {
  if (latest?.code === code) return latest.outcome;
  opening += 1;
  const outcome = exchange(code)
    .then((result) => {
      held = result.ok || result.retry;
      return result;
    })
    .finally(() => void (opening -= 1));
  const attempt = { code, outcome };
  latest = attempt;
  void attempt.outcome.then((result) => {
    if (latest !== attempt) return;
    // Nothing was spent: "Try again" asks again.
    if (!result.ok && result.retry) latest = null;
    // A used code opens nothing a second time.
    else if (result.ok) {
      attempt.outcome = Promise.resolve({
        ok: false,
        message: LINK_EXPIRED_MESSAGE,
        retry: false,
      });
    }
  });
  return attempt.outcome;
}

/** The recovery under way, or null. */
export const currentRecovery = () => recovery;

/** A link is being opened, or the reset screen still has what came of it. */
export const recoveryUnderWay = () => held || opening > 0;

/** The recovery session is revoked and removed. */
async function forget(): Promise<void> {
  if (!recovery) return;
  recovery = null;
  try {
    // supabase-js removes the session first, so a slow server does not hold anyone up.
    await bounded(signOutRecovery());
  } catch {
    // The session was in memory only and is no longer used.
  }
}

/**
 * Leaving the reset screen. A link still waiting in the inbox keeps working, and only this recovery's
 * own session is signed out. `unless` is asked after an exchange or a change under way has finished:
 * leaving does not take the session away from a password change that was already sent.
 */
export async function endRecovery(unless: () => boolean = () => false): Promise<void> {
  await latest?.outcome;
  await busy;
  if (unless()) return;
  held = false;
  await forget();
}

// ---- the new password

/** `retry`: not confirmed, and can be tried again now. `unconfirmed`: it cannot from here. */
export type OtherSessions = 'signedOut' | 'retry' | 'unconfirmed';

export type UpdateResult =
  | { ok: true; others: OtherSessions }
  /** `ended`: the recovery is over and a new link is needed. */
  | { ok: false; message: string; ended: boolean };

const ENDED_CODES = new Set([
  'bad_jwt',
  'session_expired',
  'session_not_found',
  'refresh_token_not_found',
  'refresh_token_already_used',
  'reauthentication_needed',
  'user_not_found',
  'user_banned',
]);

/**
 * Revokes every session of the recovered account: the request carries that account's own token, so
 * it cannot reach another one. `auth.signOut()` is not used for this, as it reports success on a 401,
 * 403 or 404, where nothing may have been revoked. Access tokens already issued are not affected: the
 * backend accepts them until they expire.
 */
async function signOutEverywhere(): Promise<OtherSessions> {
  try {
    const auth = recoveryClient().auth;
    const { data, error } = await bounded(keepingEveryVerifier(() => auth.getSession()));
    const token = data.session?.access_token;
    if (!token) return error && isTransient(error) ? 'retry' : 'unconfirmed';
    const revoked = await bounded(auth.admin.signOut(token, 'global'));
    if (!revoked.error) return 'signedOut';
    return isTransient(revoked.error) ? 'retry' : 'unconfirmed';
  } catch {
    return 'retry';
  }
}

/** After a confirmed change. The session is kept only while there is something left to try with it. */
async function finish(current: Recovery): Promise<OtherSessions> {
  const others = await signOutEverywhere();
  if (others === 'retry') current.changed = true;
  else await forget();
  return others;
}

function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const next = busy.then(work);
  busy = next.catch(() => {});
  return next;
}

/** Tries again to sign out the other sessions after a change. */
export function retryOtherSignOut(): Promise<OtherSessions> {
  return oneAtATime(async () => (recovery?.changed ? finish(recovery) : 'unconfirmed'));
}

export function updateRecoveredPassword(password: string): Promise<UpdateResult> {
  return oneAtATime(() => change(password));
}

async function change(password: string): Promise<UpdateResult> {
  const failure = (message: string, ended = false) => ({ ok: false, message, ended }) as const;
  const current = recovery;
  if (!current) return failure(LINK_EXPIRED_MESSAGE, true);
  const uncertain = () => {
    current.unsure = true;
    return failure(UPDATE_UNCERTAIN_MESSAGE);
  };
  try {
    // Not `bounded`: giving up while the change is still on its way would let it succeed later with
    // nothing left to sign out the other sessions. Each of its requests is cut off on its own.
    const { error } = await keepingEveryVerifier(() =>
      recoveryClient().auth.updateUser({ password }),
    );
    if (!error) return { ok: true, others: await finish(current) };
    if (error.code === 'same_password') {
      return failure(current.unsure ? MAYBE_CHANGED_MESSAGE : SAME_PASSWORD_MESSAGE);
    }
    if (error.code === 'weak_password') return failure(WEAK_PASSWORD_MESSAGE);
    if (
      error.name === 'AuthSessionMissingError' ||
      (typeof error.code === 'string' && ENDED_CODES.has(error.code))
    ) {
      await forget();
      return failure(current.unsure ? UNCERTAIN_ENDED_MESSAGE : LINK_EXPIRED_MESSAGE, true);
    }
    if (error.status === 429) return failure(RATE_LIMIT_MESSAGE);
    // No answer, or a server error: the password may or may not have changed.
    if (isTransient(error)) return uncertain();
    return failure(UPDATE_FAILED_MESSAGE);
  } catch {
    return uncertain();
  }
}
