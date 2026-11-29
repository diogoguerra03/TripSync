/** The expense form as data: what is typed, what it would send, and how two versions combine. */
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseDto,
  type ExpenseInput,
  type SplitMethod,
} from '@/api/finance';
import { parseIsoParts } from '@/features/trips/dates';

import {
  amountText,
  byId,
  equalShares,
  exactState,
  MAX_SHARES,
  moneyProblemMessage,
  parseMoney,
  type Currency,
} from './money';

export const DESCRIPTION_MAX = 100;
export const NOTES_MAX = 500;

export type DraftValues = {
  description: string;
  amount: string;
  category: ExpenseCategory;
  date: string;
  /** A participant id. */
  payer: string;
  method: SplitMethod;
  /** Participant ids sharing the expense. */
  selected: string[];
  /** Typed exact amounts by participant: kept while someone is unticked or the split is equal. */
  exact: Record<string, string>;
  notes: string;
};

export const emptyDraft = (date: string, payer: string, selected: string[]): DraftValues => ({
  description: '',
  amount: '',
  category: EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1],
  date,
  payer,
  method: 'EQUAL',
  selected: [...selected].sort(byId),
  exact: {},
  notes: '',
});

export function draftOf(expense: ExpenseDto, digits: number): DraftValues {
  return {
    description: expense.description,
    amount: amountText(expense.amountMinor, digits),
    category: expense.category,
    date: expense.date,
    payer: expense.payerParticipantId,
    method: expense.splitMethod,
    selected: expense.shares.map((s) => s.participantId).sort(byId),
    exact: Object.fromEntries(
      expense.shares.map((s) => [s.participantId, amountText(s.amountMinor, digits)]),
    ),
    notes: expense.notes ?? '',
  };
}

/** The form of a submission that is still unsettled, as it was sent. */
export function draftOfInput(input: ExpenseInput, digits: number): DraftValues {
  return {
    description: input.description,
    amount: amountText(input.amountMinor, digits),
    category: input.category,
    date: input.date,
    payer: input.payerParticipantId,
    method: input.splitMethod,
    selected: input.shares.map((s) => s.participantId).sort(byId),
    exact: Object.fromEntries(
      input.shares.flatMap((s) =>
        s.amountMinor === undefined
          ? []
          : [[s.participantId, amountText(s.amountMinor, digits)] as const],
      ),
    ),
    notes: input.notes ?? '',
  };
}

export type DraftErrors = Partial<
  Record<'description' | 'amount' | 'date' | 'payer' | 'shares' | 'notes', string>
>;

export type Built = { ok: true; input: ExpenseInput } | { ok: false; errors: DraftErrors };

/**
 * What the form would send, or what is wrong with it. Nothing is rounded or adjusted. `eligible`
 * are the participants who may be named: selected people outside it stop the save.
 */
export function buildInput(
  values: DraftValues,
  currency: Currency,
  digits: number,
  eligible: ReadonlySet<string>,
): Built {
  const errors: DraftErrors = {};
  const description = values.description.trim();
  if (!description) errors.description = 'Enter a description.';
  else if ([...description].length > DESCRIPTION_MAX) {
    errors.description = `Use at most ${DESCRIPTION_MAX} characters.`;
  }
  const amount = parseMoney(values.amount, digits);
  if (!amount.ok) errors.amount = moneyProblemMessage(amount.problem, digits);
  if (!parseIsoParts(values.date)) errors.date = 'Enter a date as YYYY-MM-DD.';
  if (!values.payer) errors.payer = 'Choose who paid.';
  else if (!eligible.has(values.payer)) errors.payer = 'This person can no longer be chosen.';
  const notes = values.notes.trim();
  if ([...notes].length > NOTES_MAX) errors.notes = `Use at most ${NOTES_MAX} characters.`;

  const selected = [...values.selected].sort(byId);
  let shares: ExpenseInput['shares'] = [];
  if (selected.length === 0) errors.shares = 'Choose at least one person.';
  else if (selected.length > MAX_SHARES) errors.shares = `Choose at most ${MAX_SHARES} people.`;
  else if (selected.some((id) => !eligible.has(id))) {
    errors.shares = 'Untick the people who can no longer be chosen.';
  } else if (values.method === 'EQUAL') {
    if (amount.ok && !equalShares(amount.minor, selected)) {
      errors.shares = 'The amount is too small to split between this many people.';
    }
    shares = selected.map((participantId) => ({ participantId }));
  } else {
    const typed = selected.map((id) => values.exact[id] ?? '');
    const state = exactState(amount.ok ? amount.minor : null, typed, digits);
    if (!state.complete) errors.shares = 'Give everyone selected an amount that adds up exactly.';
    else {
      shares = selected.map((participantId) => {
        const parsed = parseMoney(values.exact[participantId], digits);
        return { participantId, amountMinor: parsed.ok ? parsed.minor : 0 };
      });
    }
  }
  if (Object.keys(errors).length || !amount.ok) return { ok: false, errors };
  return {
    ok: true,
    input: {
      currency,
      description,
      category: values.category,
      amountMinor: amount.minor,
      date: values.date,
      payerParticipantId: values.payer,
      splitMethod: values.method,
      shares,
      notes: notes || null,
    },
  };
}

/** Whether a stored expense is what was sent (the server normalises text; equal shares are its own). */
export function sameExpense(expense: ExpenseDto, input: ExpenseInput): boolean {
  const amounts = new Map(expense.shares.map((s) => [s.participantId, s.amountMinor]));
  const text = (value: string | null) => (value ?? '').replace(/\r\n?/g, '\n').trim();
  return (
    expense.currency === input.currency &&
    expense.description.trim() === input.description.trim() &&
    expense.category === input.category &&
    expense.amountMinor === input.amountMinor &&
    expense.date === input.date &&
    expense.payerParticipantId === input.payerParticipantId &&
    expense.splitMethod === input.splitMethod &&
    text(expense.notes) === text(input.notes) &&
    expense.shares.length === input.shares.length &&
    input.shares.every(
      (s) =>
        amounts.has(s.participantId) &&
        (input.splitMethod === 'EQUAL' || amounts.get(s.participantId) === s.amountMinor),
    )
  );
}

/** One writing of an amount: "90", "90.00" and "90,0" are the same. */
const plain = (text: string) =>
  text
    .trim()
    .replace(',', '.')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');

/** The money fields: they only make sense together and are never mixed from two versions. */
const money = (v: DraftValues) =>
  JSON.stringify([
    plain(v.amount),
    v.payer,
    v.method,
    [...v.selected].sort(byId),
    v.method === 'EXACT' ? [...v.selected].sort(byId).map((id) => plain(v.exact[id] ?? '')) : null,
  ]);

const pickMoney = (v: DraftValues) => ({
  amount: v.amount,
  payer: v.payer,
  method: v.method,
  selected: v.selected,
  exact: v.exact,
});

export type Rebased = {
  values: DraftValues;
  /** Both changed the money, differently: the user has to choose. */
  moneyConflict: boolean;
};

/**
 * What the form should hold once somebody else's version is read: fields not touched take theirs,
 * touched ones keep the typed text. The money group (amount, payer, method, shares) moves as one:
 * if both changed it, mine stays on screen and the choice is asked.
 */
export function rebase(base: DraftValues, mine: DraftValues, theirs: DraftValues): Rebased {
  const keep = <K extends 'description' | 'category' | 'date' | 'notes'>(key: K) =>
    mine[key] === base[key] ? theirs[key] : mine[key];
  const iChanged = money(mine) !== money(base);
  const theyChanged = money(theirs) !== money(base);
  const moneyConflict = iChanged && theyChanged && money(mine) !== money(theirs);
  return {
    values: {
      description: keep('description'),
      category: keep('category'),
      date: keep('date'),
      notes: keep('notes'),
      ...pickMoney(iChanged ? mine : theirs),
    },
    moneyConflict,
  };
}

export const withTheirMoney = (mine: DraftValues, theirs: DraftValues): DraftValues => ({
  ...mine,
  ...pickMoney(theirs),
});
