import * as SecureStore from 'expo-secure-store';

import { createChunkedStorage } from './storageAdapters';

/** Native session storage: Keychain (iOS) / Keystore-encrypted SharedPreferences (Android). */
export const authStorage = createChunkedStorage({
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) => SecureStore.setItemAsync(key, value),
  remove: (key) => SecureStore.deleteItemAsync(key),
});
