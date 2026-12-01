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
export const SETTINGS_STALE_MESSAGE =
  'The budget or currency changed meanwhile. Nothing was saved. Check it and save again.';
export const BUDGET_SAVED_MESSAGE = 'Budget saved';
export const BUDGET_REMOVED_MESSAGE = 'Budget removed';
export const BUDGET_UNKNOWN_MESSAGE =
  "We couldn't confirm the budget was saved. Check it before trying again.";
export const BUDGET_REMOVE_UNKNOWN_MESSAGE =
  "We couldn't confirm the budget was removed. Check it before trying again.";
export const BUDGET_REMOVE_TITLE = 'Remove the budget?';
export const BUDGET_REMOVE_DESCRIPTION =
  'Expenses and balances stay as they are. You can set a budget again.';
export const EXPENSE_GONE_MESSAGE = 'This expense is no longer there. Someone may have deleted it.';
export const DELETE_CONFIRM_TITLE = 'Delete this expense?';
export const DELETE_CONFIRM_DESCRIPTION =
  'Everyone’s balance changes accordingly. It cannot be restored.';

export const PAYMENT_ADDED_MESSAGE = 'Payment recorded';
export const PAYMENT_DELETED_MESSAGE = 'Payment record deleted';
export const PAYMENT_INTRO =
  'Record a payment made outside TripSync. No money will be transferred.';
export const PAYMENT_UNKNOWN_MESSAGE =
  "We couldn't confirm whether this payment was recorded. Send it again to find out: the same submission is never recorded twice.";
export const MEMORY_ONLY_MESSAGE =
  'This device couldn’t keep a note of it. If you reload or close the app, check the list before entering it again.';
export const CANNOT_READ_MARKERS_MESSAGE =
  'This device can’t keep notes of unconfirmed submissions. If one was interrupted before, check the list first.';
export const CANCEL_FULL_MESSAGE =
  'It can’t be discarded: this trip has reached your limit of discarded submissions.';

const unchecked = (one: string, record: string, recorded: string) => ({
  waiting: `${one} sent from this device has no known result.`,
  explain: `Checking tells you what happened. If it has not been ${record} by then, it is permanently cancelled.`,
  recorded: `It was ${record}. It is in the ${recorded}.`,
  deleted: `It had been ${record} and was then deleted.`,
  cancelled: `It was not ${record}, and now it never will be. You can enter it again.`,
  unknown: 'We couldn’t check. Nothing is forgotten; try again.',
  full: `It can’t be settled here: this trip has reached your limit of discarded submissions. Check the ${recorded}.`,
});
export const UNCHECKED_MESSAGES = {
  expense: unchecked('An expense', 'added', 'list'),
  settlement: unchecked('A payment', 'recorded', 'payment history'),
};

export const PAYMENT_ALREADY_DELETED_MESSAGE =
  'This payment had been recorded and was then deleted. It was not recorded again.';
export const PAYMENT_GONE_MESSAGE =
  'This payment record is no longer there. Someone may have deleted it.';
export const PAYMENT_DELETE_UNKNOWN_MESSAGE =
  "We couldn't confirm whether the payment record was deleted. Check the history before trying again.";
export const PAYMENT_NOT_DELETED_MESSAGE =
  'The payment record is still there. You can delete it again.';
export const PAYMENT_DELETE_TITLE = 'Delete this payment record?';
export const PAYMENT_DELETE_DESCRIPTION =
  'Outstanding balances will be recalculated. No money is moved. The record can’t be restored.';
export const PAYMENT_DELETE_FORBIDDEN_MESSAGE =
  'Only the trip owner, whoever recorded it, or the sender or recipient can delete this record.';
export const PAYMENT_NOT_YOURS_MESSAGE = 'You can only record a payment you made or received.';

export const SIMILAR_PAYMENT_MESSAGE =
  'A similar payment is already recorded. Check it below, then record again only if the money was paid twice.';

/** Refusals whose wording depends on what was being written. */
export function describePaymentError(error: unknown): string {
  if (hasCode(error, 'participant_not_eligible')) {
    return 'Someone selected can’t be part of this payment any more. Check who is selected.';
  }
  if (hasCode(error, 'duplicate_key_mismatch')) {
    return 'This submission was already used for a different payment. Check the history.';
  }
  if (hasCode(error, 'similar_settlement')) {
    return SIMILAR_PAYMENT_MESSAGE;
  }
  if (isHttp(error, 403)) return PAYMENT_NOT_YOURS_MESSAGE;
  return describeFinanceError(error);
}

export const isHttp = (error: unknown, status: number): error is ApiError =>
  error instanceof ApiError && error.kind === 'http' && error.status === status;
export const hasCode = (error: unknown, code: string) =>
  error instanceof ApiError && error.kind === 'http' && error.code === code;
export const isExpenseGone = (error: unknown) => hasCode(error, 'expense_not_found');
export const isPaymentGone = (error: unknown) => hasCode(error, 'settlement_not_found');
/**
 * The application itself refused this request: nothing was written by IT. Rate limits, gateway
 * answers and session trouble are not this, and nothing here says anything about an earlier request.
 */
export const isRefusal = (error: unknown) =>
  isHttp(error, 400) || isHttp(error, 403) || (isHttp(error, 409) && error.code !== undefined);
/** A 404 without one of those codes is about the trip itself. */
export const isTripGone = (error: unknown) =>
  isHttp(error, 404) && !isExpenseGone(error) && !isPaymentGone(error);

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
        return 'The currency can’t change once the trip has an expense or a payment.';
      case 'participant_not_eligible':
        return 'Someone selected can no longer be part of this expense. Check who is selected.';
      case 'duplicate_key_mismatch':
        return 'This submission was already used for a different expense. Check the list.';
      case 'expense_limit_reached':
        return 'This trip has reached its limit of expenses.';
      case 'settlement_not_found':
        return PAYMENT_GONE_MESSAGE;
      case 'settlement_limit_reached':
        return 'This trip has reached its limit of recorded payments.';
      case 'creation_cancelled':
        return 'This submission had been cancelled, so nothing was saved. You can enter it again.';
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
