import { createWebStorage } from './storageAdapters';

/**
 * Web (and default) session storage: localStorage, resolved lazily so importing this module on the
 * server (static export) never touches `window`. Native uses `authStorage.native.ts`.
 */
export const authStorage = createWebStorage(() =>
  typeof window === 'undefined' ? undefined : window.localStorage,
);
