/**
 * Classifies errors returned by supabase.auth when it reads or refreshes the session, by `name` and
 * `status` only (the message text is not stable).
 *
 * supabase-js itself keeps the stored session when a refresh fails with a retryable error (no
 * connection, timeouts, HTTP 5xx: `AuthRetryableFetchError`) and removes it, emitting SIGNED_OUT,
 * only when the server rejects the refresh token. The app follows the same rule so a flaky network
 * never signs anybody out.
 */
type AuthErrorLike = { name?: unknown; status?: unknown };

function asAuthError(error: unknown): AuthErrorLike | null {
  return typeof error === 'object' && error !== null ? (error as AuthErrorLike) : null;
}

/**
 * The server answered and refused the credentials (`refresh_token_not_found`,
 * `refresh_token_already_used`, `session_not_found`, ... all arrive as 400/401/403), or there is no
 * session at all. Only these may end the session.
 */
export function isDefinitiveSessionError(value: unknown): boolean {
  const error = asAuthError(value);
  if (!error) return false;
  if (error.name === 'AuthSessionMissingError') return true;
  return (
    error.name === 'AuthApiError' &&
    (error.status === 400 || error.status === 401 || error.status === 403)
  );
}

/** Transport failure or temporary server trouble: retrying later can succeed. */
export function isNetworkAuthError(value: unknown): boolean {
  const error = asAuthError(value);
  if (!error) return false;
  return error.name === 'AuthRetryableFetchError' || error.status === 0;
}
