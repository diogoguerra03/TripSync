import { ApiError } from './client';

/** The one message for a write whose result is unknown. Never suggests simply trying again. */
export const UNCERTAIN_OUTCOME_MESSAGE =
  "We couldn't confirm the trip was created. Check My Trips before trying again.";

/**
 * Whether a failed write (POST) may nevertheless have been carried out by the server: the request
 * may have arrived and the answer got lost or unreadable. That is
 *
 * - no answer at all: `network` and `timeout`,
 * - a server-side failure: HTTP 5xx (including 502 and 504 from a gateway in front of the server),
 * - a 2xx whose body was unreadable or not what was expected: `invalid_response`.
 *
 * Everything else is a definitive answer: 400 (validation, nothing written), 401/403 (rejected
 * before processing), 404, 409, 422, 429 ... and `session_expired` / `session_changed`.
 * This is the only place that decides it; screens ask, they do not look at status codes.
 */
export function isUncertainOutcome(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  switch (error.kind) {
    case 'network':
    case 'timeout':
    case 'invalid_response':
      return true;
    case 'http':
      return error.status >= 500;
    default:
      return false;
  }
}

/** A short, user-facing explanation. Never includes tokens or raw server internals. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.kind === 'network') return 'Could not reach the server. Check your connection.';
    if (error.kind === 'timeout') return 'The server took too long to respond. Try again.';
    if (error.kind === 'session_expired') return 'Your session has expired. Please sign in again.';
    if (error.kind === 'session_changed') return 'The signed-in account changed. Please try again.';
    if (error.status >= 500) return 'Something went wrong on our side. Try again later.';
    if (error.status === 404) return 'That could not be found.';
    if (error.status === 403) return 'You do not have access to that.';
    if (error.status === 429) return 'Too many requests. Please wait a moment and try again.';
  }
  return 'Something went wrong. Try again.';
}

/** Like `describeError`, for a create: an uncertain outcome always gets the same message. */
export function describeCreateError(error: unknown): string {
  return isUncertainOutcome(error) ? UNCERTAIN_OUTCOME_MESSAGE : describeError(error);
}
