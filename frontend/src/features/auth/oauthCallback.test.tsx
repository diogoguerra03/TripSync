import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { act, cleanup, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Text } from 'react-native';

import { getMe, setUsername } from '@/api/me';
import { QueryProvider } from '@/api/QueryProvider';
import { clearQueryClient } from '@/api/queryClient';
import { unstable_settings } from '@/app/_layout';
import NotFound from '@/app/+not-found';
import { completeMe } from '@/features/profile/seedCurrentUser';
import { supabase } from '@/lib/supabase';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';

import { AuthProvider, NETWORK_MESSAGE, useAuth } from './AuthProvider';
import { GOOGLE_CANCELLED_MESSAGE, GOOGLE_EXPIRED_MESSAGE } from './oauth';
import { CALLBACK_TIMEOUT_MS, OAuthCallbackScreen } from './OAuthCallbackScreen';
import { RootNavigator } from './RootNavigator';

/**
 * /auth/callback through the REAL router, AuthProvider, QueryProvider and RootNavigator; only
 * supabase.auth and /me are fakes.
 */

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: jest.fn(),
      getSession: jest.fn(),
      exchangeCodeForSession: jest.fn(),
      signOut: jest.fn(),
      startAutoRefresh: jest.fn(),
      stopAutoRefresh: jest.fn(),
    },
  },
}));
jest.mock('@/lib/supabase/oauthSupport', () => ({ canUseOAuthRedirect: jest.fn() }));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/api/me', () => ({ getMe: jest.fn(), setUsername: jest.fn(), updateMe: jest.fn() }));

const auth = supabase.auth as unknown as Record<string, jest.Mock>;
const getMeMock = getMe as jest.Mock;

let emit: (event: string, session: Session | null) => void;
let stored: Session | null;
let client: QueryClient | undefined;
let signOut: () => Promise<void>;

const sessionFor = (id: string) => ({ access_token: 't', user: { id } }) as unknown as Session;

/** The exchange as supabase-js does it: store, notify, resolve. */
const signsIn = (id: string) => async () => {
  stored = sessionFor(id);
  emit('SIGNED_IN', stored);
  return { error: null };
};

function Probe() {
  const current = useQueryClient();
  const value = useAuth();
  useEffect(() => {
    client = current;
    signOut = value.signOut;
  });
  return null;
}
/** How often the callback screen was rendered. */
const callbackRendered = jest.fn();
function CallbackRoute() {
  callbackRendered();
  return <OAuthCallbackScreen />;
}
const stub = (name: string) =>
  function Stub() {
    return <Text>{`screen:${name}`}</Text>;
  };
const slot = () => {
  const { Slot } = jest.requireActual('expo-router');
  return <Slot />;
};

const routes: Parameters<typeof renderRouter>[0] = {
  _layout: {
    unstable_settings,
    default: () => (
      <AuthProvider>
        <QueryProvider>
          <Probe />
          <RootNavigator />
        </QueryProvider>
      </AuthProvider>
    ),
  },
  '(auth)/_layout': slot,
  '(auth)/login': stub('login'),
  '(tabs)/_layout': slot,
  '(tabs)/index': stub('home'),
  'trips/new': stub('new-trip'),
  'invitations/[id]': stub('invitation'),
  'auth/callback': CallbackRoute,
  '+not-found': NotFound,
};

const originalLocation = window.location;
const originalHistory = window.history;
const replaceState = jest.fn();
const define = (name: 'location' | 'history', value: unknown) =>
  Object.defineProperty(window, name, { configurable: true, value });

beforeEach(() => {
  // Not `resetAllMocks`: that would also empty the preset's own native fakes.
  jest.clearAllMocks();
  auth.exchangeCodeForSession.mockReset();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() } as unknown as ReturnType<
      typeof AppState.addEventListener
    >);
  (canUseOAuthRedirect as jest.Mock).mockReturnValue(true);
  define('location', { pathname: '/auth/callback' });
  define('history', { state: null, replaceState });
  stored = null;
  auth.onAuthStateChange.mockImplementation((cb: typeof emit) => {
    emit = cb;
    void Promise.resolve().then(() => cb('INITIAL_SESSION', stored));
    return { data: { subscription: { unsubscribe: jest.fn() } } };
  });
  auth.getSession.mockImplementation(async () => ({ data: { session: stored }, error: null }));
  auth.signOut.mockImplementation(async () => {
    stored = null;
    emit('SIGNED_OUT', null);
    return { error: null };
  });
  getMeMock.mockImplementation(async (_signal: unknown, id: string) => completeMe(id));
});
afterEach(async () => {
  await cleanup();
  if (client) clearQueryClient(client);
});
afterAll(() => {
  define('location', originalLocation);
  define('history', originalHistory);
});

const open = (url: string) => renderRouter(routes, { initialUrl: url });

describe('returning from Google', () => {
  it('exchanges the code once and opens an existing account', async () => {
    auth.exchangeCodeForSession.mockImplementation(signsIn('existing'));
    await open('/auth/callback?code=c-existing');
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(screen).toHavePathname('/');
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('c-existing');
    expect(getMeMock).toHaveBeenCalledWith(expect.anything(), 'existing');
  });

  it('sends a new account through the usual username setup', async () => {
    auth.exchangeCodeForSession.mockImplementation(signsIn('newcomer'));
    getMeMock.mockResolvedValue(completeMe('newcomer', { username: null, usernameRequired: true }));
    (setUsername as jest.Mock).mockResolvedValue(completeMe('newcomer', { username: 'ana' }));
    await open('/auth/callback?code=c-new');
    expect(await screen.findByText('Choose your username')).toBeTruthy();
    expect(screen.queryByText('screen:home')).toBeNull();

    await fireEvent.changeText(screen.getByLabelText('Username'), 'ana');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(screen).toHavePathname('/');
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('shows progress and cleans the code out of the address', async () => {
    auth.exchangeCodeForSession.mockReturnValue(new Promise(() => {}));
    await open('/auth/callback?code=c-slow');
    expect(await screen.findByLabelText('Signing you in')).toBeTruthy();
    // `renderRouter` runs on fake timers.
    await act(async () => jest.advanceTimersByTimeAsync(5));
    expect(replaceState).toHaveBeenCalledWith(null, '', '/auth/callback');
  });

  it('offers the way back when the exchange never answers', async () => {
    auth.exchangeCodeForSession.mockReturnValue(new Promise(() => {}));
    await open('/auth/callback?code=c-hang');
    await act(async () => jest.advanceTimersByTimeAsync(CALLBACK_TIMEOUT_MS));
    expect(screen.getByText(NETWORK_MESSAGE)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to sign in' })).toBeTruthy();
  });

  it('explains a cancellation without exchanging anything, and goes back', async () => {
    await open('/auth/callback?error=access_denied&error_description=User+denied');
    expect(await screen.findByText(GOOGLE_CANCELLED_MESSAGE)).toBeTruthy();
    expect(screen.getByText('Sign-in cancelled')).toBeTruthy();
    expect(screen.queryByText(/denied/i)).toBeNull();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(await screen.findByText('screen:login')).toBeTruthy();
    expect(screen).toHavePathname('/login');
  });

  it('reads an error that arrives in the fragment', async () => {
    await open('/auth/callback#error=access_denied');
    expect(await screen.findByText(GOOGLE_CANCELLED_MESSAGE)).toBeTruthy();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('explains an expired code and signs nobody in', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({
      error: { name: 'AuthApiError', status: 422, code: 'flow_state_expired' },
    });
    await open('/auth/callback?code=c-expired');
    expect(await screen.findByText(GOOGLE_EXPIRED_MESSAGE)).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(getMeMock).not.toHaveBeenCalled();
  });

  it('sends a bare visit to Sign in', async () => {
    await open('/auth/callback');
    expect(await screen.findByText('screen:login')).toBeTruthy();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('never replaces an existing session with a code', async () => {
    stored = sessionFor('already');
    await open('/auth/callback?code=c-other');
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('does not exchange where OAuth is not offered', async () => {
    (canUseOAuthRedirect as jest.Mock).mockReturnValue(false);
    await open('/auth/callback?code=c-native');
    expect(await screen.findByText('screen:login')).toBeTruthy();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it.each(['/', '/invitations/inv1', '/trips/new'])(
    'a signed-out visit to %s never falls back to the callback screen',
    async (url) => {
      await open(url);
      expect(await screen.findByText('screen:login')).toBeTruthy();
      expect(callbackRendered).not.toHaveBeenCalled();
    },
  );

  it('after logout, another account starts with nothing of the first one', async () => {
    auth.exchangeCodeForSession.mockImplementation(signsIn('first'));
    await open('/auth/callback?code=c-first');
    await screen.findByText('screen:home');
    expect(client!.getQueryData(['me', 'first'])).toBeDefined();

    await act(async () => signOut());
    expect(await screen.findByText('screen:login')).toBeTruthy();
    expect(client!.getQueryData(['me', 'first'])).toBeUndefined();

    // The next person signs in with Google in the same tab.
    auth.exchangeCodeForSession.mockImplementation(signsIn('second'));
    await act(async () => router.push('/auth/callback?code=c-second'));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(client!.getQueryData(['me', 'first'])).toBeUndefined();
    expect(client!.getQueryData(['me', 'second'])).toBeDefined();
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(2);
    expect(auth.exchangeCodeForSession).toHaveBeenLastCalledWith('c-second');
  });
});
