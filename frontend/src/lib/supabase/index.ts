import { createClient } from '@supabase/supabase-js';

import { authStorage } from './authStorage';
import { readSupabaseConfig } from './config';

// Expo only inlines EXPO_PUBLIC_* variables when they are read as literal `process.env.NAME`.
const config = readSupabaseConfig(
  process.env.EXPO_PUBLIC_SUPABASE_URL,
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
);

/** Browser or React Native runtime (both define `window`). False during the Node static export. */
const hasRuntime = typeof window !== 'undefined';

/**
 * The single Supabase client. Only the publishable key is used here; authorization is enforced by
 * the backend, which validates the access token.
 */
export const supabase = createClient(config.url, config.key, {
  auth: {
    storage: authStorage,
    persistSession: true,
    // No refresh timer while rendering on the server.
    autoRefreshToken: hasRuntime,
    // The app does not use OAuth/magic-link redirects yet.
    detectSessionInUrl: false,
  },
});
