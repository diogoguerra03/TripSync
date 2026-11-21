import {
  CHUNK_SIZE,
  createChunkedStorage,
  createMemoryStorage,
  createWebStorage,
  splitIntoChunks,
  type SmallValueStore,
} from './storageAdapters';

function fakeStore(limit = Infinity) {
  const data = new Map<string, string>();
  const store: SmallValueStore = {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => {
      if (v.length > limit) throw new Error('value too large');
      data.set(k, v);
    },
    remove: async (k) => {
      data.delete(k);
    },
  };
  return { data, store };
}

describe('splitIntoChunks', () => {
  it('reassembles to the original value', () => {
    const value = 'x'.repeat(CHUNK_SIZE * 3 + 7);
    const chunks = splitIntoChunks(value);
    expect(chunks).toHaveLength(4);
    expect(chunks.join('')).toBe(value);
  });

  it('never cuts a surrogate pair in half', () => {
    const value = 'a' + '😀'.repeat(10);
    const chunks = splitIntoChunks(value, 4);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(4);
      const last = c.charCodeAt(c.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
    expect(chunks.join('')).toBe(value);
  });
});

describe('createChunkedStorage', () => {
  it('stores a short value under the key itself', async () => {
    const { data, store } = fakeStore();
    const storage = createChunkedStorage(store);
    await storage.setItem('k', 'short');
    expect(await storage.getItem('k')).toBe('short');
    expect([...data.keys()]).toEqual(['k']);
  });

  it('returns null for a missing key', async () => {
    const { store } = fakeStore();
    expect(await createChunkedStorage(store).getItem('nope')).toBeNull();
  });

  it('splits a long value so that no stored value exceeds the chunk size, and reads it back', async () => {
    const { data, store } = fakeStore(CHUNK_SIZE);
    const storage = createChunkedStorage(store);
    const long = JSON.stringify({ token: 'y'.repeat(CHUNK_SIZE * 2 + 50), name: 'João 😀' });
    await storage.setItem('k', long);
    expect(data.has('k')).toBe(false);
    expect(data.get('k.chunks')).toBe('3');
    expect(await storage.getItem('k')).toBe(long);
  });

  it('removes stale chunks when a long value is replaced by a shorter one', async () => {
    const { data, store } = fakeStore();
    const storage = createChunkedStorage(store);
    await storage.setItem('k', 'z'.repeat(CHUNK_SIZE * 3));
    await storage.setItem('k', 'tiny');
    expect(await storage.getItem('k')).toBe('tiny');
    expect([...data.keys()]).toEqual(['k']);
  });

  it('removes stale chunks when a long value shrinks to fewer chunks', async () => {
    const { data, store } = fakeStore();
    const storage = createChunkedStorage(store);
    await storage.setItem('k', 'z'.repeat(CHUNK_SIZE * 4));
    await storage.setItem('k', 'z'.repeat(CHUNK_SIZE * 2));
    expect(data.has('k.chunk2')).toBe(false);
    expect(data.has('k.chunk3')).toBe(false);
    expect(data.get('k.chunks')).toBe('2');
  });

  it('removeItem clears the value and all its chunks', async () => {
    const { data, store } = fakeStore();
    const storage = createChunkedStorage(store);
    await storage.setItem('k', 'z'.repeat(CHUNK_SIZE * 3));
    await storage.removeItem('k');
    expect(data.size).toBe(0);
    expect(await storage.getItem('k')).toBeNull();
  });

  it('treats a value with a missing chunk as absent instead of returning corrupt data', async () => {
    const { data, store } = fakeStore();
    const storage = createChunkedStorage(store);
    await storage.setItem('k', 'z'.repeat(CHUNK_SIZE * 3));
    data.delete('k.chunk1');
    expect(await storage.getItem('k')).toBeNull();
  });
});

describe('createMemoryStorage', () => {
  it('round-trips and removes', async () => {
    const s = createMemoryStorage();
    await s.setItem('a', '1');
    expect(await s.getItem('a')).toBe('1');
    await s.removeItem('a');
    expect(await s.getItem('a')).toBeNull();
  });
});

describe('createWebStorage', () => {
  it('uses localStorage when available', async () => {
    const ls = new Map<string, string>();
    const s = createWebStorage(() => ({
      getItem: (k) => ls.get(k) ?? null,
      setItem: (k, v) => void ls.set(k, v),
      removeItem: (k) => void ls.delete(k),
    }));
    await s.setItem('a', '1');
    expect(ls.get('a')).toBe('1');
    expect(await s.getItem('a')).toBe('1');
    await s.removeItem('a');
    expect(ls.has('a')).toBe(false);
  });

  it('falls back to memory when there is no window (static export render)', async () => {
    const getter = jest.fn(() => undefined);
    const s = createWebStorage(getter);
    await expect(s.getItem('a')).resolves.toBeNull();
    await s.setItem('a', '1');
    await expect(s.getItem('a')).resolves.toBe('1');
    await s.removeItem('a');
    await expect(s.getItem('a')).resolves.toBeNull();
  });

  it('does not touch storage when created, only when used', () => {
    const getter = jest.fn(() => undefined);
    createWebStorage(getter);
    expect(getter).not.toHaveBeenCalled();
  });

  it('falls back to memory when storage access throws', async () => {
    const s = createWebStorage(() => {
      throw new Error('SecurityError');
    });
    await s.setItem('a', '1');
    await expect(s.getItem('a')).resolves.toBe('1');
  });

  it('falls back to memory when writing throws (quota)', async () => {
    const s = createWebStorage(() => ({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    }));
    await s.setItem('a', '1');
    await expect(s.getItem('a')).resolves.toBe('1');
    await s.removeItem('a');
    await expect(s.getItem('a')).resolves.toBeNull();
  });
});
