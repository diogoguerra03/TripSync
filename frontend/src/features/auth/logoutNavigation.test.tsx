import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';

import AuthGroupLayout, { unstable_settings } from '@/app/(auth)/_layout';
import NotFound from '@/app/+not-found';

import { createQueryClient } from '@/api/queryClient';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { RootNavigator } from './RootNavigator';

/**
 * Real expo-router (no mock of Stack or Stack.Protected): signing out must always end on the Sign
 * in screen, even though "check-email" sorts before "login" inside the (auth) group.
 */

type Status = 'loading' | 'signedIn' | 'signedOut';
let mockStatus: Status = 'signedIn';
const mockSubscribers = new Set<() => void>();
function setStatus(next: Status) {
  mockStatus = next;
  mockSubscribers.forEach((cb) => cb());
}

jest.mock('./AuthProvider', () => {
  const { useSyncExternalStore: useStore } = jest.requireActual('react');
  return {
    useAuth: () => {
      const status = useStore(
        (cb: () => void) => {
          mockSubscribers.add(cb);
          return () => mockSubscribers.delete(cb);
        },
        () => mockStatus,
      );
      return { status, user: status === 'signedIn' ? { id: 'user-1' } : null, signOut: jest.fn() };
    },
  };
});
// The shared setup stubs this package for component tests; the router needs the full mock.
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

function screenText(name: string) {
  function Stub() {
    return <Text>{`screen:${name}`}</Text>;
  }
  return Stub;
}
const layoutAndScreens = {
  _layout: () => (
    <QueryClientProvider client={client}>
      <RootNavigator />
    </QueryClientProvider>
  ),
  '(auth)/_layout': AuthGroupLayout,
  '(auth)/check-email': screenText('check-email'),
  '(auth)/login': screenText('login'),
  '(auth)/register': screenText('register'),
  '(tabs)/_layout': () => {
    // Plain stand-in for the tab navigator; the guard under test is the root one.
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(tabs)/index': screenText('home'),
  '(tabs)/profile': screenText('profile'),
};
// +not-found is part of the app: a URL that the guard makes unavailable (the profile after
// sign-out) is redirected from there, exactly as in the running app.
const appRoutes = { ...layoutAndScreens, '+not-found': NotFound };

let client: QueryClient;
beforeEach(() => {
  client = createQueryClient();
  seedCurrentUsers(client); // the account is complete: the username gate is open
  setStatus('signedIn');
});

it('the auth group opens on Sign in rather than its alphabetically first screen', () => {
  expect(unstable_settings.initialRouteName).toBe('login');
});

describe('navigation around sign-out', () => {
  it('lands on the Sign in screen after signing out from the profile tab', async () => {
    await renderRouter(appRoutes, { initialUrl: '/profile' });
    expect(screen.getByText('screen:profile')).toBeTruthy();

    await act(async () => setStatus('signedOut'));
    expect(screen.getByText('screen:login')).toBeTruthy();
    expect(screen.queryByText('screen:check-email')).toBeNull();
    expect(screen).toHavePathname('/login');
  });

  it('lands on the Sign in screen after signing out from the home tab', async () => {
    await renderRouter(appRoutes, { initialUrl: '/' });
    await act(async () => setStatus('signedOut'));
    expect(screen.getByText('screen:login')).toBeTruthy();
    expect(screen).toHavePathname('/login');
  });

  it.each(['/', '/profile', '/check-email', '/no-such-page'])(
    'a signed-out deep link to %s ends on the Sign in screen unless it is an auth route',
    async (url) => {
      setStatus('signedOut');
      await renderRouter(appRoutes, { initialUrl: url });
      const expected = url === '/check-email' ? 'check-email' : 'login';
      expect(screen.getByText(`screen:${expected}`)).toBeTruthy();
    },
  );

  it('a signed-out deep link to /register opens registration', async () => {
    setStatus('signedOut');
    await renderRouter(appRoutes, { initialUrl: '/register' });
    expect(screen.getByText('screen:register')).toBeTruthy();
  });

  it('a signed-in deep link to /login is sent home', async () => {
    await renderRouter(appRoutes, { initialUrl: '/login' });
    expect(screen.getByText('screen:home')).toBeTruthy();
  });
});
