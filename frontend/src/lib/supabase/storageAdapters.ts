/** The storage contract supabase-js expects for the auth session. */
export type AuthStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

/** A key-value store that can only hold small values (e.g. expo-secure-store, ~2KB on iOS). */
export type SmallValueStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
};

/** UTF-16 units per chunk. Even at 3 bytes per unit this stays under the ~2KB platform limit. */
export const CHUNK_SIZE = 600;

const countKey = (key: string) => `${key}.chunks`;
const chunkKey = (key: string, index: number) => `${key}.chunk${index}`;

/** Splits on UTF-16 units without cutting a surrogate pair in half. */
export function splitIntoChunks(value: string, size = CHUNK_SIZE): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + size, value.length);
    if (end < value.length) {
      const last = value.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end -= 1; // do not split a surrogate pair
    }
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks;
}

/**
 * Wraps a small-value store so values of any size can be saved. Short values are stored as-is under
 * the key; long ones are split over `key.chunk0..N` plus a `key.chunks` counter. No encryption is
 * added here: the underlying store (Keychain / Android Keystore) provides it.
 */
export function createChunkedStorage(store: SmallValueStore, size = CHUNK_SIZE): AuthStorage {
  async function readChunkCount(key: string): Promise<number> {
    const raw = await store.get(countKey(key));
    const count = raw === null ? 0 : Number.parseInt(raw, 10);
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  async function removeChunks(key: string, from: number, to: number) {
    for (let i = from; i < to; i += 1) await store.remove(chunkKey(key, i));
  }

  return {
    async getItem(key) {
      const count = await readChunkCount(key);
      if (count === 0) return store.get(key);
      const parts: string[] = [];
      for (let i = 0; i < count; i += 1) {
        const part = await store.get(chunkKey(key, i));
        if (part === null) return null; // incomplete: treat as signed out rather than corrupt JSON
        parts.push(part);
      }
      return parts.join('');
    },

    async setItem(key, value) {
      const previousCount = await readChunkCount(key);
      if (value.length <= size) {
        await store.set(key, value);
        await store.remove(countKey(key));
        await removeChunks(key, 0, previousCount);
        return;
      }
      const chunks = splitIntoChunks(value, size);
      for (let i = 0; i < chunks.length; i += 1) await store.set(chunkKey(key, i), chunks[i]);
      await store.set(countKey(key), String(chunks.length));
      await store.remove(key);
      await removeChunks(key, chunks.length, previousCount);
    },

    async removeItem(key) {
      const count = await readChunkCount(key);
      await store.remove(countKey(key));
      await removeChunks(key, 0, count);
      await store.remove(key);
    },
  };
}

/** Minimal slice of the DOM Storage API that we use. */
export type WebStorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/** Plain in-memory storage: the fallback when no persistent storage exists (e.g. static export). */
export function createMemoryStorage(): AuthStorage {
  const data = new Map<string, string>();
  return {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
}

/**
 * localStorage-backed storage that is safe to create where `window` does not exist (Node render
 * during the static export) or where storage access throws (blocked cookies, private mode): it
 * then falls back to memory. `getLocalStorage` is evaluated lazily on every call, never at import.
 */
export function createWebStorage(getLocalStorage: () => WebStorageLike | undefined): AuthStorage {
  const memory = createMemoryStorage();

  function resolve(): WebStorageLike | undefined {
    try {
      return getLocalStorage();
    } catch {
      return undefined;
    }
  }

  return {
    async getItem(key) {
      const ls = resolve();
      if (!ls) return memory.getItem(key);
      try {
        // A value that could not be persisted (quota) lives in memory for this session.
        return (await memory.getItem(key)) ?? ls.getItem(key);
      } catch {
        return memory.getItem(key);
      }
    },
    async setItem(key, value) {
      const ls = resolve();
      if (ls) {
        try {
          ls.setItem(key, value);
          await memory.removeItem(key); // drop any older in-memory copy
          return;
        } catch {
          // fall through to memory
        }
      }
      await memory.setItem(key, value);
    },
    async removeItem(key) {
      const ls = resolve();
      if (ls) {
        try {
          ls.removeItem(key);
        } catch {
          // ignore, also clear memory below
        }
      }
      await memory.removeItem(key);
    },
  };
}

/** The OAuth provider's own tokens, which supabase-js puts in the session after a social sign-in. */
const PROVIDER_TOKEN_FIELDS = ['provider_token', 'provider_refresh_token'];

/**
 * Keeps the provider's (Google's) tokens out of persistent storage: TripSync only uses Google to
 * identify the user and never calls its APIs. Anything that is not a session object (the PKCE
 * verifier, for one) is stored exactly as given.
 */
export function withoutProviderTokens(storage: AuthStorage): AuthStorage {
  return {
    getItem: (key) => storage.getItem(key),
    removeItem: (key) => storage.removeItem(key),
    setItem: (key, value) => storage.setItem(key, stripProviderTokens(value)),
  };
}

function stripProviderTokens(value: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return value;
  }
  if (typeof parsed !== 'object' || parsed === null) return value;
  if (!PROVIDER_TOKEN_FIELDS.some((field) => field in parsed)) return value;
  const clean = { ...(parsed as Record<string, unknown>) };
  for (const field of PROVIDER_TOKEN_FIELDS) delete clean[field];
  return JSON.stringify(clean);
}
