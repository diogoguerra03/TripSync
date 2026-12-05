import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { authStorage } from './authStorage';
import { readSupabaseConfig } from './config';
import { createMemoryStorage, type AuthStorage } from './storageAdapters';

/**
 * Password recovery has a client of its own, so that a recovery session is never the app's session:
 * it cannot open the trips, cannot replace whoever is signed in, and is not seen by `AuthProvider`.
 * Only the PKCE verifier is persisted (the email link opens a new page that needs it); the session
 * itself lives in memory and is gone with the page. Its own storage key also keeps its verifier
 * apart from the one of Google sign-in and email sign-up.
 */
export const RECOVERY_STORAGE_KEY = 'tripsync-recovery';

/** The one verifier an exchange reads (supabase-js, without flow ids in the redirect address). */
const VERIFIER_KEY = `${RECOVERY_STORAGE_KEY}-code-verifier`;

/** While set, this is the only verifier that may be removed (`null`: none may). */
let removable: { verifier: string | null } | null = null;

/** Every PKCE key of supabase-js ends like this; nothing else is written to disk. */
function verifierOnly(persistent: AuthStorage): AuthStorage {
  const memory = createMemoryStorage();
  const at = (key: string) => (key.endsWith('-code-verifier') ? persistent : memory);
  return {
    getItem: (key) => at(key).getItem(key),
    setItem: (key, value) => at(key).setItem(key, value),
    removeItem: async (key) => {
      if (key === VERIFIER_KEY && removable) {
        if ((await persistent.getItem(key)) !== removable.verifier) return;
      }
      await at(key).removeItem(key);
    },
  };
}

/**
 * Each request is cut off before the screen gives up on one (`RECOVERY_TIMEOUT_MS`), so that none
 * can fail later and undo what a newer one stored. An operation of several requests can take longer.
 */
export const RECOVERY_REQUEST_TIMEOUT_MS = 15_000;

function withDeadline(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  // Not cleared when the answer starts: the body can stall too. Aborting a finished one is a no-op.
  setTimeout(() => controller.abort(), RECOVERY_REQUEST_TIMEOUT_MS);
  return fetch(input, { ...init, signal: controller.signal });
}

let client: SupabaseClient | null = null;

/** Created on first use: nothing exists, and nothing is read, until someone recovers a password. */
export function recoveryClient(): SupabaseClient {
  if (client) return client;
  const config = readSupabaseConfig(
    process.env.EXPO_PUBLIC_SUPABASE_URL,
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  );
  client = createClient(config.url, config.key, {
    auth: {
      storage: verifierOnly(authStorage),
      storageKey: RECOVERY_STORAGE_KEY,
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
    global: { fetch: withDeadline },
  });
  return client;
}

/** Puts a verifier back, never over one that is there: that one belongs to a newer request. */
async function putBack(verifier: string | null) {
  if (verifier !== null && (await authStorage.getItem(VERIFIER_KEY)) === null) {
    await authStorage.setItem(VERIFIER_KEY, verifier);
  }
}

/**
 * Runs a request that may fail without losing the pending verifier. supabase-js replaces or deletes
 * it before it knows the outcome: a second email request refused by the rate limit, an exchange that
 * never reached the server, or a stale or made-up code would otherwise break a link that is still
 * good.
 */
export async function keepingVerifier<T extends { error: unknown }>(
  request: () => Promise<T>,
): Promise<T> {
  const before = await authStorage.getItem(VERIFIER_KEY);
  try {
    const result = await request();
    if (result.error) await putBack(before);
    return result;
  } catch (error) {
    await putBack(before);
    throw error;
  }
}

/**
 * supabase-js deletes whatever verifier is there when an exchange or an update ends, also one that
 * another tab stored while it was under way.
 */
async function removingOnly<T>(verifier: string | null, request: () => Promise<T>): Promise<T> {
  removable = { verifier };
  try {
    return await request();
  } finally {
    removable = null;
  }
}

/** For an exchange: it may remove the verifier it spends, and no newer one. */
export async function exchangingVerifier<T extends { error: unknown }>(
  request: () => Promise<T>,
): Promise<T> {
  const spent = await authStorage.getItem(VERIFIER_KEY);
  return removingOnly(spent, () => keepingVerifier(request));
}

/** For a request that spends no verifier (an update, a session read): none is removed. */
export function keepingEveryVerifier<T>(request: () => Promise<T>): Promise<T> {
  return removingOnly(null, request);
}

/**
 * Revokes and removes the recovery session. supabase-js deletes every verifier with it, and one
 * still there at this point is from a newer request (the exchange spent its own): it is kept.
 */
export async function signOutRecovery(): Promise<void> {
  const pending = await authStorage.getItem(VERIFIER_KEY);
  try {
    await recoveryClient().auth.signOut({ scope: 'local' });
  } finally {
    await putBack(pending);
  }
}
