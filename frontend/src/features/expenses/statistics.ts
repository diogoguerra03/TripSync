/**
 * What the budget and statistics show. Amounts stay whole minor units and are only ever added;
 * division happens for the length of a bar and the text of a percentage, never for money.
 */
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseDto,
  type FinancePersonDto,
  type FinanceSummaryDto,
} from '@/api/finance';

import { byId } from './money';

export type CategoryTotal = { category: ExpenseCategory; amountMinor: number };

/** Largest first; equal amounts in the categories' own order. */
export function sortCategories(totals: readonly CategoryTotal[]): CategoryTotal[] {
  return [...totals].sort(
    (a, b) =>
      b.amountMinor - a.amountMinor ||
      EXPENSE_CATEGORIES.indexOf(a.category) - EXPENSE_CATEGORIES.indexOf(b.category),
  );
}

/**
 * The viewer's allocated shares by category: what is theirs of each expense, whoever paid it. Null
 * when the list does not add up to the share the server gave, so that nothing misleading is shown.
 * The list holds only live expenses; recorded payments are not in it.
 */
export function personalCategories(
  summary: FinanceSummaryDto,
  expenses: readonly ExpenseDto[],
): CategoryTotal[] | null {
  const me = summary.me.participantId;
  const totals = new Map<ExpenseCategory, number>();
  let all = 0;
  for (const expense of expenses) {
    if (expense.currency !== summary.currency) return null;
    const mine = expense.shares.find((s) => s.participantId === me);
    if (!mine) continue;
    all += mine.amountMinor;
    if (!Number.isSafeInteger(all)) return null;
    totals.set(expense.category, (totals.get(expense.category) ?? 0) + mine.amountMinor);
  }
  if (all !== summary.me.shareMinor) return null;
  return sortCategories([...totals].map(([category, amountMinor]) => ({ category, amountMinor })));
}

/**
 * Who the spending is allocated to: everybody with a share, and the current members without one.
 * Largest first, then by name and id.
 */
export function spenders(participants: readonly FinancePersonDto[]): FinancePersonDto[] {
  return participants
    .filter((p) => p.currentMember || p.shareMinor > 0)
    .sort(
      (a, b) =>
        b.shareMinor - a.shareMinor ||
        a.displayName.localeCompare(b.displayName) ||
        byId(a.participantId ?? a.userId ?? '', b.participantId ?? b.userId ?? ''),
    );
}

/**
 * "73.5%". Rounding never claims what is not so: only an equal part reads 100%, and something is
 * never 0%. Without a positive whole there is nothing to compare.
 */
export function percentText(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return '0%';
  let tenths = Math.round((part / whole) * 1000);
  if (tenths === 0) return '<0.1%';
  if (part < whole) tenths = Math.min(tenths, 999);
  if (part > whole) tenths = Math.max(tenths, 1001);
  return `${tenths / 10}%`;
}

/** How full a bar is, 0 to 1. */
export const barRatio = (part: number, whole: number) =>
  whole > 0 ? Math.min(1, Math.max(0, part / whole)) : 0;
