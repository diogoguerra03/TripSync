import type { ExpenseDto, FinancePersonDto, FinanceSummaryDto } from '@/api/finance';

/** Participant ids, in id order: Ana, Bruno, Carla. */
export const ANA = '00000000-0000-4000-8000-00000000000a';
export const BRUNO = '00000000-0000-4000-8000-00000000000b';
export const CARLA = '00000000-0000-4000-8000-00000000000c';

export const person = (
  participantId: string | null,
  userId: string,
  displayName: string,
  over: Partial<FinancePersonDto> = {},
): FinancePersonDto => ({
  participantId,
  userId,
  displayName,
  currentMember: true,
  paidMinor: 0,
  shareMinor: 0,
  balanceMinor: 0,
  ...over,
});

export const expense = (over: Partial<ExpenseDto> = {}): ExpenseDto => ({
  id: 'e1',
  tripId: 't1',
  currency: 'EUR',
  description: 'Dinner',
  category: 'FOOD_AND_DRINK',
  amountMinor: 9000,
  date: '2099-03-12',
  payerParticipantId: ANA,
  splitMethod: 'EQUAL',
  shares: [
    { participantId: ANA, amountMinor: 3000 },
    { participantId: BRUNO, amountMinor: 3000 },
    { participantId: CARLA, amountMinor: 3000 },
  ],
  notes: null,
  createdByUserId: 'user-1',
  version: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  canEdit: true,
  canDelete: true,
  ...over,
});

/** The summary the server would give for these expenses, seen by `me` (default Ana, the owner). */
export function summaryOf(
  expenses: ExpenseDto[],
  {
    me = 'user-1',
    people = [
      person(ANA, 'user-1', 'Ana'),
      person(BRUNO, 'user-2', 'Bruno'),
      person(CARLA, 'user-3', 'Carla'),
    ],
    over = {},
  }: { me?: string; people?: FinancePersonDto[]; over?: Partial<FinanceSummaryDto> } = {},
): FinanceSummaryDto {
  const filled = people.map((p) => {
    const paid = expenses
      .filter((e) => e.payerParticipantId === p.participantId)
      .reduce((sum, e) => sum + e.amountMinor, 0);
    const share = expenses
      .flatMap((e) => e.shares)
      .filter((s) => s.participantId === p.participantId)
      .reduce((sum, s) => sum + s.amountMinor, 0);
    return { ...p, paidMinor: paid, shareMinor: share, balanceMinor: paid - share };
  });
  const total = expenses.reduce((sum, e) => sum + e.amountMinor, 0);
  const mine = filled.find((p) => p.userId === me)!;
  const debtor = filled.find((p) => p.balanceMinor < 0);
  const creditor = filled.find((p) => p.balanceMinor > 0);
  return {
    currency: 'EUR',
    minorUnitDigits: 2,
    currencyLocked: expenses.length > 0,
    canManageSettings: me === 'user-1',
    budgetMinor: null,
    budgetRemainingMinor: null,
    overBudget: false,
    totalSpentMinor: total,
    expenseCount: expenses.length,
    me: mine,
    participants: filled,
    suggestedTransfers:
      debtor && creditor
        ? [
            {
              fromParticipantId: debtor.participantId!,
              toParticipantId: creditor.participantId!,
              amountMinor: Math.min(-debtor.balanceMinor, creditor.balanceMinor),
            },
          ]
        : [],
    categories: total ? [{ category: 'FOOD_AND_DRINK', amountMinor: total }] : [],
    ...over,
  };
}
