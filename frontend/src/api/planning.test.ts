import { supabase } from '@/lib/supabase';

import { applyDayOrder, suggestDayOrder } from './dayOrder';
import { getInsights, INSIGHT_SEVERITY } from './insights';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const fetchMock = jest.fn();
const session = { access_token: 'token', user: { id: 'user-1' } };
beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session }, error: null });
});

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
const answers = (body: unknown, status = 200, headers?: Record<string, string>) =>
  fetchMock.mockImplementation(async () => json(status, body, headers));
const unreadable = { kind: 'invalid_response' };

const base = {
  date: null,
  dates: [],
  activityIds: [] as string[],
  bookingIds: [] as string[],
  details: null,
};
const one = (code: keyof typeof INSIGHT_SEVERITY, over: object = {}): Record<string, unknown> => ({
  ...base,
  code,
  severity: INSIGHT_SEVERITY[code],
  ...over,
});
/** One of each code, shaped as the server sends it. */
const all = [
  one('BUDGET_EXCEEDED', {
    details: { currency: 'EUR', budgetMinor: 100, spentMinor: 150, overByMinor: 50 },
  }),
  one('ACTIVITY_OUTSIDE_TRIP_DATES', { date: '2099-03-20', activityIds: ['a'] }),
  one('CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY', { activityIds: ['a'], bookingIds: ['b'] }),
  one('BOOKING_DATE_MISMATCH', {
    date: '2099-03-12',
    activityIds: ['a'],
    bookingIds: ['b'],
    details: { activityDate: '2099-03-12', bookingStartDate: '2099-03-13', bookingEndDate: null },
  }),
  one('OVERLAPPING_ACTIVITIES', {
    date: '2099-03-12',
    activityIds: ['a', 'c'],
    details: {
      firstEndsAt: '2099-03-12T10:00:00',
      secondStartsAt: '2099-03-12T09:30',
      overlapMinutes: 30,
    },
  }),
  one('NIGHTS_WITHOUT_ACCOMMODATION', { dates: ['2099-03-12'] }),
  one('EMPTY_DAYS', { dates: ['2099-03-14'] }),
  one('ACTIVITIES_WITHOUT_LOCATION', { date: '2099-03-12', activityIds: ['a'] }),
  one('LONG_DISTANCE_BETWEEN_ACTIVITIES', {
    date: '2099-03-12',
    activityIds: ['a', 'c'],
    details: { distanceMeters: 35000, thresholdMeters: 30000, basis: 'STRAIGHT_LINE' },
  }),
];

describe('insights', () => {
  const read = () => getInsights('t1', undefined, 'user-1');

  it('accepts all nine codes, a cut list, and an empty one', async () => {
    expect(all).toHaveLength(Object.keys(INSIGHT_SEVERITY).length);
    answers({ insights: all, total: 9, truncated: false });
    await expect(read()).resolves.toEqual({ insights: all, total: 9, truncated: false });
    answers({ insights: [all[0]], total: 250, truncated: true });
    await expect(read()).resolves.toMatchObject({ total: 250 });
    answers({ insights: [], total: 0, truncated: false });
    await expect(read()).resolves.toMatchObject({ insights: [] });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/trips\/t1\/insights$/);
  });

  it.each([
    ['an unknown code', { ...all[0], code: 'SOMETHING_ELSE' }],
    ['a code of the prototype', { ...all[0], code: 'toString' }],
    ['a severity that is not that of the code', { ...all[0], severity: 'INFO' }],
    ['a date that is not one', { ...all[1], date: 'tomorrow' }],
    ['ids that are not text', { ...all[1], activityIds: [7] }],
    ['a missing list', { ...all[1], bookingIds: undefined }],
    ['money that is not whole', { ...all[0], details: { currency: 'EUR', budgetMinor: 1.5 } }],
    ['an overlap of one activity', { ...all[4], activityIds: ['a'] }],
    [
      'a distance on another basis',
      { ...all[8], details: { ...(all[8].details as object), basis: 'ROAD' } },
    ],
    ['a mismatch without a booking', { ...all[3], bookingIds: [] }],
    ['empty days without days', { ...all[6], dates: [] }],
    ['details where there are none', { ...all[6], details: {} }],
  ])('refuses %s', async (_name, bad) => {
    answers({ insights: [bad], total: 1, truncated: false });
    await expect(read()).rejects.toMatchObject(unreadable);
  });

  it.each([
    ['no list', { total: 0, truncated: false }],
    ['a total below what is listed', { insights: [all[0]], total: 0, truncated: false }],
    ['a cut that does not add up', { insights: [all[0]], total: 1, truncated: true }],
    ['a hidden cut', { insights: [all[0]], total: 4, truncated: false }],
    ['too long a list', { insights: Array(201).fill(all[0]), total: 201, truncated: false }],
  ])('refuses an answer with %s', async (_name, body) => {
    answers(body);
    await expect(read()).rejects.toMatchObject(unreadable);
  });
});

const proposal = {
  date: '2099-03-12',
  status: 'SUGGESTED',
  reason: null,
  blockingActivityIds: [],
  anchorActivityId: null,
  method: 'EXACT',
  currentIds: ['a', 'b'],
  proposedIds: ['b', 'a'],
  currentMeters: 2000,
  proposedMeters: 1000,
  savedMeters: 1000,
  savedPercent: 50,
  distanceBasis: 'STRAIGHT_LINE',
  excluded: [],
  snapshot: [
    { activityId: 'a', version: 0 },
    { activityId: 'b', version: 3 },
  ],
};
const unchanged = { ...proposal, proposedIds: ['a', 'b'], savedMeters: 0, savedPercent: 0 };
const noImprovement = { ...unchanged, status: 'NO_IMPROVEMENT', reason: 'NO_SHORTER_ORDER' };
const notApplicable = {
  ...unchanged,
  status: 'NOT_APPLICABLE',
  reason: 'MISSING_LOCATION',
  blockingActivityIds: ['b'],
  method: null,
  currentMeters: null,
  proposedMeters: null,
  savedMeters: null,
  savedPercent: null,
};

describe('day-order suggestions', () => {
  const ask = () => suggestDayOrder('t1', { date: '2099-03-12' }, undefined, 'user-1');

  it.each([proposal, noImprovement, notApplicable])('accepts $status', async (body) => {
    answers(body);
    await expect(ask()).resolves.toEqual(body);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/trips\/t1\/day-order-suggestions$/);
    expect([init.method, JSON.parse(init.body)]).toEqual(['POST', { date: '2099-03-12' }]);
  });

  it.each([
    ['another day', { ...proposal, date: '2099-03-13' }],
    ['an unknown status', { ...proposal, status: 'MAYBE' }],
    ['a reason that is not of the status', { ...proposal, reason: 'SAVING_TOO_SMALL' }],
    ['a suggestion that changes nothing', { ...proposal, proposedIds: ['a', 'b'] }],
    ['no improvement with a new order', { ...noImprovement, proposedIds: ['b', 'a'] }],
    ['an order of other activities', { ...proposal, proposedIds: ['b', 'c'] }],
    ['an id twice', { ...proposal, proposedIds: ['b', 'b'] }],
    ['an order outside the snapshot', { ...proposal, snapshot: [proposal.snapshot[0]] }],
    ['a snapshot without versions', { ...proposal, snapshot: [{ activityId: 'a' }] }],
    ['a distance that is not walked by', { ...proposal, distanceBasis: 'WALKING' }],
    ['a saving that is missing', { ...proposal, savedMeters: null }],
    ['an impossible percentage', { ...proposal, savedPercent: 140 }],
    ['distances where none can be measured', { ...notApplicable, currentMeters: 10 }],
  ])('refuses %s', async (_name, body) => {
    answers(body);
    await expect(ask()).rejects.toMatchObject(unreadable);
  });

  it('says how long to wait when throttled, and sends nothing again', async () => {
    answers({ code: 'day_order_throttled' }, 429, { 'Retry-After': '17' });
    await expect(ask()).rejects.toMatchObject({
      status: 429,
      code: 'day_order_throttled',
      retryAfterSeconds: 17,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('day-order applications', () => {
  const input = { date: '2099-03-12', activityIds: ['b', 'a'], snapshot: proposal.snapshot };
  const apply = () => applyDayOrder('t1', input, 'user-1');

  it.each(['APPLIED', 'ALREADY_IN_PLACE'])('accepts %s and sends the input as it is', async (o) => {
    answers({ outcome: o });
    await expect(apply()).resolves.toBe(o);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/trips\/t1\/day-order-applications$/);
    expect([init.method, JSON.parse(init.body)]).toEqual(['POST', input]);
  });

  it.each([{}, { outcome: 'DONE' }, null])('refuses the answer %j', async (body) => {
    answers(body);
    await expect(apply()).rejects.toMatchObject(unreadable);
  });

  it('is not sent for another account than the one it was confirmed by', async () => {
    await expect(applyDayOrder('t1', input, 'user-2')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
