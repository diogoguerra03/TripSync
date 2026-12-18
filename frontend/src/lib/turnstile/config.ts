/**
 * Cloudflare Turnstile in the app (see docs/TURNSTILE.md).
 *
 * Two PUBLIC build-time variables (EXPO_PUBLIC_* is embedded in the bundle, so changing either needs a new
 * frontend build):
 *   EXPO_PUBLIC_TURNSTILE_ENABLED   "true" turns the challenge on. Anything else (unset, "false") leaves it off.
 *   EXPO_PUBLIC_TURNSTILE_SITE_KEY  the public site key. Its mere presence does NOT turn anything on.
 *
 * This switch only decides whether THIS client asks for and sends a token. It is not a security boundary: the
 * check that matters is the one Supabase makes on its own endpoints once CAPTCHA protection is enabled there.
 * Enabled without a usable site key is "misconfigured": the forms say so and refuse to submit, they never
 * quietly go on without a token.
 */
export type TurnstileConfig =
  { mode: 'off' } | { mode: 'on'; siteKey: string } | { mode: 'misconfigured' };

/** A site key is 20 to 60 URL-safe characters. A longer 0x... value is a secret key and is refused. */
const SITE_KEY = /^[0-9A-Za-z_-]{16,60}$/;

export function readTurnstileConfig(
  enabled: string | undefined,
  siteKey: string | undefined,
): TurnstileConfig {
  if ((enabled ?? '').trim().toLowerCase() !== 'true') return { mode: 'off' };
  const key = (siteKey ?? '').trim();
  if (!SITE_KEY.test(key) || /^0x4[0-9A-Za-z_-]{32,}$/.test(key)) return { mode: 'misconfigured' };
  return { mode: 'on', siteKey: key };
}

/** Read from the literal `process.env.EXPO_PUBLIC_*` expressions, which is what Expo inlines at build time. */
export function turnstileConfig(): TurnstileConfig {
  return readTurnstileConfig(
    process.env.EXPO_PUBLIC_TURNSTILE_ENABLED,
    process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY,
  );
}
