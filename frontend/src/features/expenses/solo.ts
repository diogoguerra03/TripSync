import type { ExpenseDto, FinanceSummaryDto, SettlementDto } from '@/api/finance';

/**
 * Whether the money of a trip is only the viewer's own, so that the balance, "You paid", "Your
 * share" and the payment tools would only repeat one number. This is a presentation decision and
 * nothing else: it reads the server's figures and never changes them.
 *
 * It is deliberately hard to satisfy. Every one of these must hold, otherwise the full view is
 * shown, exactly as for a group:
 * - the figures agree with each other and are not a stale copy (`settled`, `stale` false);
 * - the viewer is the only participant, and a former member counts as a participant, because a
 *   former member keeps their shares and what they paid or owe;
 * - no payment was ever recorded, and no transfer is suggested;
 * - every expense is paid by the viewer and shared only by the viewer, so paid, share and balance
 *   are all the same amount and nothing is owed to or by anyone.
 */
export function isSoloTrip(
  data: {
    summary: FinanceSummaryDto;
    expenses: readonly ExpenseDto[];
    settlements: readonly SettlementDto[];
    settled: boolean;
  },
  stale = false,
): boolean {
  const { summary, expenses, settlements, settled } = data;
  if (!settled || stale) return false;
  const { me, participants } = summary;
  if (participants.length !== 1) return false;
  const [only] = participants;
  if (!only.currentMember || only.userId !== me.userId || only.participantId !== me.participantId) {
    return false;
  }
  if (summary.settlementCount !== 0 || settlements.length !== 0) return false;
  if (summary.suggestedTransfers.length !== 0) return false;
  if (me.balanceMinor !== 0 || me.sentMinor !== 0 || me.receivedMinor !== 0) return false;
  if (only.balanceMinor !== 0 || only.sentMinor !== 0 || only.receivedMinor !== 0) return false;
  if (me.paidMinor !== me.shareMinor || me.paidMinor !== summary.totalSpentMinor) return false;
  return expenses.every(
    (expense) =>
      me.participantId !== null &&
      expense.payerParticipantId === me.participantId &&
      expense.shares.length === 1 &&
      expense.shares[0].participantId === me.participantId,
  );
}
