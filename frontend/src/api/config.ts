/**
 * Resolves the backend base URL from `EXPO_PUBLIC_API_URL` (read at build time, like every public variable).
 *
 * In a production build the variable is mandatory and must be a plain https origin: a missing, malformed or insecure
 * value throws instead of quietly pointing the app at localhost. The message names the variable and never repeats its
 * value. Only development and tests pass a `devFallback` (the local backend) for an unset variable; the production call
 * site passes none, so the literal does not even reach a production bundle.
 */
export function resolveApiUrl(
  raw: string | undefined,
  production: boolean,
  devFallback?: string,
): string {
  const value = raw?.trim() ?? '';
  if (!value) {
    if (production || devFallback === undefined) {
      throw new Error(
        'EXPO_PUBLIC_API_URL is not set: a production build needs the https URL of the backend API.',
      );
    }
    return devFallback;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('EXPO_PUBLIC_API_URL is not a valid URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('EXPO_PUBLIC_API_URL must be an http(s) URL.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(
      'EXPO_PUBLIC_API_URL must not contain credentials, a query string or a fragment.',
    );
  }
  if (production) {
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:') {
      throw new Error('EXPO_PUBLIC_API_URL must use https in a production build.');
    }
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      /^(127\.|0\.0\.0\.0$|\[?::1\]?$)/.test(host)
    ) {
      throw new Error('EXPO_PUBLIC_API_URL must not point at localhost in a production build.');
    }
  }
  return value.replace(/\/+$/, '');
}

// Expo inlines `process.env.EXPO_PUBLIC_*` and NODE_ENV only when they are read as literals.
const PRODUCTION = process.env.NODE_ENV === 'production';
const API_URL = resolveApiUrl(
  process.env.EXPO_PUBLIC_API_URL,
  PRODUCTION,
  PRODUCTION ? undefined : 'http://localhost:8080',
);
export const API_BASE = `${API_URL}/api/v1`;
