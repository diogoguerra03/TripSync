import { searchPlaces } from './places';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({
    data: { session: { access_token: 'token', user: { id: 'user-1' } } },
    error: null,
  });
});

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const place = {
  latitude: 38.691586,
  longitude: -9.215929,
  source: 'GEOAPIFY',
  placeId: 'p1',
  attribution: '© OpenStreetMap contributors (Open Database License)',
};
const item = {
  name: 'Tower',
  address: null,
  category: null,
  resultType: null,
  city: null,
  country: null,
  place,
};
const credit = { text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' };
const answer = { items: [item], attribution: [credit] };
const search = (signal?: AbortSignal) =>
  searchPlaces('t/1', { query: 'Tower', language: 'en' }, signal, 'user-1');

it('posts the query and language in the body, never in the address', async () => {
  fetchMock.mockResolvedValue(json(200, answer));

  await expect(search()).resolves.toStrictEqual(answer);

  const [url, init] = fetchMock.mock.calls[0];
  expect(String(url)).toMatch(/\/api\/v1\/trips\/t%2F1\/places\/search$/);
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body)).toStrictEqual({ query: 'Tower', language: 'en' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('sends nothing when another account is signed in', async () => {
  await expect(
    searchPlaces('t1', { query: 'Tower', language: 'en' }, undefined, 'user-2'),
  ).rejects.toMatchObject({ kind: 'session_changed' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('keeps at most five suggestions and accepts none', async () => {
  fetchMock.mockResolvedValueOnce(json(200, { ...answer, items: Array(7).fill(item) }));
  fetchMock.mockResolvedValueOnce(json(200, { ...answer, items: [] }));

  expect((await search()).items).toHaveLength(5);
  expect((await search()).items).toEqual([]);
});

it.each([
  ['no items', { attribution: [credit] }],
  ['no attribution', { items: [item] }],
  ['an item without a name', { ...answer, items: [{ ...item, name: '' }] }],
  ['an item without a place', { ...answer, items: [{ ...item, place: null }] }],
  ['a missing optional key', { ...answer, items: [{ ...item, city: undefined }] }],
  [
    'coordinates out of range',
    { ...answer, items: [{ ...item, place: { ...place, latitude: 91 } }] },
  ],
  ['a script link', { ...answer, attribution: [{ text: 'x', url: 'javascript:alert(1)' }] }],
  ['a plain http link', { ...answer, attribution: [{ text: 'x', url: 'http://example.com' }] }],
])('rejects an answer with %s as unreadable', async (_name, body) => {
  fetchMock.mockResolvedValue(json(200, body));
  await expect(search()).rejects.toMatchObject({ kind: 'invalid_response' });
});

it.each([
  [429, 'place_search_throttled', '42', 42],
  [503, 'place_search_busy', '1', 1],
  [503, 'place_search_quota_exhausted', '3600', 3600],
  [503, 'place_search_unavailable', null, undefined],
])('keeps the code and Retry-After of a %s %s', async (status, code, header, seconds) => {
  fetchMock.mockResolvedValue(
    json(status, { code }, header === null ? {} : { 'Retry-After': header }),
  );
  await expect(search()).rejects.toMatchObject({ status, code, retryAfterSeconds: seconds });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('stops the request when the caller gives up', async () => {
  const controller = new AbortController();
  fetchMock.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      }),
  );
  const pending = search(controller.signal);
  await new Promise<void>((resolve) => setImmediate(() => resolve()));
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});
