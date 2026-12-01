import { ANA, expense, summaryOf } from '@/features/expenses/testFixtures';

import { apiFetch } from './client';
import {
  changeFinanceSettings,
  createExpense,
  createSettlement,
  deleteExpense,
  getExpenses,
  getFinance,
  isExpense,
  isSummary,
  prepareParticipants,
  updateExpense,
} from './finance';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('./client', () => ({
  ...jest.requireActual('./client'),
  apiFetch: jest.fn(),
}));

const fetch = apiFetch as jest.Mock;
beforeEach(() => fetch.mockReset());

const unreadable = expect.objectContaining({ kind: 'invalid_response' });

describe('what of an answer is accepted', () => {
  it('accepts the server’s shapes, signed balances and members without an identity', () => {
    const summary = summaryOf([expense()]);
    expect(isSummary(summary)).toBe(true);
    expect(summary.participants.some((p) => p.balanceMinor < 0)).toBe(true);
    expect(
      isSummary({ ...summary, me: { ...summary.me, participantId: null, balanceMinor: -5 } }),
    ).toBe(true);
    expect(isExpense(expense())).toBe(true);
  });

  // 9000 spent: under, exactly at and over the budget.
  it.each([10000, 9000, 8999])('accepts a budget of %i with what is left of it', (budgetMinor) => {
    expect(isSummary(summaryOf([expense()], { over: { budgetMinor } }))).toBe(true);
  });

  it.each<[string, object]>([
    // The shares always add up to the amount, so that only the amount can be what is refused.
    [
      'a fractional amount',
      { amountMinor: 90.5, shares: [{ participantId: ANA, amountMinor: 90.5 }] },
    ],
    [
      'an amount beyond exactness',
      { amountMinor: 2 ** 53, shares: [{ participantId: ANA, amountMinor: 2 ** 53 }] },
    ],
    ['an amount as text', { amountMinor: '9000' }],
    [
      'a negative amount',
      { amountMinor: -9000, shares: [{ participantId: ANA, amountMinor: -9000 }] },
    ],
    ['no amount', { amountMinor: undefined }],
    ['an unknown currency', { currency: 'HUF' }],
    ['an unknown category', { category: 'SIGHTSEEING' }],
    ['an unknown split', { splitMethod: 'PERCENT' }],
    ['no shares, for nothing', { amountMinor: 0, shares: [] }],
    [
      'a share of zero',
      {
        shares: [
          { participantId: ANA, amountMinor: 9000 },
          { participantId: 'b', amountMinor: 0 },
        ],
      },
    ],
    ['shares that are not the whole', { shares: [{ participantId: ANA, amountMinor: 8999 }] }],
    [
      'somebody twice',
      {
        shares: [
          { participantId: ANA, amountMinor: 4500 },
          { participantId: ANA, amountMinor: 4500 },
        ],
      },
    ],
    ['no permission flags', { canEdit: undefined }],
    ['no version', { version: undefined }],
  ])('refuses an expense with %s', (_name, over) => {
    expect(isExpense({ ...expense(), ...over })).toBe(false);
  });

  it.each<[string, object]>([
    ['no total', { totalSpentMinor: undefined }],
    ['a negative total', { totalSpentMinor: -1 }],
    ['other decimals', { minorUnitDigits: 3 }],
    ['a person without a balance', { me: { ...summaryOf([]).me, balanceMinor: null } }],
    ['no people', { participants: undefined }],
    [
      'a suggestion of nothing',
      { suggestedTransfers: [{ fromParticipantId: 'a', toParticipantId: 'b', amountMinor: 0 }] },
    ],
    ['a budget of zero', { budgetMinor: 0 }],
    ['a remainder without a budget', { budgetRemainingMinor: 0 }],
    ['over without a budget', { overBudget: true }],
    [
      'a remainder that is not the budget less the spending',
      { budgetMinor: 5, budgetRemainingMinor: 4, overBudget: false },
    ],
    [
      'over that the remainder does not say',
      { budgetMinor: 5, budgetRemainingMinor: 5, overBudget: true },
    ],
    ['no count of payments', { settlementCount: undefined }],
    ['a person without what they sent', { me: { ...summaryOf([]).me, sentMinor: undefined } }],
    ['a person with a negative receipt', { me: { ...summaryOf([]).me, receivedMinor: -1 } }],
  ])('refuses a summary with %s', (_name, over) => {
    expect(isSummary({ ...summaryOf([]), ...over })).toBe(false);
  });

  it('fails the whole answer instead of showing a zero', async () => {
    fetch.mockResolvedValue({ ...summaryOf([]), totalSpentMinor: null });
    await expect(getFinance('t1', undefined, 'u')).rejects.toEqual(unreadable);
    const half = {
      ...expense(),
      amountMinor: 1.5,
      shares: [{ participantId: ANA, amountMinor: 1.5 }],
    };
    fetch.mockResolvedValue({ items: [expense(), half] });
    await expect(getExpenses('t1', undefined, 'u')).rejects.toEqual(unreadable);
    fetch.mockResolvedValue({});
    await expect(getExpenses('t1', undefined, 'u')).rejects.toEqual(unreadable);
    await expect(prepareParticipants('t1', 'u')).rejects.toEqual(unreadable);
  });
});

describe('requests', () => {
  it('treats an unreadable answer to a recording as unreadable, never as recorded', async () => {
    fetch.mockResolvedValue({});
    const input = {
      clientKey: 'k',
      currency: 'EUR' as const,
      fromParticipantId: ANA,
      toParticipantId: 'b',
      amountMinor: 1,
      date: '2099-01-01',
      note: null,
    };
    await expect(createSettlement('t', input, 'u')).rejects.toEqual(unreadable);
  });

  const sent = () => {
    const [url, init] = fetch.mock.calls[0];
    return { url, method: init.method ?? 'GET', json: init.json, user: init.expectUserId };
  };

  it('keeps the server’s order of expenses', async () => {
    fetch.mockResolvedValue({ items: [expense({ id: 'z' }), expense({ id: 'a' })] });
    expect((await getExpenses('t 1', undefined, 'u')).map((e) => e.id)).toEqual(['z', 'a']);
    expect(sent()).toMatchObject({ url: '/trips/t%201/expenses', user: 'u' });
  });

  it('reads the summary of the trip for the account given', async () => {
    fetch.mockResolvedValue(summaryOf([]));
    await getFinance('t 1', undefined, 'u');
    expect(sent()).toMatchObject({ url: '/trips/t%201/finance', method: 'GET', user: 'u' });
  });

  it('uses the writing routes with their bodies, for the account given', async () => {
    const input = {
      currency: 'EUR' as const,
      description: 'D',
      category: 'OTHER' as const,
      amountMinor: 1,
      date: '2099-01-01',
      payerParticipantId: ANA,
      splitMethod: 'EQUAL' as const,
      shares: [{ participantId: ANA }],
      notes: null,
    };
    const cases: [() => Promise<unknown>, unknown, object][] = [
      [
        () => createExpense('t', { ...input, clientKey: 'k' }, 'u'),
        expense(),
        { url: '/trips/t/expenses', method: 'POST', json: { ...input, clientKey: 'k' } },
      ],
      [
        () => updateExpense('t', 'e 1', { ...input, version: 2 }, 'u'),
        expense(),
        { url: '/trips/t/expenses/e%201', method: 'PUT', json: { ...input, version: 2 } },
      ],
      [
        () => deleteExpense('t', 'e', 'u'),
        undefined,
        { url: '/trips/t/expenses/e', method: 'DELETE' },
      ],
      [
        () => prepareParticipants('t', 'u'),
        { items: [] },
        { url: '/trips/t/finance/participants/prepare', method: 'POST' },
      ],
      [
        () =>
          changeFinanceSettings(
            't',
            { currency: 'JPY', budgetMinor: null, expected: { currency: 'EUR', budgetMinor: 5 } },
            'u',
          ),
        summaryOf([]),
        {
          url: '/trips/t/finance/settings',
          method: 'PUT',
          json: {
            currency: 'JPY',
            budgetMinor: null,
            expected: { currency: 'EUR', budgetMinor: 5 },
          },
        },
      ],
    ];
    for (const [call, answer, request] of cases) {
      fetch.mockReset();
      fetch.mockResolvedValue(answer);
      await call();
      expect(sent()).toMatchObject({ ...request, user: 'u' });
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });
});
