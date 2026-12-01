import {
  buildInput,
  draftOf,
  draftOfInput,
  emptyDraft,
  rebase,
  sameExpense,
  type DraftValues,
} from './draft';
import { ANA, BRUNO, CARLA, expense, settlement, summaryOf } from './testFixtures';
import { reconciles } from './useFinance';

// `useFinance` reaches the API client, which needs a configured session library.
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const everyone = new Set([ANA, BRUNO, CARLA]);

const filled = (over: Partial<DraftValues> = {}): DraftValues => ({
  ...emptyDraft('2099-03-12', ANA, [CARLA, ANA, BRUNO]),
  description: ' Taxi ',
  amount: '10',
  ...over,
});

const errorsOf = (values: DraftValues) => {
  const built = buildInput(values, 'EUR', 2, everyone);
  return built.ok ? [] : Object.keys(built.errors);
};

describe('what the form sends', () => {
  it('sends an equal split without amounts, ids in order, text trimmed and blank notes as none', () => {
    expect(buildInput(filled({ notes: '  ' }), 'EUR', 2, everyone)).toEqual({
      ok: true,
      input: {
        currency: 'EUR',
        description: 'Taxi',
        category: 'OTHER',
        amountMinor: 1000,
        date: '2099-03-12',
        payerParticipantId: ANA,
        splitMethod: 'EQUAL',
        shares: [{ participantId: ANA }, { participantId: BRUNO }, { participantId: CARLA }],
        notes: null,
      },
    });
  });

  it('sends exact amounts of the selected only, and only when they add up', () => {
    const exact = filled({
      method: 'EXACT',
      selected: [ANA, BRUNO],
      exact: { [ANA]: '7,5', [BRUNO]: '2.50', [CARLA]: '99' },
    });
    const built = buildInput(exact, 'EUR', 2, everyone);
    expect(built.ok && built.input.shares).toEqual([
      { participantId: ANA, amountMinor: 750 },
      { participantId: BRUNO, amountMinor: 250 },
    ]);
    expect(errorsOf({ ...exact, exact: { [ANA]: '7.50', [BRUNO]: '2.49' } })).toEqual(['shares']);
  });

  it('refuses what is missing or not allowed, and rounds nothing', () => {
    expect(errorsOf(filled({ description: ' ' }))).toEqual(['description']);
    expect(errorsOf(filled({ amount: '1.005' }))).toEqual(['amount']);
    expect(errorsOf(filled({ date: '2099-02-30' }))).toEqual(['date']);
    expect(errorsOf(filled({ payer: '' }))).toEqual(['payer']);
    expect(errorsOf(filled({ selected: [] }))).toEqual(['shares']);
    expect(errorsOf(filled({ amount: '0.02' }))).toEqual(['shares']);
    expect(errorsOf(filled({ selected: [ANA, 'stranger'] }))).toEqual(['shares']);
    expect(errorsOf(filled({ payer: 'stranger' }))).toEqual(['payer']);
  });

  it('lets the payer have no share', () => {
    expect(errorsOf(filled({ payer: ANA, selected: [BRUNO] }))).toEqual([]);
  });

  it('reads an expense and an unsettled submission back into the same form', () => {
    const exact = expense({
      splitMethod: 'EXACT',
      amountMinor: 1000,
      shares: [
        { participantId: ANA, amountMinor: 400 },
        { participantId: BRUNO, amountMinor: 600 },
      ],
      notes: 'n',
    });
    const built = buildInput(draftOf(exact, 2), 'EUR', 2, everyone);
    expect(built.ok && sameExpense(exact, built.input)).toBe(true);
    if (built.ok) expect(draftOfInput(built.input, 2)).toEqual(draftOf(exact, 2));
  });

  it('tells apart the same people with other exact amounts, another split or currency', () => {
    const stored = expense({
      splitMethod: 'EXACT',
      amountMinor: 1000,
      shares: [
        { participantId: ANA, amountMinor: 400 },
        { participantId: BRUNO, amountMinor: 600 },
      ],
    });
    const built = buildInput(draftOf(stored, 2), 'EUR', 2, everyone);
    if (!built.ok) throw new Error('not built');
    const swapped = [
      { participantId: ANA, amountMinor: 600 },
      { participantId: BRUNO, amountMinor: 400 },
    ];
    expect(sameExpense({ ...stored, shares: swapped }, built.input)).toBe(false);
    expect(sameExpense({ ...stored, splitMethod: 'EQUAL' }, built.input)).toBe(false);
    expect(sameExpense({ ...stored, currency: 'USD' }, built.input)).toBe(false);
  });

  it('takes one amount written two ways for no change of the money', () => {
    const base = draftOf(expense(), 2);
    const mine = { ...base, amount: '90' };
    const theirs = { ...base, payer: BRUNO };
    expect(rebase(base, mine, theirs)).toMatchObject({
      moneyConflict: false,
      values: { payer: BRUNO },
    });
  });

  it('tells apart a stored expense that is not what was sent', () => {
    const stored = expense();
    const built = buildInput(draftOf(stored, 2), 'EUR', 2, everyone);
    if (!built.ok) throw new Error('not built');
    expect(sameExpense(stored, built.input)).toBe(true);
    for (const changed of [
      { amountMinor: 9001 },
      { description: 'Lunch' },
      { payerParticipantId: BRUNO },
      { date: '2099-03-13' },
      { category: 'OTHER' as const },
      { notes: 'x' },
      { shares: stored.shares.slice(1) },
    ]) {
      expect(sameExpense({ ...stored, ...changed }, built.input)).toBe(false);
    }
  });
});

describe('another version while editing', () => {
  const base = draftOf(expense(), 2);

  it('takes their untouched fields and keeps mine', () => {
    const mine = { ...base, description: 'Mine' };
    const theirs = { ...base, date: '2099-03-14', amount: '99.00' };
    expect(rebase(base, mine, theirs)).toEqual({
      values: { ...mine, date: '2099-03-14', amount: '99.00' },
      moneyConflict: false,
    });
  });

  it('never mixes the money of two versions: both changing it is a choice', () => {
    const mine = { ...base, amount: '120.00' };
    const theirs = { ...base, payer: BRUNO };
    const result = rebase(base, mine, theirs);
    expect(result.moneyConflict).toBe(true);
    // All of mine stays on screen: not my amount with their payer.
    expect(result.values.amount).toBe('120.00');
    expect(result.values.payer).toBe(ANA);
  });

  it('is no conflict when both made the same change', () => {
    const same = { ...base, amount: '120.00' };
    expect(rebase(base, same, same).moneyConflict).toBe(false);
  });
});

describe('whether a summary and a list are of one state', () => {
  it('counts the recorded payments too, and each person’s sent and received', () => {
    const list = [expense()];
    const payments = [settlement({ amountMinor: 1000 })];
    const summary = summaryOf(list, { settlements: payments });
    expect(reconciles(summary, list, payments)).toBe(true);
    expect(reconciles(summary, list, [])).toBe(false);
    expect(reconciles(summaryOf(list), list, payments)).toBe(false);
    // Another amount, direction or currency than the one counted.
    expect(reconciles(summary, list, [settlement({ amountMinor: 999 })])).toBe(false);
    const reversed = settlement({ fromParticipantId: ANA, toParticipantId: BRUNO });
    expect(reconciles(summary, list, [reversed])).toBe(false);
    expect(reconciles(summary, list, [settlement({ currency: 'USD' })])).toBe(false);
  });

  const list = [expense(), expense({ id: 'e2', payerParticipantId: BRUNO })];

  it('agrees for a matching pair, with an unprepared member', () => {
    const summary = summaryOf(list);
    summary.participants.push({ ...summary.participants[2], participantId: null, userId: 'u9' });
    summary.participants[3] = {
      ...summary.participants[3],
      paidMinor: 0,
      shareMinor: 0,
      balanceMinor: 0,
    };
    expect(reconciles(summary, list, [])).toBe(true);
  });

  it('does not when the total, the count, anybody’s figures or the currency differ', () => {
    expect(reconciles(summaryOf(list), list.slice(1), [])).toBe(false);
    expect(reconciles(summaryOf([list[0]]), list, [])).toBe(false);
    // The same total and count, but another payer.
    const moved = [list[0], { ...list[1], payerParticipantId: CARLA }];
    expect(reconciles(summaryOf(list), moved, [])).toBe(false);
    expect(reconciles(summaryOf(list, { over: { currency: 'USD' } }), list, [])).toBe(false);
  });

  it('does not when a category total differs, is missing or is listed twice', () => {
    const good = summaryOf(list);
    const [food] = good.categories;
    for (const categories of [
      [],
      [{ ...food, category: 'OTHER' as const }],
      [{ ...food, amountMinor: food.amountMinor - 1 }],
      [food, food],
    ]) {
      expect(reconciles({ ...good, categories }, list, [])).toBe(false);
    }
    const two = [expense(), expense({ id: 'e2', category: 'OTHER' })];
    const both = summaryOf(two);
    const [first] = both.categories;
    expect(reconciles({ ...both, categories: [first, first] }, two, [])).toBe(false);
  });
});
