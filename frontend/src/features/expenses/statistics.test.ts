import { MAX_AMOUNT_MINOR } from './money';
import { barRatio, percentText, personalCategories, sortCategories, spenders } from './statistics';
import { ANA, BRUNO, expense, person, summaryOf } from './testFixtures';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

it('rounds a percentage without claiming equality or nothing where there is neither', () => {
  expect(percentText(55089, 75000)).toBe('73.5%');
  expect(percentText(55089, 50000)).toBe('110.2%');
  expect(percentText(100, 100)).toBe('100%');
  expect(percentText(99999, 100000)).toBe('99.9%');
  expect(percentText(100001, 100000)).toBe('100.1%');
  expect(percentText(1, MAX_AMOUNT_MINOR)).toBe('<0.1%');
  expect(percentText(0, 100)).toBe('0%');
  expect(percentText(0, 0)).toBe('0%');
  expect(barRatio(0, 0)).toBe(0);
  expect(barRatio(2, 1)).toBe(1);
});

it('sorts by amount, then in the categories’ own order, without touching the input', () => {
  const totals = [
    { category: 'OTHER', amountMinor: 5 },
    { category: 'SHOPPING', amountMinor: 9 },
    { category: 'TRANSPORT', amountMinor: 5 },
  ] as const;
  expect(sortCategories(totals).map((t) => t.category)).toEqual(['SHOPPING', 'TRANSPORT', 'OTHER']);
  expect(totals[0].category).toBe('OTHER');
});

it('adds the viewer’s shares exactly at the largest amounts', () => {
  const big = Array.from({ length: 1000 }, (_, i) =>
    expense({
      id: `e${i}`,
      amountMinor: MAX_AMOUNT_MINOR,
      shares: [{ participantId: ANA, amountMinor: MAX_AMOUNT_MINOR }],
    }),
  );
  expect(personalCategories(summaryOf(big), big)).toEqual([
    { category: 'FOOD_AND_DRINK', amountMinor: 99_999_999_999_000 },
  ]);
});

it('gives no personal figures that do not add up to the server’s share', () => {
  const list = [expense()];
  const summary = summaryOf(list);
  expect(personalCategories(summary, [])).toBeNull();
  expect(personalCategories(summary, [...list, expense({ id: 'e2' })])).toBeNull();
  expect(personalCategories({ ...summary, currency: 'USD' }, list)).toBeNull();
});

it('lists whoever has a share and the current members, largest first', () => {
  const people = [
    person(null, 'u4', 'Dora'),
    person(null, 'u5', 'Zed', { currentMember: false }),
    person(BRUNO, 'u2', 'Bruno', { currentMember: false, shareMinor: 10 }),
    person(ANA, 'u1', 'Ana', { shareMinor: 10 }),
  ];
  expect(spenders(people).map((p) => p.displayName)).toEqual(['Ana', 'Bruno', 'Dora']);
});
