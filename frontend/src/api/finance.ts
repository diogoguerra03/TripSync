/**
 * The money routes of a trip. Every answer is checked as a whole: an amount that is not an exact
 * integer, an unknown currency or a missing field makes the answer unreadable, never a zero.
 *
 * Two kinds of id are never mixed: `userId` is an account, `participantId` (and every
 * `...ParticipantId`) a financial identity of one trip.
 */
import { byId, CURRENCIES, type Currency } from '@/features/expenses/money';

import { ApiError, apiFetch } from './client';
import { withDeadline } from './deadline';

export const EXPENSE_CATEGORIES = [
  'ACCOMMODATION',
  'TRANSPORT',
  'FOOD_AND_DRINK',
  'ACTIVITIES',
  'SHOPPING',
  'OTHER',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const SPLIT_METHODS = ['EQUAL', 'EXACT'] as const;
export type SplitMethod = (typeof SPLIT_METHODS)[number];

export type ShareDto = { participantId: string; amountMinor: number };

export type ExpenseDto = {
  id: string;
  tripId: string;
  currency: Currency;
  description: string;
  category: ExpenseCategory;
  amountMinor: number;
  date: string;
  payerParticipantId: string;
  splitMethod: SplitMethod;
  shares: ShareDto[];
  notes: string | null;
  createdByUserId: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
};

export type FinancePersonDto = {
  /** Null for a current member who has never been prepared. */
  participantId: string | null;
  /** Null only for a guest, which nothing creates yet. */
  userId: string | null;
  displayName: string;
  currentMember: boolean;
  paidMinor: number;
  shareMinor: number;
  /** Positive: the person is owed. Negative: the person owes. */
  balanceMinor: number;
  /** Recorded payments they made and were made to them. */
  sentMinor: number;
  receivedMinor: number;
};

export type TransferDto = {
  fromParticipantId: string;
  toParticipantId: string;
  amountMinor: number;
};

export type FinanceSummaryDto = {
  currency: Currency;
  minorUnitDigits: number;
  currencyLocked: boolean;
  canManageSettings: boolean;
  budgetMinor: number | null;
  budgetRemainingMinor: number | null;
  overBudget: boolean;
  totalSpentMinor: number;
  expenseCount: number;
  /** Live recorded payments. They are not spending. */
  settlementCount: number;
  me: FinancePersonDto;
  participants: FinancePersonDto[];
  suggestedTransfers: TransferDto[];
  categories: { category: ExpenseCategory; amountMinor: number }[];
};

export type PreparedMemberDto = {
  participantId: string;
  userId: string;
  displayName: string;
  role: 'OWNER' | 'MEMBER';
};

/** The body of a creation, without its key. An equal split carries no amounts. */
export type ExpenseInput = {
  currency: Currency;
  description: string;
  category: ExpenseCategory;
  amountMinor: number;
  date: string;
  payerParticipantId: string;
  splitMethod: SplitMethod;
  shares: { participantId: string; amountMinor?: number }[];
  notes: string | null;
};

export type CreateExpenseInput = ExpenseInput & { clientKey: string };

/** A payment made outside TripSync, as recorded. */
export type SettlementDto = {
  id: string;
  tripId: string;
  currency: Currency;
  fromParticipantId: string;
  toParticipantId: string;
  amountMinor: number;
  date: string;
  note: string | null;
  createdByUserId: string;
  createdAt: string;
  canDelete: boolean;
};

export type SettlementInput = {
  currency: Currency;
  fromParticipantId: string;
  toParticipantId: string;
  amountMinor: number;
  date: string;
  note: string | null;
};

export type CreateSettlementInput = SettlementInput & {
  clientKey: string;
  /** Similar records the person was shown and records this one in spite of. Not part of the payment. */
  confirmedSimilarIds?: string[];
};

export const FINANCE_WRITE_DEADLINE_MS = 20_000;

function unreadable(): ApiError {
  return new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
}

type Raw = Record<string, unknown>;
const object = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const textOrNull = (value: unknown) => value === null || typeof value === 'string';
const integer = (value: unknown): value is number => Number.isSafeInteger(value);
const natural = (value: unknown) => integer(value) && value >= 0;
const positive = (value: unknown) => integer(value) && value > 0;
const oneOf = (list: readonly string[], value: unknown) =>
  typeof value === 'string' && list.includes(value);

function isShare(value: unknown): value is ShareDto {
  return object(value) && text(value.participantId) && positive(value.amountMinor);
}

export function isExpense(value: unknown): value is ExpenseDto {
  if (!object(value)) return false;
  const { shares } = value;
  return (
    text(value.id) &&
    text(value.tripId) &&
    oneOf(CURRENCIES, value.currency) &&
    text(value.description) &&
    oneOf(EXPENSE_CATEGORIES, value.category) &&
    positive(value.amountMinor) &&
    typeof value.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
    text(value.payerParticipantId) &&
    oneOf(SPLIT_METHODS, value.splitMethod) &&
    Array.isArray(shares) &&
    shares.length > 0 &&
    shares.every(isShare) &&
    new Set(shares.map((s) => s.participantId)).size === shares.length &&
    // The shares are the authority on who owes what: they have to be the whole expense.
    shares.reduce((sum, s) => sum + s.amountMinor, 0) === value.amountMinor &&
    textOrNull(value.notes) &&
    text(value.createdByUserId) &&
    natural(value.version) &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    typeof value.canEdit === 'boolean' &&
    typeof value.canDelete === 'boolean'
  );
}

function isPerson(value: unknown): value is FinancePersonDto {
  return (
    object(value) &&
    (value.participantId === null || text(value.participantId)) &&
    (value.userId === null || text(value.userId)) &&
    typeof value.displayName === 'string' &&
    typeof value.currentMember === 'boolean' &&
    natural(value.paidMinor) &&
    natural(value.shareMinor) &&
    integer(value.balanceMinor) &&
    natural(value.sentMinor) &&
    natural(value.receivedMinor)
  );
}

/** What is left is the budget less the spending, and it is over when that is below zero. */
function budgetAgrees({ budgetMinor, budgetRemainingMinor, totalSpentMinor, overBudget }: Raw) {
  if (budgetMinor === null) return budgetRemainingMinor === null && overBudget === false;
  const left = (budgetMinor as number) - (totalSpentMinor as number);
  return budgetRemainingMinor === left && overBudget === left < 0;
}

export function isSummary(value: unknown): value is FinanceSummaryDto {
  if (!object(value)) return false;
  const { participants, suggestedTransfers, categories } = value;
  return (
    oneOf(CURRENCIES, value.currency) &&
    (value.minorUnitDigits === 0 || value.minorUnitDigits === 2) &&
    typeof value.currencyLocked === 'boolean' &&
    typeof value.canManageSettings === 'boolean' &&
    (value.budgetMinor === null || positive(value.budgetMinor)) &&
    (value.budgetRemainingMinor === null || integer(value.budgetRemainingMinor)) &&
    typeof value.overBudget === 'boolean' &&
    natural(value.totalSpentMinor) &&
    budgetAgrees(value) &&
    natural(value.expenseCount) &&
    natural(value.settlementCount) &&
    isPerson(value.me) &&
    Array.isArray(participants) &&
    participants.every(isPerson) &&
    Array.isArray(suggestedTransfers) &&
    suggestedTransfers.every(
      (t) =>
        object(t) &&
        text(t.fromParticipantId) &&
        text(t.toParticipantId) &&
        positive(t.amountMinor),
    ) &&
    Array.isArray(categories) &&
    categories.every(
      (c) => object(c) && oneOf(EXPENSE_CATEGORIES, c.category) && positive(c.amountMinor),
    )
  );
}

export function isSettlement(value: unknown): value is SettlementDto {
  return (
    object(value) &&
    text(value.id) &&
    text(value.tripId) &&
    oneOf(CURRENCIES, value.currency) &&
    text(value.fromParticipantId) &&
    text(value.toParticipantId) &&
    value.fromParticipantId !== value.toParticipantId &&
    positive(value.amountMinor) &&
    typeof value.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
    textOrNull(value.note) &&
    text(value.createdByUserId) &&
    typeof value.createdAt === 'string' &&
    typeof value.canDelete === 'boolean'
  );
}

function isPrepared(value: unknown): value is PreparedMemberDto {
  return (
    object(value) &&
    text(value.participantId) &&
    text(value.userId) &&
    typeof value.displayName === 'string' &&
    (value.role === 'OWNER' || value.role === 'MEMBER')
  );
}

export type SettingsValues = { currency: Currency; budgetMinor: number | null };

const trip = (tripId: string) => `/trips/${encodeURIComponent(tripId)}`;

function asSummary(body: unknown): FinanceSummaryDto {
  if (!isSummary(body)) throw unreadable();
  return body;
}

function asExpense(body: unknown): ExpenseDto {
  if (!isExpense(body)) throw unreadable();
  return {
    ...body,
    shares: [...body.shares].sort((a, b) => byId(a.participantId, b.participantId)),
  };
}

function items<T>(body: unknown, guard: (value: unknown) => value is T): T[] {
  const list = object(body) ? body.items : undefined;
  if (!Array.isArray(list) || !list.every(guard)) throw unreadable();
  return list;
}

export async function getFinance(
  tripId: string,
  signal: AbortSignal | undefined,
  expectUserId: string,
): Promise<FinanceSummaryDto> {
  return asSummary(await apiFetch<unknown>(`${trip(tripId)}/finance`, { signal, expectUserId }));
}

/** The live expenses in the server's order, which is kept. */
export async function getExpenses(
  tripId: string,
  signal: AbortSignal | undefined,
  expectUserId: string,
): Promise<ExpenseDto[]> {
  const body = await apiFetch<unknown>(`${trip(tripId)}/expenses`, { signal, expectUserId });
  return items(body, isExpense).map(asExpense);
}

/** One write, bounded overall and never sent again by itself. */
function write(url: string, init: { method: string; json?: unknown; expectUserId: string }) {
  return withDeadline(
    (signal) => apiFetch<unknown>(url, { ...init, signal, timeoutMs: FINANCE_WRITE_DEADLINE_MS }),
    undefined,
    FINANCE_WRITE_DEADLINE_MS,
  );
}

/** Identities for the current members who have none. Idempotent on the server. */
export async function prepareParticipants(
  tripId: string,
  expectUserId: string,
): Promise<PreparedMemberDto[]> {
  const body = await write(`${trip(tripId)}/finance/participants/prepare`, {
    method: 'POST',
    expectUserId,
  });
  return items(body, isPrepared);
}

/**
 * Currency and budget, always both (null: no budget), with the ones the person saw: if the server has
 * others by now it refuses with `settings_changed`, unless it already has what is asked.
 */
export async function changeFinanceSettings(
  tripId: string,
  settings: SettingsValues & { expected: SettingsValues },
  expectUserId: string,
): Promise<FinanceSummaryDto> {
  return asSummary(
    await write(`${trip(tripId)}/finance/settings`, {
      method: 'PUT',
      json: settings,
      expectUserId,
    }),
  );
}

/**
 * 201 for a new expense, 200 for the replay of one already created: the expense as it is now, which
 * may have been changed since. Send the same body again only with the same `clientKey`.
 */
export async function createExpense(
  tripId: string,
  input: CreateExpenseInput,
  expectUserId: string,
): Promise<ExpenseDto> {
  return asExpense(
    await write(`${trip(tripId)}/expenses`, { method: 'POST', json: input, expectUserId }),
  );
}

/** The whole expense, based on one version of it. */
export async function updateExpense(
  tripId: string,
  expenseId: string,
  input: ExpenseInput & { version: number },
  expectUserId: string,
): Promise<ExpenseDto> {
  return asExpense(
    await write(`${trip(tripId)}/expenses/${encodeURIComponent(expenseId)}`, {
      method: 'PUT',
      json: input,
      expectUserId,
    }),
  );
}

export async function deleteExpense(
  tripId: string,
  expenseId: string,
  expectUserId: string,
): Promise<void> {
  await write(`${trip(tripId)}/expenses/${encodeURIComponent(expenseId)}`, {
    method: 'DELETE',
    expectUserId,
  });
}

/** The live recorded payments in the server's order, which is kept. */
export async function getSettlements(
  tripId: string,
  signal: AbortSignal | undefined,
  expectUserId: string,
): Promise<SettlementDto[]> {
  const body = await apiFetch<unknown>(`${trip(tripId)}/settlements`, { signal, expectUserId });
  return items(body, isSettlement);
}

/**
 * Records a payment made elsewhere; no money moves. 201 for a new record, 200 for the replay of one
 * already made. Send the same body again only with the same `clientKey`.
 */
export async function createSettlement(
  tripId: string,
  input: CreateSettlementInput,
  expectUserId: string,
): Promise<SettlementDto> {
  const body = await write(`${trip(tripId)}/settlements`, {
    method: 'POST',
    json: input,
    expectUserId,
  });
  if (!isSettlement(body)) throw unreadable();
  return body;
}

const OUTCOMES = ['RECORDED', 'DELETED', 'CANCELLED'] as const;
export type CancellationOutcome = (typeof OUTCOMES)[number];

/**
 * Settles a creation of unknown outcome: says whether it was recorded (or recorded and deleted), and
 * if it was not, makes sure that it never will be.
 */
export async function cancelCreation(
  tripId: string,
  kind: 'expense' | 'settlement',
  clientKey: string,
  expectUserId: string,
): Promise<CancellationOutcome> {
  const body = await write(`${trip(tripId)}/${kind}s/cancellations`, {
    method: 'POST',
    json: { clientKey },
    expectUserId,
  });
  const outcome = object(body) ? body.outcome : undefined;
  if (!oneOf(OUTCOMES, outcome)) throw unreadable();
  return outcome as CancellationOutcome;
}

export async function deleteSettlement(
  tripId: string,
  settlementId: string,
  expectUserId: string,
): Promise<void> {
  await write(`${trip(tripId)}/settlements/${encodeURIComponent(settlementId)}`, {
    method: 'DELETE',
    expectUserId,
  });
}
