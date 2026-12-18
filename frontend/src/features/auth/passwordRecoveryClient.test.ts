/**
 * Password recovery against the REAL recovery client, the REAL app client and the real supabase-js,
 * with only the network faked. No request leaves the machine and no email is sent.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import type * as Recovery from './passwordRecovery';

const { webcrypto } = jest.requireActual<{ webcrypto: unknown }>('node:crypto');

jest.mock('@/lib/supabase/oauthSupport', () => ({ canUseOAuthRedirect: () => true }));
// An in-memory stand-in for localStorage that outlives a new page load (`jest.resetModules`).
const mockDisk = new Map<string, string>();
jest.mock('@/lib/supabase/authStorage', () => ({
  authStorage: {
    getItem: async (key: string) => mockDisk.get(key) ?? null,
    setItem: async (key: string, value: string) => void mockDisk.set(key, value),
    removeItem: async (key: string) => void mockDisk.delete(key),
  },
}));

const fetchMock = jest.fn();
const MAIN_KEY = 'sb-abc-auth-token';
const VERIFIER = 'tripsync-recovery-code-verifier';
const originalFetch = globalThis.fetch;
const originalLocation = window.location;
const originalCrypto = globalThis.crypto;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** The shape Supabase Auth answers errors with. */
const refusal = (status: number, code: string) => () =>
  Promise.resolve(json({ code: status, error_code: code, msg: 'server text' }, status));

const userOf = (id: string) => ({ id, aud: 'authenticated', email: `${id}@example.com` });
const sessionOf = (id: string) => ({
  access_token: `access-${id}`,
  refresh_token: `refresh-${id}`,
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: userOf(id),
});

let main: SupabaseClient;
let api: typeof Recovery;
const written = mockDisk;

beforeAll(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_test';
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { origin: 'http://localhost:8081', href: 'http://localhost:8081/' },
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

/** A new page load: fresh modules, the same browser storage. */
async function load() {
  jest.resetModules();
  api = jest.requireActual<typeof Recovery>('./passwordRecovery');
}

beforeEach(async () => {
  fetchMock.mockReset();
  jest.resetModules();
  main = jest.requireActual<typeof import('@/lib/supabase')>('@/lib/supabase').supabase;
  api = jest.requireActual<typeof Recovery>('./passwordRecovery');
  written.clear();
  await main.auth.stopAutoRefresh();
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: originalCrypto });
});

const verifier = () => written.get(VERIFIER);
const calls = () =>
  fetchMock.mock.calls.map(([url, init]) => `${init.method} ${new URL(String(url)).pathname}`);
/** The scopes of the sign-out requests, in order. */
const scopes = () =>
  fetchMock.mock.calls
    .map(([url]) => new URL(String(url)))
    .filter((url) => url.pathname === '/auth/v1/logout')
    .map((url) => url.searchParams.get('scope'));
const noContent = () => new Response(null, { status: 204 });
/** The update succeeds; sign-outs answer what `logout` says. */
const updating = (logout: (scope: string | null) => Promise<Response> | Response) =>
  fetchMock.mockReset().mockImplementation(async (url) => {
    const target = new URL(String(url));
    return target.pathname === '/auth/v1/logout'
      ? logout(target.searchParams.get('scope'))
      : json(userOf('ana'));
  });
/**
 * Resolves once `fetch` has been called more often than `before`. Supabase prepares a request with real asynchronous work
 * first (the PKCE challenge is hashed by Node's crypto on its thread pool), and the request deadline (`withDeadline`) starts
 * only when `fetch` is reached. Fake time must not move before that, or on a slow machine the deadline is created after the
 * clock was advanced and never fires. This waits for the event itself: no sleep, no polling.
 */
function untilFetched(before: number) {
  return new Promise<void>((resolve) => {
    if (fetchMock.mock.calls.length > before) return resolve();
    const implementation = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((...args: unknown[]) => {
      fetchMock.mockImplementation(implementation);
      resolve();
      return implementation?.(...args);
    });
  });
}

/** Headers arrive, the body never does: only the request's own abort ends it, as in a browser. */
const stalledBody = (_url: unknown, init: { signal: AbortSignal }) =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: new Headers(),
    json: () =>
      new Promise((_resolve, reject) =>
        init.signal.addEventListener('abort', () => reject(new TypeError('aborted'))),
      ),
  });

/** Asks for the email as the user would. */
async function ask(email = ' ana@example.com ') {
  fetchMock.mockImplementationOnce(async () => json({}));
  expect(await api.requestPasswordReset(email)).toEqual({ ok: true });
}

describe('asking for the email', () => {
  it('uses PKCE, the reset address and a verifier of its own', async () => {
    // A Google or sign-up attempt under way keeps its own verifier.
    written.set(`${MAIN_KEY}-code-verifier`, '"oauth-verifier"');
    await ask();
    const [target, init] = fetchMock.mock.calls[0];
    const url = new URL(String(target));
    expect(url.pathname).toBe('/auth/v1/recover');
    expect(url.searchParams.get('redirect_to')).toBe('http://localhost:8081/reset-password');
    const body = JSON.parse(init.body);
    expect(body.email).toBe('ana@example.com');
    expect(body.code_challenge_method).toBe('s256');
    expect(JSON.parse(verifier()!)).toMatch(/\/recovery$/);
    expect(written.get(`${MAIN_KEY}-code-verifier`)).toBe('"oauth-verifier"');
    // Nothing but verifiers reaches the disk.
    expect([...written.keys()].every((key) => key.endsWith('-code-verifier'))).toBe(true);
  });

  it('sends the security-check token the way Supabase reads it, and nothing when there is none', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({}, 200)));
    await api.requestPasswordReset('ana@example.com', 'tok-1');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).gotrue_meta_security).toEqual({
      captcha_token: 'tok-1',
    });
    fetchMock.mockClear();
    await api.requestPasswordReset('ana@example.com');
    expect(
      JSON.parse(fetchMock.mock.calls[0][1].body).gotrue_meta_security?.captcha_token,
    ).toBeUndefined();
  });

  it.each([
    [429, 'over_email_send_rate_limit'],
    [400, 'email_address_not_authorized'],
    [404, 'user_not_found'],
  ])('answers %i %s as if sent, so that accounts cannot be probed', async (status, code) => {
    fetchMock.mockImplementation(refusal(status, code));
    expect(await api.requestPasswordReset('ana@example.com')).toEqual({ ok: true });
  });

  it.each([
    [429, 'over_request_rate_limit', /Too many attempts/],
    [500, 'unexpected_failure', /went wrong on our side/],
    [400, 'captcha_failed', /security check expired or was not accepted/],
  ])('reports %i %s without the server text', async (status, code, message) => {
    fetchMock.mockImplementation(refusal(status, code));
    const result = await api.requestPasswordReset('ana@example.com');
    expect(result).toEqual({ ok: false, message: expect.stringMatching(message) });
  });

  it('reports a network failure', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await api.requestPasswordReset('ana@example.com')).toMatchObject({
      ok: false,
      message: expect.stringContaining('Could not reach the server'),
    });
  });

  it('keeps the link already sent when a second request is refused', async () => {
    await ask();
    const first = verifier();
    fetchMock.mockImplementation(refusal(429, 'over_email_send_rate_limit'));
    await api.requestPasswordReset('ana@example.com');
    expect(verifier()).toBe(first);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await api.requestPasswordReset('ana@example.com');
    expect(verifier()).toBe(first);
  });
});

/** Asks, then opens the emailed link in a new page of the same browser. */
async function openLink(id = 'ana', session: object = sessionOf(id)) {
  await ask();
  const used = JSON.parse(verifier()!).split('/')[0];
  await load();
  fetchMock.mockReset().mockImplementation(async () => json(session));
  return { outcome: await api.openRecovery('the-code'), used };
}

describe('opening the link', () => {
  it('exchanges once, keeps the session in memory and leaves the app signed out', async () => {
    const events: string[] = [];
    const { data } = main.auth.onAuthStateChange((event) => void events.push(event));
    const { outcome, used } = await openLink();
    expect(outcome).toEqual({ ok: true, email: 'ana@example.com' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [target, init] = fetchMock.mock.calls[0];
    expect(String(target)).toBe('https://abc.supabase.co/auth/v1/token?grant_type=pkce');
    expect(JSON.parse(init.body)).toEqual({ auth_code: 'the-code', code_verifier: used });
    // No token on disk, and nothing for the app's own client.
    expect([...written.values()].join()).not.toMatch(/access-|refresh-/);
    expect(written.has(MAIN_KEY)).toBe(false);
    expect((await main.auth.getSession()).data.session).toBeNull();
    expect(events).not.toContain('SIGNED_IN');
    data.subscription.unsubscribe();
  });

  it('does not touch whoever else is signed in', async () => {
    const other = JSON.stringify(sessionOf('bob'));
    written.set(MAIN_KEY, other);
    await openLink();
    fetchMock.mockImplementation(async () => json(userOf('ana')));
    await api.updateRecoveredPassword('New-passw0rd');
    expect(written.get(MAIN_KEY)).toBe(other);
  });

  it('cannot be opened in a browser that did not ask', async () => {
    expect(await api.openRecovery('the-code')).toMatchObject({
      ok: false,
      message: api.LINK_OTHER_BROWSER_MESSAGE,
      retry: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(api.currentRecovery()).toBeNull();
  });

  it.each([
    [422, 'flow_state_expired'],
    [404, 'flow_state_not_found'],
  ])('says the link expired for %i %s', async (status, code) => {
    await ask();
    fetchMock.mockImplementation(refusal(status, code));
    expect(await api.openRecovery('late')).toMatchObject({
      message: api.LINK_EXPIRED_MESSAGE,
      retry: false,
    });
    expect(api.currentRecovery()).toBeNull();
  });

  it('can be tried again when the server was not reached', async () => {
    await ask();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await api.openRecovery('the-code')).toMatchObject({ ok: false, retry: true });
    expect(verifier()).toBeDefined();
    fetchMock.mockReset().mockImplementation(async () => json(sessionOf('ana')));
    expect(await api.openRecovery('the-code')).toMatchObject({ ok: true });
  });

  it('exchanges a code once, and a used one opens nothing again', async () => {
    await ask();
    fetchMock.mockReset().mockImplementation(async () => json(sessionOf('ana')));
    const [a, b] = await Promise.all([api.openRecovery('once'), api.openRecovery('once')]);
    expect(a).toEqual(b);
    expect(a.ok).toBe(true);
    expect(await api.openRecovery('once')).toMatchObject({ message: api.LINK_EXPIRED_MESSAGE });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [404, 'flow_state_not_found'],
    [400, 'bad_code_verifier'],
  ])('keeps the good link when another code fails with %i %s', async (status, code) => {
    await ask();
    const pending = verifier();
    fetchMock.mockImplementation(refusal(status, code));
    await api.openRecovery('stale-or-made-up');
    expect(verifier()).toBe(pending);
  });

  it('does not let a request that fails late undo a newer one', async () => {
    await ask();
    let fail!: (error: unknown) => void;
    fetchMock.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const slow = api.requestPasswordReset('ana@example.com');
    while (!fail) await new Promise((resolve) => setTimeout(resolve, 1));
    await ask();
    const newest = verifier();
    fail(new TypeError('Failed to fetch'));
    await slow;
    expect(verifier()).toBe(newest);
  });

  it('cuts a hanging exchange off before the screen gives up, keeping the link', async () => {
    await ask();
    const pending = verifier();
    jest.useFakeTimers();
    try {
      let aborted = false;
      fetchMock.mockImplementation(
        (_, init) =>
          new Promise((_resolve, reject) =>
            init.signal.addEventListener('abort', () => {
              aborted = true;
              reject(new TypeError('aborted'));
            }),
          ),
      );
      const before = fetchMock.mock.calls.length;
      const outcome = api.openRecovery('the-code');
      await untilFetched(before);
      await jest.advanceTimersByTimeAsync(api.RECOVERY_TIMEOUT_MS - 1_000);
      // Settled already: nothing is left to fail later and undo a newer request.
      expect(aborted).toBe(true);
      expect(await outcome).toMatchObject({ ok: false, retry: true });
      expect(verifier()).toBe(pending);
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives up on a server that never answers', async () => {
    await ask();
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(() => new Promise(() => {}));
      const outcome = api.openRecovery('hanging');
      await jest.advanceTimersByTimeAsync(api.RECOVERY_TIMEOUT_MS);
      expect(await outcome).toMatchObject({ ok: false, retry: true });
      const request = api.requestPasswordReset('ana@example.com');
      await jest.advanceTimersByTimeAsync(api.RECOVERY_TIMEOUT_MS);
      expect(await request).toMatchObject({ ok: false });
    } finally {
      jest.useRealTimers();
    }
  });

  it('refuses a code that was not made for a recovery', async () => {
    written.set(VERIFIER, '"plain-verifier"');
    fetchMock.mockImplementation(async (url) =>
      String(url).includes('/logout')
        ? new Response(null, { status: 204 })
        : json(sessionOf('ana')),
    );
    expect(await api.openRecovery('the-code')).toMatchObject({ ok: false });
    expect(api.currentRecovery()).toBeNull();
    expect(calls()).toContain('POST /auth/v1/logout');
  });
});

describe('time limits', () => {
  /** Runs `work` on fake timers and says how it stands just before and after the request limit. */
  async function limited<T>(work: () => Promise<T>) {
    const { RECOVERY_REQUEST_TIMEOUT_MS: limit } =
      jest.requireActual<typeof import('@/lib/supabase/recovery')>('@/lib/supabase/recovery');
    expect(limit).toBeLessThan(api.RECOVERY_TIMEOUT_MS);
    let settled = false;
    const before = fetchMock.mock.calls.length;
    const outcome = work().finally(() => (settled = true));
    await untilFetched(before);
    await jest.advanceTimersByTimeAsync(limit - 1);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    // Ended by the request's own limit, before the screen's would have.
    expect(settled).toBe(true);
    return outcome;
  }

  afterEach(() => void jest.useRealTimers());

  it('ends an email request whose answer body stalls', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(stalledBody);
    expect(await limited(() => api.requestPasswordReset('ana@example.com'))).toMatchObject({
      ok: false,
    });
  });

  it('ends an exchange whose answer body stalls', async () => {
    await ask();
    const pending = verifier();
    jest.useFakeTimers();
    fetchMock.mockReset().mockImplementation(stalledBody);
    expect(await limited(() => api.openRecovery('the-code'))).toMatchObject({ retry: true });
    expect(verifier()).toBe(pending);
  });

  it.each([
    [
      'no answer',
      (_url: unknown, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) =>
          init.signal.addEventListener('abort', () => reject(new TypeError('aborted'))),
        ),
    ],
    ['a stalled answer body', stalledBody],
  ])('calls an update with %s uncertain and revokes nothing', async (_name, server) => {
    await openLink();
    jest.useFakeTimers();
    fetchMock.mockReset().mockImplementation(server);
    expect(await limited(() => api.updateRecoveredPassword('New-passw0rd'))).toEqual({
      ok: false,
      message: api.UPDATE_UNCERTAIN_MESSAGE,
      ended: false,
    });
    expect(scopes()).toEqual([]);
    expect(api.currentRecovery()).not.toBeNull();
  });

  it('waits for a change that needs a token refresh first, then signs out everywhere', async () => {
    // About to expire: supabase-js refreshes before it sends the new password.
    await openLink('ana', { ...sessionOf('ana'), expires_at: Math.floor(Date.now() / 1000) + 30 });
    jest.useFakeTimers();
    const slow = api.RECOVERY_TIMEOUT_MS * 0.6;
    const later = (response: Response) =>
      new Promise<Response>((resolve) => setTimeout(() => resolve(response), slow));
    fetchMock.mockReset().mockImplementation(async (url) => {
      const { pathname } = new URL(String(url));
      if (pathname === '/auth/v1/logout') return noContent();
      return later(json(pathname === '/auth/v1/token' ? sessionOf('ana') : userOf('ana')));
    });
    let settled = false;
    const before = fetchMock.mock.calls.length;
    const outcome = api.updateRecoveredPassword('New-passw0rd').finally(() => (settled = true));
    await untilFetched(before);
    await jest.advanceTimersByTimeAsync(api.RECOVERY_TIMEOUT_MS);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(slow);
    expect(await outcome).toEqual({ ok: true, others: 'signedOut' });
    expect(calls().slice(0, 2)).toEqual(['POST /auth/v1/token', 'PUT /auth/v1/user']);
    expect(scopes()).toEqual(['global', 'local']);
  });

  it('does not call a global sign-out without an answer done', async () => {
    await openLink();
    jest.useFakeTimers();
    updating(() => new Promise(() => {}));
    const outcome = api.updateRecoveredPassword('New-passw0rd');
    await jest.advanceTimersByTimeAsync(api.RECOVERY_TIMEOUT_MS);
    expect(await outcome).toEqual({ ok: true, others: 'retry' });
  });
});

describe('signing out everywhere', () => {
  it.each([
    [500, 'unexpected_failure', 'retry'],
    [503, 'unexpected_failure', 'retry'],
    [429, 'over_request_rate_limit', 'retry'],
    // supabase-js `signOut()` would report each of these as a success.
    [401, 'no_authorization', 'unconfirmed'],
    [403, 'bad_jwt', 'unconfirmed'],
    [403, 'session_not_found', 'unconfirmed'],
    [404, 'user_not_found', 'unconfirmed'],
  ])('does not claim it after %i %s', async (status, code, others) => {
    await openLink();
    updating((scope) => (scope === 'global' ? refusal(status, code)() : noContent()));
    expect(await api.updateRecoveredPassword('New-passw0rd')).toEqual({ ok: true, others });
    // Kept only while a retry is possible.
    expect(api.currentRecovery() === null).toBe(others !== 'retry');
    expect(scopes()).toEqual(others === 'retry' ? ['global'] : ['global', 'local']);
  });

  it('can be retried after a lost connection, without changing the password again', async () => {
    await openLink();
    updating(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await api.updateRecoveredPassword('New-passw0rd')).toEqual({
      ok: true,
      others: 'retry',
    });
    updating(noContent);
    expect(await api.retryOtherSignOut()).toBe('signedOut');
    expect(calls()).toEqual(['POST /auth/v1/logout', 'POST /auth/v1/logout']);
    expect(scopes()).toEqual(['global', 'local']);
    expect(api.currentRecovery()).toBeNull();
    expect(await api.retryOtherSignOut()).toBe('unconfirmed');
  });

  it('is not sent when an unfinished or failed recovery is left', async () => {
    await openLink();
    fetchMock.mockReset().mockImplementation(refusal(500, 'unexpected_failure'));
    await api.updateRecoveredPassword('New-passw0rd');
    fetchMock.mockImplementation(async () => noContent());
    await api.endRecovery();
    expect(scopes()).toEqual(['local']);
  });

  it('says other sessions remain when an unanswered change ends the recovery', async () => {
    await openLink();
    fetchMock.mockReset().mockImplementation(refusal(500, 'unexpected_failure'));
    await api.updateRecoveredPassword('New-passw0rd');
    fetchMock.mockImplementation(refusal(403, 'session_not_found'));
    expect(await api.updateRecoveredPassword('New-passw0rd')).toEqual({
      ok: false,
      message: api.UNCERTAIN_ENDED_MESSAGE,
      ended: true,
    });
    expect(scopes()).not.toContain('global');
  });

  it('still happens when the screen is left while the change is on its way', async () => {
    await openLink();
    let answer!: (response: Response) => void;
    updating(noContent);
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const result = api.updateRecoveredPassword('New-passw0rd');
    const left = api.endRecovery();
    while (!answer) await new Promise((resolve) => setTimeout(resolve, 1));
    expect(scopes()).toEqual([]);
    answer(json(userOf('ana')));
    expect(await result).toEqual({ ok: true, others: 'signedOut' });
    await left;
    expect(scopes()).toEqual(['global', 'local']);
  });

  it('revokes the account that changed its password, not one opened meanwhile', async () => {
    // Ana's recovery is open; a link for Cleo is opened before Ana's change is answered.
    await openLink();
    const open = api;
    fetchMock.mockReset().mockImplementation(async () => json({}));
    await open.requestPasswordReset('cleo@example.com');
    let answer!: (response: Response) => void;
    fetchMock.mockReset().mockImplementation(async (url) => {
      const { pathname } = new URL(String(url));
      if (pathname === '/auth/v1/logout') return noContent();
      if (pathname === '/auth/v1/token') return json(sessionOf('cleo'));
      return new Promise((resolve) => (answer = resolve));
    });
    const changed = open.updateRecoveredPassword('New-passw0rd');
    const newer = open.openRecovery('cleo-code');
    while (!answer) await new Promise((resolve) => setTimeout(resolve, 1));
    // The newer link waits.
    expect(calls()).toEqual(['PUT /auth/v1/user']);
    answer(json(userOf('ana')));
    await changed;
    expect(await newer).toMatchObject({ ok: true, email: 'cleo@example.com' });
    const revoked = fetchMock.mock.calls.filter(([url]) => String(url).includes('scope=global'));
    expect(revoked.map(([, init]) => init.headers.Authorization)).toEqual(['Bearer access-ana']);
    expect(open.currentRecovery()?.email).toBe('cleo@example.com');
  });

  it.each(['password', 'google'])(
    'leaves another account signed in on this browser alone (%s sign-in)',
    async (provider) => {
      const session = sessionOf('bob');
      const other = JSON.stringify({
        ...session,
        user: { ...session.user, app_metadata: { provider } },
      });
      written.set(MAIN_KEY, other);
      written.set(`${MAIN_KEY}-code-verifier`, '"oauth-verifier"');
      await openLink();
      updating(noContent);
      await api.updateRecoveredPassword('New-passw0rd');
      expect(written.get(MAIN_KEY)).toBe(other);
      expect(written.get(`${MAIN_KEY}-code-verifier`)).toBe('"oauth-verifier"');
      const tokens = fetchMock.mock.calls.map(([, init]) => init.headers.Authorization);
      expect(tokens).not.toContain('Bearer access-bob');
    },
  );
});

describe('the new password', () => {
  it.each(['cancelled', 'completed'])(
    'keeps a link asked for meanwhile when the open recovery is %s',
    async (ending) => {
      await openLink();
      const open = api;
      // Another tab of the same browser asks for a new link.
      fetchMock.mockReset().mockImplementation(async () => json({}));
      await open.requestPasswordReset('ana@example.com');
      const newer = verifier();
      expect(newer).toBeDefined();
      fetchMock.mockImplementation(async (url) =>
        String(url).includes('/logout') ? new Response(null, { status: 204 }) : json(userOf('ana')),
      );
      if (ending === 'cancelled') await open.endRecovery();
      else await open.updateRecoveredPassword('New-passw0rd');
      expect(open.currentRecovery()).toBeNull();
      expect(verifier()).toBe(newer);
    },
  );

  it('is set with the recovery token, then every session of the account is revoked', async () => {
    await openLink();
    fetchMock
      .mockReset()
      .mockImplementation(async (url) =>
        String(url).includes('/logout') ? new Response(null, { status: 204 }) : json(userOf('ana')),
      );
    expect(await api.updateRecoveredPassword('New-passw0rd')).toEqual({
      ok: true,
      others: 'signedOut',
    });
    // The second logout only clears the recovery client; its session is already gone.
    expect(calls()).toEqual(['PUT /auth/v1/user', 'POST /auth/v1/logout', 'POST /auth/v1/logout']);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer access-ana');
    expect(JSON.parse(init.body)).toMatchObject({ password: 'New-passw0rd' });
    expect(scopes()).toEqual(['global', 'local']);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer access-ana');
    expect(api.currentRecovery()).toBeNull();
    expect([...written.keys()]).toEqual([]);
    expect(await api.updateRecoveredPassword('Other-passw0rd')).toMatchObject({ ended: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    [422, 'same_password', 'SAME_PASSWORD_MESSAGE', false],
    [500, 'unexpected_failure', 'UPDATE_UNCERTAIN_MESSAGE', false],
    [403, 'session_not_found', 'LINK_EXPIRED_MESSAGE', true],
  ] as const)('maps %i %s', async (status, code, message, ended) => {
    await openLink();
    fetchMock.mockReset().mockImplementation(refusal(status, code));
    expect(await api.updateRecoveredPassword('New-passw0rd')).toEqual({
      ok: false,
      message: api[message],
      ended,
    });
    expect(api.currentRecovery() === null).toBe(ended);
    // A change that did not succeed signs nobody out everywhere.
    expect(scopes()).not.toContain('global');
  });

  it('keeps a link asked for meanwhile when the update is refused', async () => {
    await openLink();
    // Another tab of the same browser asks for a new link.
    fetchMock.mockReset().mockImplementation(async () => json({}));
    await api.requestPasswordReset('ana@example.com');
    const newer = verifier();
    fetchMock.mockImplementation(refusal(422, 'same_password'));
    await api.updateRecoveredPassword('New-passw0rd');
    expect(verifier()).toBe(newer);
  });

  const answers = [
    ['accepted', () => json(userOf('ana'))],
    ['refused', () => json({ code: 422, error_code: 'same_password' }, 422)],
    ['unanswered', () => Promise.reject(new TypeError('Failed to fetch'))],
  ] as const;

  /** Another tab stores a verifier while `request` is on its way. */
  async function meanwhile<T>(answer: () => unknown, request: () => Promise<T>) {
    let release!: () => void;
    fetchMock.mockReset().mockImplementation(async (url) => {
      if (String(url).includes('/logout')) return noContent();
      await new Promise<void>((resolve) => (release = resolve));
      return answer();
    });
    const result = request();
    while (!release) await new Promise((resolve) => setTimeout(resolve, 1));
    written.set(VERIFIER, '"newer/recovery"');
    release();
    await result;
  }

  it.each(answers)('keeps a verifier stored while an update is %s', async (_name, answer) => {
    await openLink();
    await meanwhile(answer, () => api.updateRecoveredPassword('New-passw0rd'));
    expect(verifier()).toBe('"newer/recovery"');
  });

  it.each([
    ['accepted', () => json(sessionOf('ana'))],
    ['refused', answers[1][1]],
    ['unanswered', answers[2][1]],
  ])('keeps a verifier stored while an exchange is %s', async (_name, answer) => {
    await ask();
    await meanwhile(answer, () => api.openRecovery('the-code'));
    expect(verifier()).toBe('"newer/recovery"');
  });

  it('does not call the password new after an attempt that may have worked', async () => {
    await openLink();
    fetchMock.mockReset().mockImplementation(refusal(500, 'unexpected_failure'));
    await api.updateRecoveredPassword('New-passw0rd');
    fetchMock.mockImplementation(refusal(422, 'same_password'));
    expect(await api.updateRecoveredPassword('New-passw0rd')).toMatchObject({
      message: api.MAYBE_CHANGED_MESSAGE,
      ended: false,
    });
  });

  it('is gone with the page', async () => {
    await openLink();
    await load();
    expect(api.currentRecovery()).toBeNull();
  });
});

it('leaving without a recovery keeps the link waiting in the inbox', async () => {
  await ask();
  await api.endRecovery();
  expect(verifier()).toBeDefined();
});

it('reads what the link brought back', () => {
  expect(api.readRecoveryLink({ code: 'c' })).toEqual({ kind: 'code', code: 'c' });
  expect(api.readRecoveryLink({})).toEqual({ kind: 'empty' });
  const expired = { kind: 'failed', message: api.LINK_EXPIRED_MESSAGE };
  expect(api.readRecoveryLink({ error: 'access_denied', error_code: 'otp_expired' })).toEqual(
    expired,
  );
  expect(api.readRecoveryLink({ '#': 'error=access_denied&error_code=otp_expired' })).toEqual(
    expired,
  );
  expect(api.readRecoveryLink({ error: 'server_error' })).toEqual({
    kind: 'failed',
    message: api.LINK_FAILED_MESSAGE,
  });
});
