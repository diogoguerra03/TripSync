/**
 * What leaving, removing somebody or deleting a trip does to its money, for the confirmation of
 * each. These only inform: no read here decides whether the action may go ahead, and a read that
 * fails is said to have failed, never taken for a balance of zero.
 */
import { withDeadline } from '@/api/deadline';
import { getFinance, type FinancePersonDto, type FinanceSummaryDto } from '@/api/finance';

import { formatMoney } from './money';

/** How long a confirmation waits for the figures before going on without them. */
export const WARNING_DEADLINE_MS = 3000;
/** From here on the wait is worth saying something about. */
const SLOW_MS = 400;

/** The summary as it is now (never a cached one), or null when it could not be read in time. */
export async function readForWarning(
  userId: string | null,
  tripId: string,
  onSlow?: () => void,
): Promise<FinanceSummaryDto | null> {
  if (userId === null) return null;
  const slow = onSlow ? setTimeout(onSlow, SLOW_MS) : undefined;
  try {
    return await withDeadline(
      (signal) => getFinance(tripId, signal, userId),
      undefined,
      WARNING_DEADLINE_MS,
    );
  } catch {
    return null;
  } finally {
    clearTimeout(slow);
  }
}

const hasHistory = (person: FinancePersonDto) =>
  person.paidMinor > 0 || person.shareMinor > 0 || person.sentMinor > 0 || person.receivedMinor > 0;

const amountOf = (summary: FinanceSummaryDto, balance: number) =>
  formatMoney(Math.abs(balance), summary.currency, summary.minorUnitDigits);

/** For somebody about to leave. Empty when they have nothing recorded. */
export function leaveWarning(summary: FinanceSummaryDto | null): string {
  if (!summary) {
    return "We couldn't check your balance. Any expenses, payments and balance you have stay on the trip.";
  }
  const { me } = summary;
  const stays =
    'Your expenses, payments and balance stay on the trip, but you will no longer see them.';
  if (me.balanceMinor < 0)
    return `You still owe ${amountOf(summary, me.balanceMinor)} overall. ${stays}`;
  if (me.balanceMinor > 0) {
    return `You are still owed ${amountOf(summary, me.balanceMinor)} overall. ${stays}`;
  }
  return hasHistory(me)
    ? "You're settled up. Your expense and payment history stays on the trip."
    : '';
}

/** For the owner about to remove somebody. Empty when that person has nothing recorded. */
export function removeWarning(
  summary: FinanceSummaryDto | null,
  userId: string,
  name: string,
): string {
  if (!summary) {
    return "We couldn't check their balance. Their expenses, payments and any balance stay on the trip.";
  }
  const person = summary.participants.find((p) => p.userId === userId);
  if (!person) return '';
  const stays = 'Their expenses and payment history stay on the trip.';
  if (person.balanceMinor < 0) {
    return `${name} still owes ${amountOf(summary, person.balanceMinor)} overall. ${stays}`;
  }
  if (person.balanceMinor > 0) {
    return `${name} is still owed ${amountOf(summary, person.balanceMinor)} overall. ${stays}`;
  }
  return hasHistory(person) ? `${name} is settled up. ${stays}` : '';
}

/** For the owner about to delete the trip, which takes its money records with it. */
export function deleteWarning(summary: FinanceSummaryDto | null): {
  unsettled: boolean;
  message: string;
} {
  if (!summary) {
    return {
      unsettled: false,
      message:
        "We couldn't check the expenses. Any expenses, payments and unsettled balances will be permanently deleted too.",
    };
  }
  if (summary.participants.some((p) => p.balanceMinor !== 0)) {
    return {
      unsettled: true,
      message:
        'Not everyone is settled up. Its expenses and payments will be permanently deleted too, including the record of who still owes whom.',
    };
  }
  return {
    unsettled: false,
    message: 'Its expenses and payments will be permanently deleted too.',
  };
}
