/** OpenFreeMap's Positron: public, keyless, and with no guaranteed uptime. */
export const DEFAULT_MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

/**
 * The map style. `EXPO_PUBLIC_MAP_STYLE_URL` (read at build time, like every public variable, so it
 * must never carry a secret) replaces it; anything but an https address is ignored.
 */
export function mapStyleUrl(configured = process.env.EXPO_PUBLIC_MAP_STYLE_URL): string {
  return configured && /^https:\/\//.test(configured) ? configured : DEFAULT_MAP_STYLE_URL;
}
