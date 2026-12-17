import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { readSupabaseConfig } from './config';
import { createMemoryStorage } from './storageAdapters';

/**
 * A throwaway client used only to ask Supabase whether an email and password are right (the "current
 * password" of Change password). It keeps its session in memory only, never refreshes it, never reads
 * the address and never touches the app's own session or storage, so checking a password cannot sign
 * anybody in or out of the app. Created on first use.
 */
let client: SupabaseClient | null = null;

export function verifyClient(): SupabaseClient {
  if (client) return client;
  const config = readSupabaseConfig(
    process.env.EXPO_PUBLIC_SUPABASE_URL,
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  );
  client = createClient(config.url, config.key, {
    auth: {
      storage: createMemoryStorage(),
      storageKey: 'tripsync-verify',
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return client;
}
