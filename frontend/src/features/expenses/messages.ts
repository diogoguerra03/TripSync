/** What the money screens say. Never the server's own words, and never an amount in a log. */
import { ApiError } from '@/api/client';

export const SAVED_MESSAGE = 'Expense saved';
export const ADDED_MESSAGE = 'Expense added';
export const DELETED_MESSAGE = 'Expense deleted';
export const CURRENCY_SAVED_MESSAGE = 'Currency saved';

export const CREATE_UNKNOWN_MESSAGE =
  "We couldn't confirm whether this expense was added. Send it again to find out: the same submission is never added twice.";
export const ALREADY_ADDED_CHANGED_MESSAGE =
  'This expense had already been added, and has been changed since.';
export const ALREADY_ADDED_DELETED_MESSAGE =
  'This expense had been added and was then deleted. It was not added again.';
export const SAVE_UNKNOWN_MESSAGE =
  "We couldn't confirm your changes. Your input is still here; reload the expense before saving again.";
export const NOT_SAVED_MESSAGE = 'Your changes are not on the server. You can save again.';
export const DELETE_UNKNOWN_MESSAGE =
  "We couldn't confirm whether the expense was deleted. Check the list before trying again.";
export const NOT_DELETED_MESSAGE = 'The expense is still there. You can delete it again.';
export const SETTINGS_UNKNOWN_MESSAGE =
  "We couldn't confirm the currency was saved. Check it before trying again.";
export const EXPENSE_GONE_MESSAGE = 'This expense is no longer there. Someone may have deleted it.';
export const DELETE_CONFIRM_TITLE = 'Delete this expense?';
export const DELETE_CONFIRM_DESCRIPTION =
  'Everyone’s balance changes accordingly. It cannot be restored.';

export const isHttp = (error: unknown, status: number): error is ApiError =>
  error instanceof ApiError && error.kind === 'http' && error.status === status;
export const hasCode = (error: unknown, code: string) =>
  error instanceof ApiError && error.kind === 'http' && error.code === code;
export const isExpenseGone = (error: unknown) => hasCode(error, 'expense_not_found');
/** A 404 without that code is about the trip itself. */
export const isTripGone = (error: unknown) => isHttp(error, 404) && !isExpenseGone(error);

/** For a request that was refused, so nothing was written. */
export function describeFinanceError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.kind === 'network') return "Couldn't reach TripSync. Check your connection.";
    if (error.kind === 'timeout') return 'The server took too long to respond.';
    if (error.kind === 'session_expired') return 'Your session has expired. Please sign in again.';
    if (error.kind === 'session_changed') return 'The signed-in account changed.';
    switch (error.code) {
      case 'expense_changed':
        return 'Someone else changed this expense.';
      case 'expense_not_found':
        return EXPENSE_GONE_MESSAGE;
      case 'currency_changed':
        return 'The trip’s currency changed. Nothing was saved.';
      case 'currency_locked':
        return 'The currency can’t change once the trip has an expense.';
      case 'participant_not_eligible':
        return 'Someone selected can no longer be part of this expense. Check who is selected.';
      case 'duplicate_key_mismatch':
        return 'This submission was already used for a different expense. Check the list.';
      case 'expense_limit_reached':
        return 'This trip has reached its limit of expenses.';
      case 'participant_limit_reached':
        return 'This trip has reached its limit of people in its expense history.';
    }
    if (error.status === 403) return 'Only the trip owner or the person who added it can do that.';
    if (error.status === 400) {
      return error.fieldErrors.length
        ? 'Some of the details were not accepted. Check them and try again.'
        : 'The request was not accepted.';
    }
    if (error.status === 429) return 'Too many requests. Please wait a moment.';
  }
  return 'Something went wrong. Nothing was saved.';
}
