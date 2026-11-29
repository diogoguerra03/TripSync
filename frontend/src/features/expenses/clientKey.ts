import * as Crypto from 'expo-crypto';

/**
 * A version 4 UUID from the platform's secure random numbers. Made from `getRandomValues` and not
 * `randomUUID`: in a browser the latter exists only on https and localhost, not on a plain http
 * address of the local network.
 */
export function newClientKey(): string {
  const bytes = Crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
