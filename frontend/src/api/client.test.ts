import { supabase } from '@/lib/supabase';

import { ApiError, apiFetch, signOutLocal } from './client';
import { getMe, updateMe } from './me';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(),
      refreshSession: jest.fn(),
      signOut: jest.fn(),
    },
  },
}));

const auth = supabase.auth as unknown as {
  getSession: jest.Mock;
  refreshSession: jest.Mock;
  signOut: jest.Mock;
};
const fetchMock = jest.fn();

/** Shapes of the errors supabase-js returns from auth calls (it does not return plain Errors). */
const offlineError = { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' };
const rejectedError = {
  name: 'AuthApiError',
  status: 400,
  code: 'refresh_token_not_found',
  message: 'Invalid Refresh Token',
};

const sessionWith = (token: string) => ({
  data: { session: { access_token: token } },
  error: null,
});

function json(status: number, body?: unknown, type = 'application/json') {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'content-type': type },
  });
}

function authHeader(call: number): string | null {
  const init = fetchMock.mock.calls[call][1] as RequestInit;
  return new Headers(init.headers).get('Authorization');
}

beforeEach(() => {
  jest.resetAllMocks();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  auth.getSession.mockResolvedValue(sessionWith('tok-1'));
  auth.signOut.mockResolvedValue({ error: null });
});

describe('apiFetch', () => {
  it('attaches the bearer token and returns parsed JSON', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: 1 }));
    await expect(apiFetch('/thing')).resolves.toEqual({ ok: 1 });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/thing$/);
    expect(authHeader(0)).toBe('Bearer tok-1');
  });

  it('sends JSON bodies with a content type', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await apiFetch('/thing', { method: 'PATCH', json: { a: 1 } });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(init.body).toBe('{"a":1}');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('returns undefined for 204', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(apiFetch('/thing')).resolves.toBeUndefined();
  });

  it('without a session it does not call the API and signs out locally', async () => {
    auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_expired' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  describe('reading the session', () => {
    it('offline start with an expired access token: network error, session kept, no request', async () => {
      // getSession() tries to refresh the expired token and fails without a connection.
      auth.getSession.mockResolvedValue({ data: { session: null }, error: offlineError });
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(error).toMatchObject({ kind: 'network', status: 0 });
      expect(error.isSessionExpired).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('keeps the session when getSession throws', async () => {
      auth.getSession.mockRejectedValue(new Error('storage unavailable'));
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'network' });
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('ends the session when the stored refresh token is rejected', async () => {
      auth.getSession.mockResolvedValue({ data: { session: null }, error: rejectedError });
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_expired' });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });
  });

  describe('401 handling', () => {
    it('refreshes once and retries with the new token', async () => {
      fetchMock.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(200, { ok: 2 }));
      auth.refreshSession.mockResolvedValue(sessionWith('tok-2'));
      await expect(apiFetch('/thing')).resolves.toEqual({ ok: 2 });
      expect(auth.refreshSession).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(authHeader(0)).toBe('Bearer tok-1');
      expect(authHeader(1)).toBe('Bearer tok-2');
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('signs out and throws session_expired if the retry is still 401 (no loop)', async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue(sessionWith('tok-2'));
      const error = await apiFetch('/thing').catch((e) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ kind: 'session_expired', status: 401 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(auth.refreshSession).toHaveBeenCalledTimes(1);
      expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });

    it('signs out when the server definitively rejects the refresh, without retrying', async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue({ data: { session: null }, error: rejectedError });
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_expired' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });

    it.each([400, 401, 403])(
      'treats an auth API error %i as a rejected session',
      async (status) => {
        fetchMock.mockResolvedValue(json(401));
        auth.refreshSession.mockResolvedValue({
          data: { session: null },
          error: { name: 'AuthApiError', status, code: 'session_not_found', message: 'x' },
        });
        await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_expired' });
        expect(auth.signOut).toHaveBeenCalledTimes(1);
      },
    );

    it('treats a missing session during the refresh as signed out', async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue({
        data: { session: null },
        error: { name: 'AuthSessionMissingError', status: 400, message: 'x' },
      });
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_expired' });
    });

    it('keeps the session and reports a network error when the refresh cannot reach the server', async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue({ data: { session: null }, error: offlineError });
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(error).toMatchObject({ kind: 'network', status: 0 });
      expect(error.isSessionExpired).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it.each([
      ['a server error', { name: 'AuthRetryableFetchError', status: 503, message: 'x' }],
      ['rate limiting', { name: 'AuthApiError', status: 429, message: 'x' }],
      ['an unexpected error', new Error('x')],
    ])('keeps the session when the refresh fails with %s', async (_label, error) => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue({ data: { session: null }, error });
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'network' });
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('keeps the session when refreshing throws (offline)', async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockRejectedValue(new Error('offline'));
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'network' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('after a transient refresh failure a later request can still refresh and succeed', async () => {
      fetchMock.mockResolvedValueOnce(json(401));
      auth.refreshSession.mockResolvedValueOnce({ data: { session: null }, error: offlineError });
      await expect(apiFetch('/a')).rejects.toMatchObject({ kind: 'network' });

      fetchMock.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(200, { ok: 3 }));
      auth.refreshSession.mockResolvedValueOnce(sessionWith('tok-2'));
      await expect(apiFetch('/b')).resolves.toEqual({ ok: 3 });
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('shares one refresh between concurrent 401s', async () => {
      let release!: (v: unknown) => void;
      auth.refreshSession.mockReturnValue(
        new Promise((r) => {
          release = r;
        }),
      );
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
        new Headers(init.headers).get('Authorization') === 'Bearer tok-2'
          ? json(200, { ok: true })
          : json(401),
      );
      const both = Promise.all([apiFetch('/a'), apiFetch('/b')]);
      await new Promise((r) => setTimeout(r, 0));
      release(sessionWith('tok-2'));
      await expect(both).resolves.toEqual([{ ok: true }, { ok: true }]);
      expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    });

    it('uses the token another request already refreshed instead of rotating again', async () => {
      // A and B both go out with tok-1. A's 401 arrives first and refreshes; B's 401 arrives after
      // that refresh has completed, so there is no in-flight refresh left to share.
      let answerB!: (r: Response) => void;
      fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
        const token = new Headers(init.headers).get('Authorization');
        const from = url.endsWith('/b') ? 'b' : 'a';
        if (token === 'Bearer tok-2') return json(200, { from });
        if (from === 'b') return new Promise<Response>((r) => (answerB = r));
        return json(401);
      });
      auth.refreshSession.mockResolvedValue(sessionWith('tok-2'));

      const a = apiFetch('/a');
      const b = apiFetch('/b');
      await expect(a).resolves.toEqual({ from: 'a' });
      expect(auth.refreshSession).toHaveBeenCalledTimes(1);

      // The stored session now holds the rotated token.
      auth.getSession.mockResolvedValue(sessionWith('tok-2'));
      answerB(json(401));
      await expect(b).resolves.toEqual({ from: 'b' });

      expect(auth.refreshSession).toHaveBeenCalledTimes(1);
      const bCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/b'));
      expect(bCalls).toHaveLength(2); // one retry at most
      expect(new Headers((bCalls[1][1] as RequestInit).headers).get('Authorization')).toBe(
        'Bearer tok-2',
      );
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('does not retry more than once even when a newer token exists', async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.getSession
        .mockResolvedValueOnce(sessionWith('tok-1'))
        .mockResolvedValueOnce(sessionWith('tok-2'));
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_expired' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(auth.refreshSession).not.toHaveBeenCalled();
    });
  });

  describe('errors', () => {
    it('parses problem+json including field errors', async () => {
      fetchMock.mockResolvedValue(
        json(
          400,
          {
            title: 'Bad Request',
            detail: 'Validation failed.',
            errors: [{ field: 'displayName', message: 'must not be blank' }, { nope: 1 }],
          },
          'application/problem+json',
        ),
      );
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(error).toMatchObject({
        kind: 'http',
        status: 400,
        title: 'Bad Request',
        detail: 'Validation failed.',
        fieldErrors: [{ field: 'displayName', message: 'must not be blank' }],
      });
    });

    it('does not fail on a non-JSON error body', async () => {
      fetchMock.mockResolvedValue(
        new Response('<html>boom</html>', {
          status: 502,
          headers: { 'content-type': 'text/html' },
        }),
      );
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'http', status: 502 });
    });

    it('maps fetch failures to a network error that holds no token', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(error).toMatchObject({ kind: 'network', status: 0 });
      expect(JSON.stringify(error)).not.toContain('tok-1');
      expect(error.message).not.toContain('tok-1');
    });

    it('times out', async () => {
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      await expect(apiFetch('/thing', { timeoutMs: 10 })).rejects.toMatchObject({
        kind: 'timeout',
      });
    });

    it('rejects with an ApiError when a 2xx body is not JSON', async () => {
      fetchMock.mockResolvedValue(new Response('nope', { status: 200 }));
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'http', status: 200 });
    });
  });
});

describe('signOutLocal', () => {
  afterEach(() => jest.useRealTimers());

  it('signs out this device only', async () => {
    await signOutLocal();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('stops waiting for an unreachable server and never rejects', async () => {
    jest.useFakeTimers();
    auth.signOut.mockReturnValue(new Promise(() => {}));
    const done = jest.fn();
    void signOutLocal().then(done);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(done).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1_500);
    expect(done).toHaveBeenCalled();
  });

  it('swallows a failing sign-out call', async () => {
    auth.signOut.mockRejectedValue(new Error('offline'));
    await expect(signOutLocal()).resolves.toBeUndefined();
  });
});

describe('me api', () => {
  it('getMe calls GET /me', async () => {
    const me = { id: '1', email: 'a@b.co', displayName: 'Ana', createdAt: '2026-01-01T00:00:00Z' };
    fetchMock.mockResolvedValue(json(200, me));
    await expect(getMe()).resolves.toEqual(me);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/me$/);
  });

  it('updateMe sends PATCH /me with only displayName', async () => {
    fetchMock.mockResolvedValue(json(200, { displayName: 'Bea' }));
    await updateMe('Bea');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(init.body).toBe('{"displayName":"Bea"}');
  });
});
