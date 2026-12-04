import { Platform } from 'react-native';

/**
 * Whether this runtime can sign in through a redirect with PKCE: a browser in a secure context
 * (https, or http://localhost) with WebCrypto and a localStorage that takes writes. Without
 * `crypto.subtle` supabase-js would silently fall back to a plain code challenge, and without
 * storage the verifier would be lost while away at Google, so OAuth is not offered then. Native apps
 * are not supported yet (see README, "Google sign-in").
 */
export function canUseOAuthRedirect(): boolean {
  return (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    window.isSecureContext !== false &&
    typeof globalThis.crypto?.subtle !== 'undefined' &&
    typeof TextEncoder !== 'undefined' &&
    canPersist()
  );
}

const PROBE_KEY = 'tripsync.storage-probe';

function canPersist(): boolean {
  try {
    window.localStorage.setItem(PROBE_KEY, '1');
    window.localStorage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}
