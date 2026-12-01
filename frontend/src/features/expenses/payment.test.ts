import { createSettlement, deleteSettlement, getSettlements, isSettlement } from '@/api/finance';
import { apiFetch } from '@/api/client';

import {
  buildPayment,
  mayRecord,
  overpayment,
  paymentPeople,
  previewOf,
  similarRecorded,
  type PaymentDraft,
} from './payment';
import { ANA, BRUNO, CARLA, expense, person, settlement, summaryOf } from './testFixtures';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/client', () => ({
  ...jest.requireActual('@/api/client'),
  apiFetch: jest.fn(),
}));

const fetch = apiFetch as jest.Mock;
beforeEach(() => fetch.mockReset());

const draft = (over: Partial<PaymentDraft> = {}): PaymentDraft => ({
  from: BRUNO,
  to: ANA,
  amount: '10',
  date: '2099-03-13',
  note: '',
  ...over,
});
const everyone = new Set([ANA, BRUNO, CARLA]);
const build = (over: Partial<PaymentDraft> = {}, isOwner = true, me: string | null = ANA) =>
  buildPayment(draft(over), 'EUR', 2, everyone, isOwner, me);

describe('what is sent', () => {
  it('is the payment in minor units, with a tidied date and note', () => {
    expect(build({ amount: '224,58', date: '2099-3-5', note: '  cash ' })).toEqual({
      ok: true,
      input: {
        currency: 'EUR',
        fromParticipantId: BRUNO,
        toParticipantId: ANA,
        amountMinor: 22458,
        date: '2099-03-05',
        note: 'cash',
      },
    });
    expect(build({ note: '   ' })).toMatchObject({ input: { note: null } });
  });

  it.each<[Partial<PaymentDraft>, string]>([
    [{ amount: '' }, 'amount'],
    [{ amount: '0' }, 'amount'],
    [{ amount: '-5' }, 'amount'],
    [{ amount: '1.005' }, 'amount'],
    [{ amount: '1000000000' }, 'amount'],
    [{ from: '' }, 'from'],
    [{ to: '' }, 'to'],
    [{ to: BRUNO }, 'to'],
    [{ from: 'someone-else' }, 'from'],
    [{ date: '2099-02-30' }, 'date'],
    [{ note: 'x'.repeat(201) }, 'note'],
  ])('is nothing for %j', (over, field) => {
    const built = build(over);
    expect(built.ok).toBe(false);
    expect(built.ok ? {} : built.errors).toHaveProperty(field);
  });

  it('lets the owner name any two and anybody else only themselves among them', () => {
    expect(build({ from: BRUNO, to: CARLA }, true, ANA).ok).toBe(true);
    expect(build({ from: BRUNO, to: CARLA }, false, BRUNO).ok).toBe(true);
    expect(build({ from: BRUNO, to: CARLA }, false, CARLA).ok).toBe(true);
    expect(build({ from: BRUNO, to: CARLA }, false, ANA).ok).toBe(false);
    expect(mayRecord(false, null, BRUNO, CARLA)).toBe(false);
    expect(mayRecord(true, null, BRUNO, CARLA)).toBe(true);
  });
});

describe('who may be named', () => {
  it('is current members, and former ones only while something is open', () => {
    const summary = summaryOf([expense()], {
      people: [
        person(ANA, 'user-1', 'Ana'),
        person(BRUNO, 'user-2', 'Bruno', { currentMember: false }),
        person(CARLA, 'user-3', 'Carla'),
        person('d', 'user-4', 'Dora', { currentMember: false }),
        person(null, 'user-5', 'Eve'),
      ],
    });
    // Prepared before they left, and the preparation is older than the summary.
    const prepared = [
      { participantId: BRUNO, userId: 'user-2', displayName: 'Bruno', role: 'MEMBER' as const },
      { participantId: 'e', userId: 'user-5', displayName: 'Eve', role: 'MEMBER' as const },
    ];
    expect(paymentPeople(summary, prepared)).toEqual([
      { id: 'e', name: 'Eve', former: false },
      { id: ANA, name: 'Ana (you)', former: false },
      { id: CARLA, name: 'Carla', former: false },
      { id: BRUNO, name: 'Bruno', former: true },
    ]);
  });
});

describe('what the form says about the figures', () => {
  // Ana paid 90 for three: Ana +60, Bruno -30, Carla -30; Bruno is suggested to pay Ana 30.
  const summary = summaryOf([expense()]);

  it('previews both balances, reversing when the payment is larger', () => {
    expect(previewOf(summary, BRUNO, ANA, 1000)).toEqual({ from: -2000, to: 5000 });
    expect(previewOf(summary, BRUNO, ANA, 7000)).toEqual({ from: 4000, to: -1000 });
  });

  it('calls more than the suggestion an overpayment, and nothing up to it', () => {
    expect(overpayment(summary, BRUNO, ANA, 3000)).toBeNull();
    expect(overpayment(summary, BRUNO, ANA, 3001)).toEqual({ suggested: 3000 });
  });

  it('without a suggestion, compares with what is open on both sides', () => {
    // As if Carla -> Ana were not the way suggested: Carla owes 30 and Ana is owed 60.
    const open = { ...summary, suggestedTransfers: [] };
    expect(overpayment(open, CARLA, ANA, 3000)).toBeNull();
    expect(overpayment(open, CARLA, ANA, 3001)).toEqual({ suggested: null });
    expect(overpayment(summary, ANA, BRUNO, 1)).toEqual({ suggested: null });
  });

  it('notices the same pair and amount recorded within a day, as the server does', () => {
    const history = [settlement()];
    const found = (from: string, to: string, amount: number, date: string) =>
      similarRecorded(history, from, to, amount, date).length;
    for (const date of ['2099-03-12', '2099-03-13', '2099-03-14']) {
      expect(found(BRUNO, ANA, 1000, date)).toBe(1);
    }
    expect(found(ANA, BRUNO, 1000, '2099-03-13')).toBe(0);
    expect(found(BRUNO, ANA, 1001, '2099-03-13')).toBe(0);
    expect(found(BRUNO, ANA, 1000, '2099-03-15')).toBe(0);
    expect(found(BRUNO, ANA, 1000, '2099-03-11')).toBe(0);
    expect(found(BRUNO, ANA, 1000, 'tomorrow')).toBe(0);
    // Across a month and a year.
    expect(
      similarRecorded([settlement({ date: '2098-12-31' })], BRUNO, ANA, 1000, '2099-01-01'),
    ).toHaveLength(1);
  });
});

describe('the settlement routes', () => {
  const body = {
    clientKey: 'k',
    currency: 'EUR' as const,
    fromParticipantId: BRUNO,
    toParticipantId: ANA,
    amountMinor: 5,
    date: '2099-03-13',
    note: null,
  };

  it('reads, records and deletes for the account given', async () => {
    fetch.mockResolvedValueOnce({ items: [settlement({ id: 'z' }), settlement({ id: 'a' })] });
    expect((await getSettlements('t 1', undefined, 'u')).map((s) => s.id)).toEqual(['z', 'a']);
    fetch.mockResolvedValueOnce(settlement());
    await createSettlement('t', body, 'u');
    fetch.mockResolvedValueOnce(undefined);
    await deleteSettlement('t', 's 1', 'u');
    expect(fetch.mock.calls.map(([url, init]) => [init.method ?? 'GET', url, init.json])).toEqual([
      ['GET', '/trips/t%201/settlements', undefined],
      ['POST', '/trips/t/settlements', body],
      ['DELETE', '/trips/t/settlements/s%201', undefined],
    ]);
    expect(fetch.mock.calls.every(([, init]) => init.expectUserId === 'u')).toBe(true);
  });

  it.each<[string, object]>([
    ['a fractional amount', { amountMinor: 1.5 }],
    ['no amount', { amountMinor: undefined }],
    ['zero', { amountMinor: 0 }],
    ['somebody paying themselves', { toParticipantId: BRUNO }],
    ['an unknown currency', { currency: 'HUF' }],
    ['a loose date', { date: '2099-3-1' }],
    ['no permission flag', { canDelete: undefined }],
    ['no note field', { note: undefined }],
  ])('refuses a record with %s, and the whole answer with it', async (_name, over) => {
    const wrong = { ...settlement(), ...over };
    expect(isSettlement(wrong)).toBe(false);
    fetch.mockResolvedValue({ items: [settlement(), wrong] });
    await expect(getSettlements('t', undefined, 'u')).rejects.toMatchObject({
      kind: 'invalid_response',
    });
  });
});
