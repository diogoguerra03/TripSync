import {
  EXPENSE_CATEGORIES,
  type ExpenseDto,
  type FinancePersonDto,
  type FinanceSummaryDto,
  type SettlementDto,
} from '@/api/finance';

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
  sentMinor: 0,
  receivedMinor: 0,
  ...over,
});

export const settlement = (over: Partial<SettlementDto> = {}): SettlementDto => ({
  id: 's1',
  tripId: 't1',
  currency: 'EUR',
  fromParticipantId: BRUNO,
  toParticipantId: ANA,
  amountMinor: 1000,
  date: '2099-03-13',
  note: null,
  createdByUserId: 'user-2',
  createdAt: '2026-01-02T00:00:00Z',
  canDelete: true,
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

/** As the server's SuggestedTransfers: largest balances first, then by id, until all are zero. */
function suggest(people: FinancePersonDto[]): FinanceSummaryDto['suggestedTransfers'] {
  const side = (sign: number) =>
    people
      .filter((p) => Math.sign(p.balanceMinor) === sign)
      .map((p) => ({ id: p.participantId!, left: Math.abs(p.balanceMinor) }))
      .sort((a, b) => b.left - a.left || (a.id < b.id ? -1 : 1));
  const creditors = side(1);
  const debtors = side(-1);
  const transfers = [];
  for (let c = 0, d = 0; c < creditors.length && d < debtors.length;) {
    const amountMinor = Math.min(creditors[c].left, debtors[d].left);
    transfers.push({
      fromParticipantId: debtors[d].id,
      toParticipantId: creditors[c].id,
      amountMinor,
    });
    creditors[c].left -= amountMinor;
    debtors[d].left -= amountMinor;
    if (creditors[c].left === 0) c++;
    if (debtors[d].left === 0) d++;
  }
  return transfers;
}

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
    settlements = [],
    deletedRecords = 0,
    over = {},
  }: {
    me?: string;
    people?: FinancePersonDto[];
    settlements?: SettlementDto[];
    /** Soft-deleted expenses and payments: they count only for the currency lock. */
    deletedRecords?: number;
    over?: Partial<FinanceSummaryDto>;
  } = {},
): FinanceSummaryDto {
  const filled = people.map((p) => {
    const paid = expenses
      .filter((e) => e.payerParticipantId === p.participantId)
      .reduce((sum, e) => sum + e.amountMinor, 0);
    const share = expenses
      .flatMap((e) => e.shares)
      .filter((s) => s.participantId === p.participantId)
      .reduce((sum, s) => sum + s.amountMinor, 0);
    const sent = settlements
      .filter((s) => s.fromParticipantId === p.participantId)
      .reduce((sum, s) => sum + s.amountMinor, 0);
    const received = settlements
      .filter((s) => s.toParticipantId === p.participantId)
      .reduce((sum, s) => sum + s.amountMinor, 0);
    return {
      ...p,
      paidMinor: paid,
      shareMinor: share,
      sentMinor: sent,
      receivedMinor: received,
      balanceMinor: paid - share + sent - received,
    };
  });
  const total = expenses.reduce((sum, e) => sum + e.amountMinor, 0);
  const mine = filled.find((p) => p.userId === me)!;
  const budget = over.budgetMinor ?? null;
  return {
    currency: 'EUR',
    minorUnitDigits: 2,
    currencyLocked: expenses.length + settlements.length + deletedRecords > 0,
    canManageSettings: me === 'user-1',
    budgetMinor: budget,
    budgetRemainingMinor: budget === null ? null : budget - total,
    overBudget: budget !== null && total > budget,
    totalSpentMinor: total,
    expenseCount: expenses.length,
    settlementCount: settlements.length,
    me: mine,
    participants: filled,
    suggestedTransfers: suggest(filled),
    categories: EXPENSE_CATEGORIES.flatMap((category) => {
      const amountMinor = expenses
        .filter((e) => e.category === category)
        .reduce((sum, e) => sum + e.amountMinor, 0);
      return amountMinor ? [{ category, amountMinor }] : [];
    }),
    ...over,
  };
}
