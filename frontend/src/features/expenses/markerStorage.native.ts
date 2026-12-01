import * as SecureStore from 'expo-secure-store';

import { oldestFirst, scopeName, type Marker, type MarkerStorage } from './markerTypes';

/**
 * Native: SecureStore cannot list its keys, so the markers of one scope share an entry. There is one
 * process and no tabs; changes are made one after another so that none is lost. Creations of a kind
 * wait while one is unresolved, so an entry holds very few.
 */
const listeners = new Set<() => void>();
let queue: Promise<unknown> = Promise.resolve();

async function read(name: string): Promise<Marker[]> {
  const text = await SecureStore.getItemAsync(name);
  if (text === null || text === undefined) return [];
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value)) throw new Error('Unreadable markers.');
  return value as Marker[];
}

function change(name: string, next: (markers: Marker[]) => Marker[]): Promise<void> {
  const done = queue.then(async () => {
    const markers = next(await read(name));
    if (markers.length) await SecureStore.setItemAsync(name, JSON.stringify(markers));
    else await SecureStore.deleteItemAsync(name);
    listeners.forEach((listener) => listener());
  });
  queue = done.catch(() => undefined);
  return done;
}

export const markerStorage: MarkerStorage = {
  list: async (scope) => (await queue.then(() => read(scopeName(scope)))).sort(oldestFirst),
  add: (scope, marker) =>
    change(scopeName(scope), (markers) => [
      ...markers.filter((m) => m.clientKey !== marker.clientKey),
      marker,
    ]),
  remove: (scope, clientKey) =>
    change(scopeName(scope), (markers) => markers.filter((m) => m.clientKey !== clientKey)),
  subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
