/**
 * The REAL app client (`@/lib/supabase`) and the real supabase-js, with only the network faked:
 * what goes to Google, how the code is exchanged, what is stored, restored and removed. No request
 * leaves the machine.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import type * as OAuth from './oauth';

const { webcrypto } = jest.requireActual<{ webcrypto: unknown }>('node:crypto');

const mockSupport = { oauth: true };
jest.mock('@/lib/supabase/oauthSupport', () => ({
  canUseOAuthRedirect: () => mockSupport.oauth,
}));
// An in-memory stand-in for localStorage that shows what the client writes.
jest.mock('@/lib/supabase/authStorage', () => {
  const written = new Map<string, string>();
  return {
    written,
    authStorage: {
      getItem: async (key: string) => written.get(key) ?? null,
      setItem: async (key: string, value: string) => void written.set(key, value),
      removeItem: async (key: string) => void written.delete(key),
    },
  };
});

const fetchMock = jest.fn();
const KEY = 'sb-abc-auth-token';
const originalFetch = globalThis.fetch;
const originalLocation = window.location;
const originalCrypto = globalThis.crypto;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const user = { id: 'user-g', aud: 'authenticated', email: 'g@example.com' };
const session = {
  access_token: 'access',
  refresh_token: 'refresh',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  provider_token: 'google-access-token',
  provider_refresh_token: 'google-refresh-token',
  user,
};

let supabase: SupabaseClient;
let oauth: typeof OAuth;
let written: Map<string, string>;

beforeAll(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_test';
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { origin: 'http://localhost:8081', href: 'http://localhost:8081/' },
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  supabase = jest.requireActual<typeof import('@/lib/supabase')>('@/lib/supabase').supabase;
  oauth = jest.requireActual<typeof OAuth>('./oauth');
  written = jest.requireMock<{ written: Map<string, string> }>(
    '@/lib/supabase/authStorage',
  ).written;
});

/** Every real client made here: each opens a BroadcastChannel (to sync tabs), closed at the end. */
const clients: SupabaseClient[] = [];
const closeChannel = (client: SupabaseClient) =>
  (
    client.auth as unknown as { broadcastChannel?: { close(): void } | null }
  ).broadcastChannel?.close();

afterAll(async () => {
  await supabase.auth.stopAutoRefresh();
  [supabase, ...clients].forEach(closeChannel);
  globalThis.fetch = originalFetch;
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: originalCrypto });
});

/** Exactly what `AuthProvider.signInWithGoogle` asks for (checked in its own test). */
const leaveForGoogle = () =>
  supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: 'http://localhost:8081/auth/callback',
      queryParams: { prompt: 'select_account' },
    },
  });

it('goes through PKCE, stores no Google tokens, restores and signs out', async () => {
  // 1. Leaving for Google (no document here, so the library returns the address without going).
  const url = new URL((await leaveForGoogle()).data.url!);
  expect(url.origin + url.pathname).toBe('https://abc.supabase.co/auth/v1/authorize');
  expect(url.searchParams.get('provider')).toBe('google');
  expect(url.searchParams.get('redirect_to')).toBe('http://localhost:8081/auth/callback');
  expect(url.searchParams.get('code_challenge_method')).toBe('s256');
  expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{40,}$/);
  expect(url.searchParams.has('scopes')).toBe(false);
  expect(url.searchParams.has('access_type')).toBe(false);
  const verifier = JSON.parse(written.get(`${KEY}-code-verifier`)!) as string;
  expect(fetchMock).not.toHaveBeenCalled();

  // 2. The code is exchanged with the verifier, once.
  const events: string[] = [];
  const { data: listener } = supabase.auth.onAuthStateChange((event) => void events.push(event));
  fetchMock.mockImplementation(async () => json(session));
  const [a, b] = await Promise.all([
    oauth.completeOAuthSignIn('the-code'),
    oauth.completeOAuthSignIn('the-code'),
  ]);
  expect([a, b]).toEqual([{ ok: true }, { ok: true }]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [target, init] = fetchMock.mock.calls[0];
  expect(String(target)).toBe('https://abc.supabase.co/auth/v1/token?grant_type=pkce');
  expect(JSON.parse(init.body)).toEqual({ auth_code: 'the-code', code_verifier: verifier });
  expect(events).toContain('SIGNED_IN');

  // 3. Stored: the Supabase session, never Google's tokens; the verifier used is gone.
  const stored = written.get(KEY)!;
  expect(JSON.parse(stored).access_token).toBe('access');
  expect(stored).not.toContain('google-');
  expect(stored).not.toContain('provider_token');
  expect(written.has(`${KEY}-code-verifier`)).toBe(false);

  // 4. Restored from storage, with the same immutable user id.
  const restored = await supabase.auth.getSession();
  expect(restored.data.session?.user.id).toBe('user-g');
  expect(restored.data.session?.provider_token).toBeUndefined();

  // 5. Signing out removes it from this device only.
  fetchMock.mockReset().mockImplementation(async () => new Response(null, { status: 204 }));
  await supabase.auth.signOut({ scope: 'local' });
  expect(written.has(KEY)).toBe(false);
  // Signing out also sweeps the library's per-flow copies of past verifiers.
  expect([...written.keys()]).toEqual([]);
  expect(String(fetchMock.mock.calls[0][0])).toContain('/logout?scope=local');
  listener.subscription.unsubscribe();
});

it('without the verifier of this browser a code cannot be used', async () => {
  fetchMock.mockReset();
  expect(await oauth.completeOAuthSignIn('stolen-code')).toMatchObject({
    ok: false,
    message: oauth.GOOGLE_EXPIRED_MESSAGE,
  });
  expect(fetchMock).not.toHaveBeenCalled();
  expect((await supabase.auth.getSession()).data.session).toBeNull();
});

it('an expired code leaves nobody signed in and drops the verifier', async () => {
  await leaveForGoogle();
  fetchMock.mockReset().mockImplementation(async () =>
    // The shape Supabase Auth answers with.
    json({ code: 422, error_code: 'flow_state_expired', msg: 'Flow state has expired' }, 422),
  );
  expect(await oauth.completeOAuthSignIn('late-code')).toMatchObject({
    message: oauth.GOOGLE_EXPIRED_MESSAGE,
  });
  expect(written.has(KEY)).toBe(false);
  expect(written.has(`${KEY}-code-verifier`)).toBe(false);
});

/** A second, fresh app client, as a page load at `href` would create it. */
async function loadClientAt(href: string) {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { origin: 'http://localhost:8081', href },
  });
  const had = 'document' in globalThis;
  if (!had) Object.defineProperty(globalThis, 'document', { configurable: true, value: {} });
  let fresh!: SupabaseClient;
  jest.isolateModules(() => {
    fresh = jest.requireActual<typeof import('@/lib/supabase')>('@/lib/supabase').supabase;
  });
  await fresh.auth.initialize();
  await fresh.auth.stopAutoRefresh();
  clients.push(fresh);
  if (!had) delete (globalThis as { document?: unknown }).document;
  return fresh;
}

it('never signs in from an address by itself', async () => {
  written.clear();
  await leaveForGoogle();
  fetchMock.mockReset().mockImplementation(async () => json(session));
  await loadClientAt('http://localhost:8081/?code=from-an-email-link');
  await loadClientAt(
    'http://localhost:8081/#access_token=a&refresh_token=r&expires_in=60&token_type=bearer',
  );
  expect(fetchMock).not.toHaveBeenCalled();
  expect(written.has(KEY)).toBe(false);
});

it('keeps the previous flow where OAuth is not offered (native, insecure origin)', async () => {
  written.clear();
  mockSupport.oauth = false;
  const other = await loadClientAt('http://localhost:8081/');
  mockSupport.oauth = true;
  const { data } = await other.auth.signInWithOAuth({ provider: 'google' });
  expect(new URL(data.url!).searchParams.has('code_challenge')).toBe(false);
});
