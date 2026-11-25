import { supabase } from '@/lib/supabase';

import {
  ApiError,
  apiFetch,
  MAX_RETRY_AFTER_SECONDS,
  parseRetryAfter,
  signOutLocal,
} from './client';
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

const sessionWith = (token: string, userId = 'user-a') => ({
  data: { session: { access_token: token, user: { id: userId } } },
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

  describe('identity binding (a request never crosses to another account)', () => {
    const tokenOf = (call: number) => authHeader(call);

    it('does not send a request made for another user than the stored session', async () => {
      await expect(apiFetch('/thing', { expectUserId: 'user-b' })).rejects.toMatchObject({
        kind: 'session_changed',
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('sends it when the stored session is the expected user', async () => {
      fetchMock.mockResolvedValue(json(200, { ok: 1 }));
      await expect(apiFetch('/thing', { expectUserId: 'user-a' })).resolves.toEqual({ ok: 1 });
    });

    it("A's 401 retry never uses B's token and does not sign B out (B already stored)", async () => {
      // A's request goes out with A's token; by the time it is rejected, B is signed in.
      auth.getSession
        .mockResolvedValueOnce(sessionWith('tok-a', 'user-a'))
        .mockResolvedValue(sessionWith('tok-b', 'user-b'));
      fetchMock.mockResolvedValue(json(401));
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(error).toMatchObject({ kind: 'session_changed' });
      expect(error.isSessionExpired).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1); // no retry at all
      expect(tokenOf(0)).toBe('Bearer tok-a');
      expect(auth.refreshSession).not.toHaveBeenCalled();
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('does not use a token that the refresh returned for another user', async () => {
      // The stored session is still A's when it is read, but B has taken over by the time the
      // refresh answers.
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue(sessionWith('tok-b', 'user-b'));
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_changed' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it("does not sign B out when A's retried request is rejected again after B signed in", async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue(sessionWith('tok-a2', 'user-a'));
      auth.getSession
        .mockResolvedValueOnce(sessionWith('tok-a', 'user-a')) // request start
        .mockResolvedValueOnce(sessionWith('tok-a', 'user-a')) // before the refresh
        .mockResolvedValue(sessionWith('tok-b', 'user-b')); // when the second 401 arrives
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_changed' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(tokenOf(1)).toBe('Bearer tok-a2');
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('signs out when the same user is rejected twice', async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue(sessionWith('tok-a2', 'user-a'));
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'session_expired' });
      expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });

    it('does not sign out when it cannot tell whose session is stored after the second 401', async () => {
      fetchMock.mockResolvedValue(json(401));
      auth.refreshSession.mockResolvedValue(sessionWith('tok-a2', 'user-a'));
      auth.getSession
        .mockResolvedValueOnce(sessionWith('tok-a', 'user-a'))
        .mockResolvedValueOnce(sessionWith('tok-a', 'user-a'))
        .mockRejectedValue(new Error('storage unavailable'));
      await expect(apiFetch('/thing')).rejects.toMatchObject({ kind: 'network' });
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('the same user still retries once with a fresh token', async () => {
      fetchMock.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(200, { ok: 2 }));
      auth.refreshSession.mockResolvedValue(sessionWith('tok-a2', 'user-a'));
      await expect(apiFetch('/thing', { expectUserId: 'user-a' })).resolves.toEqual({ ok: 2 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(tokenOf(1)).toBe('Bearer tok-a2');
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('keeps refreshes of different users apart (the shared refresh is keyed by identity)', async () => {
      const sessions = [
        sessionWith('a-1', 'user-a'), // request A starts
        sessionWith('b-1', 'user-b'), // request B starts
        sessionWith('a-1', 'user-a'), // A, before its refresh
        sessionWith('b-1', 'user-b'), // B, before its refresh
      ];
      auth.getSession.mockImplementation(async () => sessions.shift() ?? sessionWith('x'));
      const refreshed = [sessionWith('a-2', 'user-a'), sessionWith('b-2', 'user-b')];
      auth.refreshSession.mockImplementation(async () => refreshed.shift());
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
        const token = new Headers(init.headers).get('Authorization');
        return token?.endsWith('-2') ? json(200, { token }) : json(401);
      });
      const [a, b] = await Promise.all([apiFetch('/a'), apiFetch('/b')]);
      expect(a).toEqual({ token: 'Bearer a-2' });
      expect(b).toEqual({ token: 'Bearer b-2' });
      expect(auth.refreshSession).toHaveBeenCalledTimes(2);
      expect(auth.signOut).not.toHaveBeenCalled();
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

    it('keeps the problem `code` and the Retry-After seconds of a 429', async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ title: 'Too Many Requests', code: 'resend_cooldown' }), {
          status: 429,
          headers: { 'content-type': 'application/problem+json', 'retry-after': '42' },
        }),
      );
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(error).toMatchObject({ status: 429, code: 'resend_cooldown', retryAfterSeconds: 42 });
    });

    it('keeps the nextChangeAt of a username cooldown answer, only when it is text', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'username_change_cooldown',
            nextChangeAt: '2026-12-24T12:00:00Z',
          }),
          { status: 409, headers: { 'content-type': 'application/problem+json' } },
        ),
      );
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(error).toMatchObject({
        code: 'username_change_cooldown',
        nextChangeAt: '2026-12-24T12:00:00Z',
      });

      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ nextChangeAt: 5 }), {
          status: 409,
          headers: { 'content-type': 'application/problem+json' },
        }),
      );
      const other = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(other.nextChangeAt).toBeUndefined();
    });

    it('has no code or Retry-After when the server sent none (or a code that is not text)', async () => {
      fetchMock.mockResolvedValue(
        json(409, { title: 'Conflict', code: 7 }, 'application/problem+json'),
      );
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect(error.code).toBeUndefined();
      expect(error.retryAfterSeconds).toBeUndefined();
    });

    it('reads Retry-After even when the body is not JSON', async () => {
      fetchMock.mockResolvedValue(
        new Response('slow down', { status: 429, headers: { 'retry-after': '7' } }),
      );
      await expect(apiFetch('/thing')).rejects.toMatchObject({ retryAfterSeconds: 7 });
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

    it('keeps the title and detail of a 502/503 problem body, and none from a gateway page', async () => {
      fetchMock.mockResolvedValueOnce(
        json(
          503,
          {
            title: 'Service Unavailable',
            detail: 'Email verification is temporarily unavailable.',
          },
          'application/problem+json',
        ),
      );
      await expect(apiFetch('/thing')).rejects.toMatchObject({
        status: 503,
        title: 'Service Unavailable',
        detail: 'Email verification is temporarily unavailable.',
      });
      fetchMock.mockResolvedValueOnce(
        new Response('<html>Bad gateway</html>', {
          status: 502,
          headers: { 'content-type': 'text/html' },
        }),
      );
      const error = (await apiFetch('/thing').catch((e) => e)) as ApiError;
      expect([error.title, error.detail]).toEqual([undefined, undefined]);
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

    it('rejects with an invalid_response ApiError (real status kept) when a 2xx body is not JSON', async () => {
      fetchMock.mockResolvedValue(new Response('nope', { status: 201 }));
      await expect(apiFetch('/thing')).rejects.toMatchObject({
        kind: 'invalid_response',
        status: 201,
      });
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
    const me = {
      id: '1',
      email: 'a@b.co',
      displayName: 'Ana',
      createdAt: '2026-01-01T00:00:00Z',
      username: 'ana.s',
      usernameRequired: false,
      usernameChangeableAt: '2026-02-01T00:00:00Z',
    };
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

describe('parseRetryAfter', () => {
  it.each([
    ['1', 1],
    ['60', 60],
    [' 90 ', 90],
    ['3600', 3600],
  ])('reads %p as %p seconds', (value, seconds) => {
    expect(parseRetryAfter(value)).toBe(seconds);
  });

  it.each([
    null,
    undefined,
    '',
    '   ',
    'abc',
    '-5',
    '0',
    '1.5',
    '1e3',
    'Wed, 21 Oct 2026 07:28:00 GMT',
  ])('ignores %p', (value) => {
    expect(parseRetryAfter(value)).toBeUndefined();
  });

  it('caps a huge value', () => {
    expect(parseRetryAfter('99999999999')).toBe(MAX_RETRY_AFTER_SECONDS);
    expect(parseRetryAfter('1'.repeat(400))).toBe(MAX_RETRY_AFTER_SECONDS);
  });
});
