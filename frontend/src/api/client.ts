import { supabase } from '@/lib/supabase';

import { API_BASE } from './config';
import { isDefinitiveSessionError } from './sessionErrors';

/**
 * http: the server answered with an error status. network / timeout: no answer arrived.
 * invalid_response: a 2xx whose body was unreadable or not the expected shape (the server may have
 * acted on the request). session_expired: the server rejected the session for good.
 * session_changed: another account signed in while the request was running; nothing was retried.
 */
export type ApiErrorKind =
  'http' | 'network' | 'timeout' | 'invalid_response' | 'session_expired' | 'session_changed';

export type FieldError = { field: string; message: string; code?: string };

/**
 * Failure of an API call. Carries only what the server put in its problem+json body (title,
 * detail, field errors); never tokens, headers or request bodies.
 */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly title?: string;
  readonly detail?: string;
  readonly fieldErrors: FieldError[];
  /** The machine-readable `code` property of a problem body (invitation 409/429 answers), if any. */
  readonly code?: string;
  /** Whole seconds from a valid `Retry-After` header (see `parseRetryAfter`), if any. */
  readonly retryAfterSeconds?: number;
  /** The `nextChangeAt` property of a username cooldown answer (ISO instant), if any. */
  readonly nextChangeAt?: string;
  /** The `current` property of a 409 problem body (a booking changed in the meantime), unparsed. */
  readonly current?: unknown;

  constructor(
    kind: ApiErrorKind,
    status: number,
    message: string,
    extra: {
      title?: string;
      detail?: string;
      fieldErrors?: FieldError[];
      code?: string;
      retryAfterSeconds?: number;
      nextChangeAt?: string;
      current?: unknown;
    } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.title = extra.title;
    this.detail = extra.detail;
    this.fieldErrors = extra.fieldErrors ?? [];
    this.code = extra.code;
    this.retryAfterSeconds = extra.retryAfterSeconds;
    this.nextChangeAt = extra.nextChangeAt;
    this.current = extra.current;
  }

  get isSessionExpired() {
    return this.kind === 'session_expired';
  }
}

export type ApiRequestInit = Omit<RequestInit, 'body'> & {
  /** Serialized as JSON, with the matching Content-Type. */
  json?: unknown;
  /** Defaults to 15 seconds. */
  timeoutMs?: number;
  /**
   * The user this request is made for (the owner of the query key or form that started it). If the
   * stored session belongs to someone else when the request starts, it is not sent.
   */
  expectUserId?: string | null;
};

const DEFAULT_TIMEOUT_MS = 15_000;

function sessionExpired() {
  return new ApiError('session_expired', 401, 'Your session has expired. Please sign in again.');
}

function sessionChanged() {
  return new ApiError('session_changed', 0, 'The signed-in account changed. Please try again.');
}

function unreachable() {
  return new ApiError('network', 0, 'Could not reach the server.');
}

const LOCAL_SIGN_OUT_TIMEOUT_MS = 3_000;

/**
 * Forgets the session on this device only; other devices stay signed in. supabase-js removes the
 * stored session (and emits SIGNED_OUT) before it asks the server to revoke this session's refresh
 * token, so a slow or unreachable server must not hold the caller up: wait a few seconds at most.
 */
export async function signOutLocal(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      supabase.auth.signOut({ scope: 'local' }),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, LOCAL_SIGN_OUT_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // Nothing more to do: the caller reports its own error.
  } finally {
    clearTimeout(timer);
  }
}

/** Ends the session on this device (the auth state change then shows the login screen). */
async function expireSession(): Promise<ApiError> {
  await signOutLocal();
  return sessionExpired();
}

/**
 * Turns a failed session read or refresh into the error the caller sees. Only a definitive
 * rejection ends the session; anything else (offline, timeout, 5xx, unexpected) is retryable and
 * leaves the stored session untouched.
 */
async function sessionFailure(error: unknown): Promise<ApiError> {
  return isDefinitiveSessionError(error) ? expireSession() : unreachable();
}

/** The token and the user it belongs to, always read together from one session object. */
type Identity = { token: string; userId: string | undefined };

function identityOf(session: { access_token: string; user?: { id?: string } }): Identity {
  return { token: session.access_token, userId: session.user?.id };
}

async function currentIdentity(): Promise<Identity> {
  let result;
  try {
    // getSession() refreshes the access token first when it has expired.
    result = await supabase.auth.getSession();
  } catch (e) {
    throw await sessionFailure(e);
  }
  if (result.error) throw await sessionFailure(result.error);
  if (!result.data.session) throw await expireSession(); // signed out
  return identityOf(result.data.session);
}

/**
 * The server rejected this identity's token twice. End the session on this device only if it still
 * belongs to that identity: if someone else has signed in meanwhile, their session is not ours to
 * end.
 */
async function expireIfSameIdentity(userId: string | undefined): Promise<ApiError> {
  let result;
  try {
    result = await supabase.auth.getSession();
  } catch {
    return unreachable(); // cannot tell whose session this is: leave it alone
  }
  if (result.error) return isDefinitiveSessionError(result.error) ? expireSession() : unreachable();
  const session = result.data.session;
  if (!session) return sessionExpired();
  return session.user?.id === userId ? expireSession() : sessionChanged();
}

type RefreshResult = { token: string } | { error: ApiError };
const inflightRefresh = new Map<string, Promise<RefreshResult>>();

async function refreshAfterRejection(start: Identity): Promise<RefreshResult> {
  try {
    // Another request may have rotated the tokens since this one was sent: use that token
    // instead of rotating again (a second rotation would invalidate the first one's result).
    const current = await supabase.auth.getSession();
    if (current.error) return { error: await sessionFailure(current.error) };
    const session = current.data.session;
    if (!session) return { error: await expireSession() };
    // Never carry a request over to another account's token, and never sign that account out.
    if (session.user?.id !== start.userId) return { error: sessionChanged() };
    if (session.access_token !== start.token) return { token: session.access_token };

    const { data, error } = await supabase.auth.refreshSession();
    if (error) return { error: await sessionFailure(error) };
    if (!data.session) return { error: await expireSession() };
    if (data.session.user?.id !== start.userId) return { error: sessionChanged() };
    return { token: data.session.access_token };
  } catch (e) {
    return { error: await sessionFailure(e) };
  }
}

/** Concurrent callers of the same user share one refresh, so there is no refresh storm. */
function refreshToken(start: Identity): Promise<RefreshResult> {
  const key = start.userId ?? '';
  let pending = inflightRefresh.get(key);
  if (!pending) {
    pending = refreshAfterRejection(start).finally(() => inflightRefresh.delete(key));
    inflightRefresh.set(key, pending);
  }
  return pending;
}

async function send(
  url: string,
  token: string,
  init: ApiRequestInit,
  body: string | undefined,
): Promise<Response> {
  const {
    json: _json,
    expectUserId: _expect,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    headers,
    signal,
    ...rest
  } = init;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort);
  if (signal?.aborted) controller.abort();

  const merged = new Headers(headers);
  merged.set('Accept', 'application/json');
  merged.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) merged.set('Content-Type', 'application/json');

  try {
    return await fetch(url, { ...rest, body, headers: merged, signal: controller.signal });
  } catch (e) {
    if (timedOut) throw new ApiError('timeout', 0, 'The server took too long to respond.');
    if (signal?.aborted) throw e; // caller cancelled: propagate the AbortError untouched
    throw unreachable();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}

/** A `Retry-After` longer than this is not believed (one day). */
export const MAX_RETRY_AFTER_SECONDS = 86_400;

/**
 * `Retry-After` as whole seconds. Only the delay-seconds form is read (the backend never sends an
 * HTTP date): anything else (absent, empty, negative, zero, fractional, a date) is undefined, and a
 * huge value is capped at `MAX_RETRY_AFTER_SECONDS`.
 */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  const text = value?.trim();
  if (!text || !/^\d+$/.test(text)) return undefined;
  const seconds = Number(text);
  if (seconds < 1) return undefined;
  // Digits beyond the range of a number overflow to Infinity: still just "a very long time".
  return Math.min(seconds, MAX_RETRY_AFTER_SECONDS);
}

async function toApiError(res: Response): Promise<ApiError> {
  let title: string | undefined;
  let detail: string | undefined;
  let code: string | undefined;
  let nextChangeAt: string | undefined;
  let current: unknown;
  const retryAfterSeconds = parseRetryAfter(res.headers.get('retry-after'));
  let fieldErrors: FieldError[] = [];
  try {
    const type = res.headers.get('content-type') ?? '';
    if (type.includes('json')) {
      const body: unknown = await res.json();
      if (body && typeof body === 'object') {
        const p = body as Record<string, unknown>;
        if (typeof p.title === 'string') title = p.title;
        if (typeof p.detail === 'string') detail = p.detail;
        if (typeof p.code === 'string') code = p.code;
        if (typeof p.nextChangeAt === 'string') nextChangeAt = p.nextChangeAt;
        if (p.current !== undefined) current = p.current;
        if (Array.isArray(p.errors)) {
          fieldErrors = p.errors.flatMap((e): FieldError[] => {
            const item = e as Record<string, unknown> | null;
            return item && typeof item.field === 'string' && typeof item.message === 'string'
              ? [
                  {
                    field: item.field,
                    message: item.message,
                    ...(typeof item.code === 'string' ? { code: item.code } : null),
                  },
                ]
              : [];
          });
        }
      }
    }
  } catch {
    // Not a readable problem body: fall back to the status alone.
  }
  return new ApiError(
    'http',
    res.status,
    detail ?? title ?? `Request failed (HTTP ${res.status}).`,
    {
      title,
      detail,
      fieldErrors,
      code,
      retryAfterSeconds,
      nextChangeAt,
      current,
    },
  );
}

/**
 * Calls the backend with the current user's access token. On a 401 it uses the newer token if
 * another request already refreshed, otherwise refreshes, and retries exactly once. The session is
 * cleared with a `session_expired` ApiError only when the server definitively rejects it (the auth
 * state change then sends the user to the login screen). Connectivity trouble while reading or
 * refreshing the session becomes a retryable `network` ApiError and keeps the session.
 *
 * A request is bound to the user whose session it started with: if the stored session belongs to
 * someone else before a retry, the retry is not sent, the other account stays signed in, and the
 * call fails with `session_changed`.
 */
export async function apiFetch<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const url = `${API_BASE}${path}`;
  const body = init.json === undefined ? undefined : JSON.stringify(init.json);

  // One read: the token sent and the identity checked below come from the same session.
  const start = await currentIdentity();
  if (init.expectUserId != null && start.userId !== init.expectUserId) throw sessionChanged();
  // The caller may have given up while the session was being read: send nothing then.
  if (init.signal?.aborted) throw unreachable();

  let res = await send(url, start.token, init, body);

  if (res.status === 401) {
    const fresh = await refreshToken(start);
    if ('error' in fresh) throw fresh.error;
    if (init.signal?.aborted) throw unreachable();
    res = await send(url, fresh.token, init, body);
    if (res.status === 401) throw await expireIfSameIdentity(start.userId);
  }

  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError('invalid_response', res.status, 'The server sent an unreadable response.');
  }
}

/**
 * Opens a long-lived GET for `expectUserId`, with the same session rules as `apiFetch` (one refresh
 * and one retry on a 401, never another account's token) but NO timeout: the caller owns the
 * lifetime through `signal`. The token goes in the Authorization header only. Any other status is
 * returned for the caller to read; only session trouble and transport failures throw.
 */
export async function openAuthorizedStream(
  path: string,
  options: { signal: AbortSignal; expectUserId: string; fetchImpl: typeof fetch },
): Promise<Response> {
  const { signal, expectUserId, fetchImpl } = options;
  const open = async (token: string) => {
    if (signal.aborted) throw unreachable();
    return fetchImpl(`${API_BASE}${path}`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
      cache: 'no-store',
      credentials: 'omit',
      signal,
    });
  };
  const start = await currentIdentity();
  if (start.userId !== expectUserId) throw sessionChanged();
  let res = await open(start.token);
  if (res.status === 401) {
    const fresh = await refreshToken(start);
    if ('error' in fresh) throw fresh.error;
    res = await open(fresh.token);
    if (res.status === 401) throw await expireIfSameIdentity(start.userId);
  }
  return res;
}
