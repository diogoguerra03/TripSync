import { ApiError } from '@/api/client';
import { describeError } from '@/api/describeError';
import { formatWait } from '@/features/members/messages';
import { formatLongInstant } from '@/features/trips/format';

/**
 * Every sentence of the username setup. Only the server's status, machine `code` and field name pick
 * a sentence (never the server's own text), so nothing reveals whether a taken name is taken or
 * reserved, and no submitted value is ever echoed.
 */
export const EMPTY_USERNAME_MESSAGE = 'Enter a username.';
export const USERNAME_UNAVAILABLE_MESSAGE = "That username isn't available.";
export const USERNAME_STATE_CHANGED_MESSAGE =
  'Your account changed while this was being saved. Please try again.';
export const USERNAME_COOLDOWN_MESSAGE =
  "Your username can't be set right now. Please try again later.";
export const USERNAME_VERIFY_MESSAGE =
  "We couldn't verify your email address. Make sure it is confirmed, then try again.";
export const USERNAME_RULES_HINT =
  '3 to 30 characters: letters, numbers, dots and underscores, with at least one letter.';

/** Shown (profile and after a refused rename) while a rename is not allowed yet. */
export const usernameLockedMessage = (date: string) =>
  `You can change your username again on ${date}.`;

/** Backend field messages continue a sentence, e.g. "must be 3 to 30 characters long". */
function fieldMessage(error: ApiError): string | null {
  const field = error.fieldErrors.find((e) => e.field === 'username');
  return field ? `Username ${field.message}.` : null;
}

/** What to tell the user about a failed username claim or rename. */
export function describeUsernameError(error: unknown): string {
  if (error instanceof ApiError && error.kind === 'http') {
    if (error.status === 400) return fieldMessage(error) ?? 'That username is not valid.';
    if (error.status === 409) {
      if (error.code === 'username_change_cooldown' && error.nextChangeAt) {
        const date = formatLongInstant(error.nextChangeAt);
        if (date) return usernameLockedMessage(date);
      }
      if (error.code === 'username_unavailable') return USERNAME_UNAVAILABLE_MESSAGE;
      if (error.code === 'username_state_changed') return USERNAME_STATE_CHANGED_MESSAGE;
      if (error.code === 'username_change_cooldown') return USERNAME_COOLDOWN_MESSAGE;
    }
    if (error.status === 429) {
      return error.retryAfterSeconds === undefined
        ? 'Too many attempts. Try again later.'
        : `Too many attempts. Try again in ${formatWait(error.retryAfterSeconds)}.`;
    }
    if (error.status === 403) return USERNAME_VERIFY_MESSAGE;
  }
  return describeError(error);
}
