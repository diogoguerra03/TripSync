import { supabase } from '@/lib/supabase';

import { API_BASE } from './config';
import { isDefinitiveSessionError } from './sessionErrors';

export type ApiErrorKind = 'http' | 'network' | 'timeout' | 'session_expired';

export type FieldError = { field: string; message: string };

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

  constructor(
    kind: ApiErrorKind,
    status: number,
    message: string,
    extra: { title?: string; detail?: string; fieldErrors?: FieldError[] } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.title = extra.title;
    this.detail = extra.detail;
    this.fieldErrors = extra.fieldErrors ?? [];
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
};

const DEFAULT_TIMEOUT_MS = 15_000;

function sessionExpired() {
  return new ApiError('session_expired', 401, 'Your session has expired. Please sign in again.');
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

async function currentToken(): Promise<string> {
  let result;
  try {
    // getSession() refreshes the access token first when it has expired.
    result = await supabase.auth.getSession();
  } catch (e) {
    throw await sessionFailure(e);
  }
  if (result.error) throw await sessionFailure(result.error);
  if (!result.data.session) throw await expireSession(); // signed out
  return result.data.session.access_token;
}

type RefreshResult = { token: string } | { error: ApiError };
let inflightRefresh: Promise<RefreshResult> | null = null;

async function refreshAfterRejection(rejected: string): Promise<RefreshResult> {
  try {
    // Another request may have rotated the tokens since this one was sent: use that token
    // instead of rotating again (a second rotation would invalidate the first one's result).
    const current = await supabase.auth.getSession();
    if (current.error) return { error: await sessionFailure(current.error) };
    if (!current.data.session) return { error: await expireSession() };
    if (current.data.session.access_token !== rejected) {
      return { token: current.data.session.access_token };
    }

    const { data, error } = await supabase.auth.refreshSession();
    if (error) return { error: await sessionFailure(error) };
    if (!data.session) return { error: await expireSession() };
    return { token: data.session.access_token };
  } catch (e) {
    return { error: await sessionFailure(e) };
  }
}

/** Concurrent callers share one refresh, so there is no refresh storm. */
function refreshToken(rejected: string): Promise<RefreshResult> {
  inflightRefresh ??= refreshAfterRejection(rejected).finally(() => {
    inflightRefresh = null;
  });
  return inflightRefresh;
}

async function send(
  url: string,
  token: string,
  init: ApiRequestInit,
  body: string | undefined,
): Promise<Response> {
  const { json: _json, timeoutMs = DEFAULT_TIMEOUT_MS, headers, signal, ...rest } = init;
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

async function toApiError(res: Response): Promise<ApiError> {
  let title: string | undefined;
  let detail: string | undefined;
  let fieldErrors: FieldError[] = [];
  try {
    const type = res.headers.get('content-type') ?? '';
    if (type.includes('json')) {
      const body: unknown = await res.json();
      if (body && typeof body === 'object') {
        const p = body as Record<string, unknown>;
        if (typeof p.title === 'string') title = p.title;
        if (typeof p.detail === 'string') detail = p.detail;
        if (Array.isArray(p.errors)) {
          fieldErrors = p.errors.flatMap((e): FieldError[] => {
            const item = e as Record<string, unknown> | null;
            return item && typeof item.field === 'string' && typeof item.message === 'string'
              ? [{ field: item.field, message: item.message }]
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
    },
  );
}

/**
 * Calls the backend with the current user's access token. On a 401 it uses the newer token if
 * another request already refreshed, otherwise refreshes, and retries exactly once. The session is
 * cleared with a `session_expired` ApiError only when the server definitively rejects it (the auth
 * state change then sends the user to the login screen). Connectivity trouble while reading or
 * refreshing the session becomes a retryable `network` ApiError and keeps the session.
 */
export async function apiFetch<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const url = `${API_BASE}${path}`;
  const body = init.json === undefined ? undefined : JSON.stringify(init.json);

  const token = await currentToken();

  let res = await send(url, token, init, body);

  if (res.status === 401) {
    const fresh = await refreshToken(token);
    if ('error' in fresh) throw fresh.error;
    res = await send(url, fresh.token, init, body);
    if (res.status === 401) throw await expireSession();
  }

  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError('http', res.status, 'The server sent an unreadable response.');
  }
}
