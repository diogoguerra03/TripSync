import { oldestFirst, scopeName, type MarkerStorage } from './markerTypes';

/**
 * Web (and default): one localStorage entry per operation, so tabs writing at the same time cannot
 * replace each other's. Unlike the session storage there is no memory fallback: the caller has to
 * know when nothing was kept, and say so.
 */
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

function storage(): Storage {
  // Throws where access is blocked; absent during the static export.
  const found = typeof window === 'undefined' ? undefined : window.localStorage;
  if (!found) throw new Error('No storage.');
  return found;
}

export const markerStorage: MarkerStorage = {
  async list(scope) {
    const store = storage();
    const prefix = `${scopeName(scope)}.`;
    const found = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key?.startsWith(prefix)) continue;
      // An unreadable time still stands for an unresolved operation.
      found.push({
        clientKey: key.slice(prefix.length),
        createdAt: Number(store.getItem(key)) || 0,
      });
    }
    return found.sort(oldestFirst);
  },

  async add(scope, { clientKey, createdAt }) {
    storage().setItem(`${scopeName(scope)}.${clientKey}`, String(createdAt));
    changed();
  },

  async remove(scope, clientKey) {
    storage().removeItem(`${scopeName(scope)}.${clientKey}`);
    changed();
  },

  subscribe(listener) {
    listeners.add(listener);
    const elsewhere = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith('tripsync.pending.')) listener();
    };
    const target = typeof window === 'undefined' ? undefined : window;
    target?.addEventListener?.('storage', elsewhere);
    return () => {
      listeners.delete(listener);
      target?.removeEventListener?.('storage', elsewhere);
    };
  },
};
