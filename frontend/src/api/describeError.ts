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

/**
 * HTTP 404 on a trip means "not available to this account", not "deleted": a missing trip and
 * someone else's answer identically, and so does a malformed id (400). Nothing here says which.
 */
export const TRIP_UNAVAILABLE_MESSAGE =
  'This trip was not found, or you no longer have access to it.';

/** After a save or delete the server answered 404: said carefully, 404 does not prove deletion. */
export const TRIP_INACCESSIBLE_MESSAGE =
  'This trip is no longer accessible to you. It may have been deleted, or your access may have changed.';

export const UPDATE_UNCERTAIN_MESSAGE =
  "We couldn't confirm your changes were saved. Your edits are still here.";

export const DELETE_UNCERTAIN_MESSAGE =
  "We couldn't confirm whether the trip was deleted. Check before trying again.";

/**
 * After an unclear delete, the check found the trip. That is only what the server says right now:
 * the delete may still be being processed, so this never claims that it failed.
 */
export const DELETE_ACCESSIBLE_MESSAGE =
  'This trip is still accessible right now. Its deletion may still be in progress, so it could disappear soon.';

/** A trip request that got HTTP 404, or 400 for an id that is not a UUID. */
export function isTripUnavailable(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.kind === 'http' &&
    (error.status === 404 || error.status === 400)
  );
}

/** Like `describeError`, for a save: an uncertain outcome and a 404 get their own accurate message. */
export function describeUpdateError(error: unknown): string {
  if (isUncertainOutcome(error)) return UPDATE_UNCERTAIN_MESSAGE;
  if (error instanceof ApiError && error.kind === 'http' && error.status === 404) {
    return TRIP_INACCESSIBLE_MESSAGE;
  }
  return describeError(error);
}

/** Like `describeError`, for a delete that was refused outright (so nothing was deleted). */
export function describeDeleteError(error: unknown): string {
  if (isUncertainOutcome(error)) return DELETE_UNCERTAIN_MESSAGE;
  if (error instanceof ApiError && error.kind === 'http' && error.status === 404) {
    return TRIP_INACCESSIBLE_MESSAGE;
  }
  return describeError(error);
}
