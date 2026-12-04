import { supabase } from '@/lib/supabase';

import { calculateRoutes, ROUTE_TIMEOUT_MS, type RouteRequest } from './routes';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const fetchMock = jest.fn();
const session = { access_token: 'token', user: { id: 'user-1' } };
beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session }, error: null });
  (supabase.auth.refreshSession as jest.Mock).mockResolvedValue({
    data: { session: { ...session, access_token: 'fresh' } },
    error: null,
  });
});
afterEach(() => jest.useRealTimers());

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const leg = {
  fromActivityId: 'a',
  toActivityId: 'b',
  fromVersion: 0,
  toVersion: 2,
  mode: 'WALK',
  status: 'OK',
  distanceMeters: 1200,
  durationSeconds: 900,
  geometry: {
    type: 'LineString',
    coordinates: [
      [-9.2, 38.6],
      [-9.1, 38.7],
    ],
  },
  warning: null,
  retryAfterSeconds: null,
};
const none = {
  ...leg,
  status: 'DAILY_LIMIT',
  distanceMeters: null,
  durationSeconds: null,
  geometry: null,
  retryAfterSeconds: 60,
  warning: { type: 'OVERLAP', availableSeconds: -600, requiredSeconds: null },
};
const credits = [{ text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' }];
const answer = { date: '2099-03-12', legs: [leg, none], attribution: credits };

const request: RouteRequest = { date: '2099-03-12', mode: 'WALK', overrides: [] };
const calculate = (signal?: AbortSignal, user = 'user-1') =>
  calculateRoutes('t/1', request, signal, user);

it('posts the day, mode and overrides, and nothing else', async () => {
  fetchMock.mockResolvedValue(json(200, answer));

  await expect(calculate()).resolves.toStrictEqual(answer);

  const [url, init] = fetchMock.mock.calls[0];
  expect(String(url)).toMatch(/\/api\/v1\/trips\/t%2F1\/routes$/);
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body)).toStrictEqual(request);
  expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token');
});

it('waits longer than the server can take, and does not ask again after giving up', async () => {
  expect(ROUTE_TIMEOUT_MS).toBeGreaterThanOrEqual(25_000);
  jest.useFakeTimers();
  fetchMock.mockImplementation(
    (_url, init) =>
      new Promise((_ok, no) =>
        init.signal.addEventListener('abort', () => no(new Error('aborted'))),
      ),
  );
  const outcome = calculate().catch((error: unknown) => error);

  await jest.advanceTimersByTimeAsync(ROUTE_TIMEOUT_MS - 1);
  expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(1);

  await expect(outcome).resolves.toMatchObject({ kind: 'timeout' });
  await jest.advanceTimersByTimeAsync(ROUTE_TIMEOUT_MS);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([429, 503, 500, 409])('sends a request answered %i only once', async (status) => {
  fetchMock.mockResolvedValue(json(status, { code: 'routing_busy' }, { 'Retry-After': '7' }));

  await expect(calculate()).rejects.toMatchObject({ status, retryAfterSeconds: 7 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('sends a request that got no answer only once', async () => {
  fetchMock.mockRejectedValue(new TypeError('offline'));

  await expect(calculate()).rejects.toMatchObject({ kind: 'network' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('refreshes the session on a 401, as every request does', async () => {
  fetchMock.mockResolvedValueOnce(json(401, {})).mockResolvedValueOnce(json(200, answer));

  await expect(calculate()).resolves.toStrictEqual(answer);
  expect(new Headers(fetchMock.mock.calls[1][1].headers).get('Authorization')).toBe('Bearer fresh');
});

it('sends nothing for another account, or once abandoned', async () => {
  await expect(calculate(undefined, 'user-2')).rejects.toMatchObject({ kind: 'session_changed' });
  const gone = new AbortController();
  gone.abort();
  await expect(calculate(gone.signal)).rejects.toBeDefined();
  expect(fetchMock).not.toHaveBeenCalled();
});

const legs = (change: object) => ({ ...answer, legs: [{ ...leg, ...change }] });

it.each([
  ['another day', { ...answer, date: '2099-03-13' }],
  ['no legs', { ...answer, legs: undefined }],
  ['too many legs', { ...answer, legs: Array(31).fill(leg) }],
  ['no credits', { ...answer, attribution: [] }],
  ['a credit that is not https', { ...answer, attribution: [{ text: 'x', url: 'javascript:0' }] }],
  ['an unknown mode', legs({ mode: 'TRANSIT' })],
  ['an unknown status', legs({ status: 'MAYBE' })],
  ['an OK leg without a distance', legs({ distanceMeters: null })],
  ['a negative duration', legs({ durationSeconds: -1 })],
  ['figures on a failed leg', legs({ status: 'NO_ROUTE' })],
  ['geometry on a failed leg', { ...answer, legs: [{ ...none, geometry: leg.geometry }] }],
  ['a line of one point', legs({ geometry: { type: 'LineString', coordinates: [[0, 0]] } })],
  [
    'a point off the earth',
    legs({
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [0, 91],
        ],
      },
    }),
  ],
  ['another geometry', legs({ geometry: { type: 'Point', coordinates: [0, 0] } })],
  [
    'a time warning without a need',
    legs({ warning: { type: 'INSUFFICIENT_TIME', availableSeconds: 5, requiredSeconds: null } }),
  ],
  ['a negative wait', legs({ retryAfterSeconds: -5 })],
])('refuses an answer with %s', async (_, body) => {
  fetchMock.mockResolvedValue(json(200, body));

  await expect(calculate()).rejects.toMatchObject({ kind: 'invalid_response' });
});

it('accepts a leg between identical places, and a day without legs', async () => {
  const same = legs({ distanceMeters: 0, durationSeconds: 0, geometry: null });
  fetchMock.mockResolvedValueOnce(json(200, same));
  fetchMock.mockResolvedValueOnce(json(200, { ...answer, legs: [] }));

  await expect(calculate()).resolves.toStrictEqual(same);
  expect((await calculate()).legs).toEqual([]);
});
