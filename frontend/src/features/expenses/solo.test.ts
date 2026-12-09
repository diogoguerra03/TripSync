import { isSoloTrip } from './solo';
import { ANA, BRUNO, expense, person, settlement, summaryOf } from './testFixtures';

const own = (over = {}) =>
  expense({ shares: [{ participantId: ANA, amountMinor: 9000 }], ...over });
const data = (
  expenses = [own()],
  options: Parameters<typeof summaryOf>[1] = { people: [person(ANA, 'user-1', 'Ana')] },
  settlements = options.settlements ?? [],
  settled = true,
) => ({ summary: summaryOf(expenses, options), expenses, settlements, settled });

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

describe("isSoloTrip: the figures are only the viewer's own", () => {
  it('is solo for one participant who paid for and shares everything', () => {
    expect(isSoloTrip(data())).toBe(true);
  });

  it('is solo with no expenses yet', () => {
    expect(isSoloTrip(data([]))).toBe(true);
  });

  it("is not solo with two participants, even when every share is the viewer's", () => {
    const people = [person(ANA, 'user-1', 'Ana'), person(BRUNO, 'user-2', 'Bruno')];
    expect(isSoloTrip(data([own()], { people }))).toBe(false);
  });

  it('is not solo with a former member, who still owns shares or what they paid', () => {
    const people = [
      person(ANA, 'user-1', 'Ana'),
      person(BRUNO, 'user-2', 'Bruno', { currentMember: false }),
    ];
    expect(isSoloTrip(data([own()], { people }))).toBe(false);
  });

  it('is not solo once any payment is recorded', () => {
    const payment = settlement({ fromParticipantId: ANA, toParticipantId: ANA });
    expect(
      isSoloTrip(data([own()], { people: [person(ANA, 'user-1', 'Ana')], settlements: [payment] })),
    ).toBe(false);
    // The summary says there is one even if the list was not read.
    const d = data();
    expect(isSoloTrip({ ...d, summary: { ...d.summary, settlementCount: 1 } })).toBe(false);
  });

  it('is not solo when a suggested transfer or a balance exists', () => {
    const d = data();
    expect(
      isSoloTrip({
        ...d,
        summary: {
          ...d.summary,
          suggestedTransfers: [{ fromParticipantId: ANA, toParticipantId: BRUNO, amountMinor: 1 }],
        },
      }),
    ).toBe(false);
    expect(
      isSoloTrip({ ...d, summary: { ...d.summary, me: { ...d.summary.me, balanceMinor: 5 } } }),
    ).toBe(false);
  });

  it('is not solo when an expense was paid by someone else or shared with someone else', () => {
    expect(isSoloTrip(data([own({ payerParticipantId: BRUNO })]))).toBe(false);
    expect(
      isSoloTrip(
        data([
          own({
            shares: [
              { participantId: ANA, amountMinor: 4500 },
              { participantId: BRUNO, amountMinor: 4500 },
            ],
          }),
        ]),
      ),
    ).toBe(false);
  });

  it('is not solo when the figures disagree, or are only a saved copy', () => {
    expect(isSoloTrip(data([own()], undefined, [], false))).toBe(false);
    expect(isSoloTrip(data(), true)).toBe(false);
  });

  it('is not solo for a person who is not the one participant', () => {
    const d = data();
    expect(
      isSoloTrip({ ...d, summary: { ...d.summary, me: { ...d.summary.me, userId: 'user-9' } } }),
    ).toBe(false);
  });

  it('never changes the figures it reads', () => {
    const d = data();
    const before = JSON.stringify(d);
    isSoloTrip(d);
    expect(JSON.stringify(d)).toBe(before);
  });
});
