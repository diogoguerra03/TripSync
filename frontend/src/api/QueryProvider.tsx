import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { useAuth } from '@/features/auth/AuthProvider';
import { useCurrentUser } from '@/features/profile/useCurrentUser';

import { clearQueryClient, createQueryClient } from './queryClient';

/**
 * Server state must never outlive the user it belongs to. Whenever the signed-in user changes
 * (sign-out, or another account signing in on the same device) everything cached is dropped, and
 * running requests are cancelled. Query keys also contain the user id (see `tripKeys`), so even
 * before this effect runs a new user could not read the previous user's entries.
 */
function CacheIsolation({ client }: { client: QueryClient }) {
  const { status, user } = useAuth();
  const userId = user?.id ?? null;
  const previous = useRef<{ userId: string | null; status: string }>({ userId, status });

  useEffect(() => {
    const before = previous.current;
    previous.current = { userId, status };
    // 'loading' and 'unavailable' keep the same stored session: not a reason to forget anything.
    if (before.userId !== userId || status === 'signedOut') {
      clearQueryClient(client);
    }
  }, [client, status, userId]);

  return null;
}

/**
 * The backend creates the profile on the first authenticated call to /me. Observing the shared
 * current-user query from here makes that call once per sign-in, so the profile exists before any
 * other feature needs it, and every later reader of `useCurrentUser` shares the same entry. A failure
 * is not fatal here: it stays a query error that the readers (Profile) retry.
 */
function ObserveCurrentUser() {
  useCurrentUser();
  return null;
}

/** Only while somebody is signed in: nothing is requested, and no empty entry is created, otherwise. */
function CurrentUserProvisioning() {
  const { user } = useAuth();
  // Keyed by the user id: another account gets a fresh observer, never a carried-over one.
  return user ? <ObserveCurrentUser key={user.id} /> : null;
}

/** Native apps have no window focus: treat "app became active" as focus so data refreshes. */
function useAppStateFocus() {
  useEffect(() => {
    if (Platform.OS === 'web') return; // the browser's visibilitychange is used by default
    focusManager.setEventListener((handleFocus) => {
      const sub = AppState.addEventListener('change', (state) => handleFocus(state === 'active'));
      return () => sub.remove();
    });
  }, []);
}

/** Mounted inside `AuthProvider`: it needs to know who is signed in. */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => createQueryClient());
  useAppStateFocus();
  return (
    <QueryClientProvider client={client}>
      <CacheIsolation client={client} />
      <CurrentUserProvisioning />
      {children}
    </QueryClientProvider>
  );
}
