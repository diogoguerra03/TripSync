export type SupabaseConfig = { url: string; key: string };

const PLACEHOLDER = /^(your_|<|changeme|sb_publishable\.\.\.$)/i;

/**
 * Validates the public Supabase settings. The error never includes the values themselves, only the
 * variable names, so it is safe to show in a dev overlay or log.
 */
export function readSupabaseConfig(
  url: string | undefined,
  key: string | undefined,
): SupabaseConfig {
  const problems: string[] = [];

  const cleanUrl = url?.trim() ?? '';
  if (!cleanUrl || PLACEHOLDER.test(cleanUrl)) {
    problems.push('EXPO_PUBLIC_SUPABASE_URL is missing or still a placeholder');
  } else {
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('protocol');
    } catch {
      problems.push('EXPO_PUBLIC_SUPABASE_URL is not a valid http(s) URL');
    }
  }

  const cleanKey = key?.trim() ?? '';
  if (!cleanKey || PLACEHOLDER.test(cleanKey)) {
    problems.push('EXPO_PUBLIC_SUPABASE_ANON_KEY is missing or still a placeholder');
  }

  if (problems.length > 0) {
    throw new Error(
      `Supabase is not configured: ${problems.join('; ')}. ` +
        'Copy frontend/.env.example to frontend/.env, set the project URL and publishable key, ' +
        'then restart the dev server.',
    );
  }
  return { url: cleanUrl, key: cleanKey };
}
