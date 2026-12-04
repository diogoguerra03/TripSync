/**
 * The request of the event stream: whose token it carries, where, and what a 401 does. This is the
 * native project, so the request goes through `expo/fetch`.
 */
import { supabase } from '@/lib/supabase';

import { openTripStream } from './transport';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }));
const mockFetch = jest.fn();

const auth = supabase.auth as unknown as {
  getSession: jest.Mock;
  refreshSession: jest.Mock;
  signOut: jest.Mock;
};
const fetchMock = mockFetch;
const sessionWith = (token: string, id = 'user-a') => ({
  data: { session: { access_token: token, user: { id } } },
  error: null,
});
const answer = (status: number) => ({ status, ok: status < 300 }) as Response;
const sent = (call: number) => {
  const [url, init] = fetchMock.mock.calls[call] as [string, RequestInit];
  return { url, init, headers: new Headers(init.headers) };
};

beforeEach(() => {
  jest.resetAllMocks();
  auth.getSession.mockResolvedValue(sessionWith('secret-1'));
  auth.signOut.mockResolvedValue({ error: null });
  fetchMock.mockResolvedValue(answer(200));
});

const open = (signal = new AbortController().signal) => openTripStream('t 1/x', 'user-a', signal);

it('sends the token in the Authorization header only, with no timeout of its own', async () => {
  jest.useFakeTimers();
  const controller = new AbortController();
  await open(controller.signal);
  const { url, init, headers } = sent(0);
  expect(url).toMatch(/\/api\/v1\/trips\/t%201%2Fx\/events$/);
  expect(url).not.toContain('secret');
  expect(headers.get('Authorization')).toBe('Bearer secret-1');
  expect(headers.get('Accept')).toBe('text/event-stream');
  expect(init.method).toBe('GET');
  expect(init.credentials).toBe('omit');
  expect(init.cache).toBe('no-store');
  // The caller's own signal: nothing else can end the request.
  expect(init.signal).toBe(controller.signal);
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
});

it('sends nothing for an account that is no longer signed in', async () => {
  auth.getSession.mockResolvedValue(sessionWith('secret-2', 'user-b'));
  await expect(open()).rejects.toMatchObject({ kind: 'session_changed' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('sends nothing without a session', async () => {
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  await expect(open()).rejects.toMatchObject({ kind: 'session_expired' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('sends nothing when already aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(open(controller.signal)).rejects.toMatchObject({ kind: 'network' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('refreshes an expired token once and tries again', async () => {
  fetchMock.mockResolvedValueOnce(answer(401));
  auth.refreshSession.mockResolvedValue(sessionWith('secret-fresh'));
  await expect(open()).resolves.toMatchObject({ status: 200 });
  expect(auth.refreshSession).toHaveBeenCalledTimes(1);
  expect(sent(1).headers.get('Authorization')).toBe('Bearer secret-fresh');
});

it('ends the session when the fresh token is refused too', async () => {
  fetchMock.mockResolvedValue(answer(401));
  auth.refreshSession.mockResolvedValue(sessionWith('secret-fresh'));
  await expect(open()).rejects.toMatchObject({ kind: 'session_expired' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
});

it('never retries with the token of an account that signed in meanwhile', async () => {
  fetchMock.mockImplementation(async () => {
    auth.getSession.mockResolvedValue(sessionWith('secret-b', 'user-b'));
    auth.refreshSession.mockResolvedValue(sessionWith('secret-b', 'user-b'));
    return answer(401);
  });
  await expect(open()).rejects.toMatchObject({ kind: 'session_changed' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(auth.signOut).not.toHaveBeenCalled();
});

it.each([404, 429, 503])('returns a %i for the connection to read', async (status) => {
  fetchMock.mockResolvedValue(answer(status));
  await expect(open()).resolves.toMatchObject({ status });
});
