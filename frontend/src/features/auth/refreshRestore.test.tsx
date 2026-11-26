import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Text } from 'react-native';

import { ApiError } from '@/api/client';
import { getMe, setUsername, type Me } from '@/api/me';
import { QueryProvider } from '@/api/QueryProvider';
import { clearQueryClient } from '@/api/queryClient';
import { unstable_settings } from '@/app/_layout';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import NotFound from '@/app/+not-found';
import { completeMe } from '@/features/profile/seedCurrentUser';

import { RootNavigator } from './RootNavigator';

/**
 * A browser refresh (or a link opened in a new tab) through the REAL router, root layout settings,
 * trip stack, RootNavigator and QueryProvider: the app starts at a URL with the session not read
 * yet and `/me` not answered, which is the order things happen in a browser. The URL asked for must
 * still be there once the account is known to be complete, and nothing protected may show before.
 */

type Status = 'loading' | 'unavailable' | 'signedIn' | 'signedOut';
let mockAuth: { status: Status; userId: string | null } = { status: 'loading', userId: null };
const mockSubscribers = new Set<() => void>();
function setAuth(status: Status, userId: string | null) {
  mockAuth = { status, userId };
  mockSubscribers.forEach((cb) => cb());
}
const mockSignOut = jest.fn();
jest.mock('./AuthProvider', () => {
  const { useSyncExternalStore: useStore } = jest.requireActual('react');
  return {
    useAuth: () => {
      const auth = useStore(
        (cb: () => void) => {
          mockSubscribers.add(cb);
          return () => mockSubscribers.delete(cb);
        },
        () => mockAuth,
      );
      return {
        status: auth.status,
        user: auth.userId ? { id: auth.userId } : null,
        signOut: mockSignOut,
        retrySession: jest.fn(),
      };
    },
  };
});
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/me', () => ({ getMe: jest.fn(), setUsername: jest.fn(), updateMe: jest.fn() }));

const getMeMock = getMe as jest.Mock;
const setUsernameMock = setUsername as jest.Mock;

let client!: QueryClient;
function Probe() {
  const current = useQueryClient();
  useEffect(() => {
    client = current;
  }, [current]);
  return null;
}

/** Every mount of a protected screen is recorded, to show none happens before the gate opens. */
let mounted: string[] = [];
const stub = (name: string) =>
  function Stub() {
    useEffect(() => {
      mounted.push(name);
    }, []);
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
      <QueryProvider>
        <Probe />
        <RootNavigator />
      </QueryProvider>
    ),
  },
  '(auth)/_layout': slot,
  '(auth)/login': stub('login'),
  '(tabs)/_layout': slot,
  '(tabs)/index': stub('home'),
  '(tabs)/profile': stub('profile'),
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': stub('trip'),
  '(tabs)/trips/[id]/edit': stub('edit'),
  '(tabs)/trips/[id]/invite': stub('invite'),
  '(tabs)/trips/[id]/activities/new': stub('new-activity'),
  '(tabs)/trips/[id]/activities/[activityId]': stub('edit-activity'),
  'trips/new': stub('new-trip'),
  'invitations/[id]': stub('invitation'),
  '+not-found': NotFound,
};

const pending = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  getMeMock.mockReset();
  setUsernameMock.mockReset();
  mockSignOut.mockReset().mockImplementation(async () => setAuth('signedOut', null));
  mounted = [];
  setAuth('loading', null);
});
afterEach(async () => {
  await cleanup();
  if (client) clearQueryClient(client);
});

/** Opens `url` the way a reload does: session still loading, then restored, `/me` not answered. */
async function reload(url: string) {
  const me = pending<Me>();
  getMeMock.mockReturnValue(me.promise);
  await renderRouter(routes, { initialUrl: url });
  await act(async () => setAuth('signedIn', 'u1'));
  return me;
}

const DAY = '/trips/abc?section=itinerary&day=2027-03-12';

describe('refreshing an address while signed in', () => {
  it.each([
    ['/trips/abc', 'trip'],
    [DAY, 'trip'],
    ['/trips/abc/edit', 'edit'],
    ['/trips/abc/invite', 'invite'],
    ['/trips/abc/activities/new?date=2027-03-12&day=2027-03-12', 'new-activity'],
    ['/trips/abc/activities/xyz?day=2027-03-12', 'edit-activity'],
    ['/profile', 'profile'],
    ['/trips/new', 'new-trip'],
    ['/invitations/inv1', 'invitation'],
    ['/', 'home'],
  ])('stays on %s', async (url, screenName) => {
    const me = await reload(url);
    // Nothing of the app exists while the account is unknown.
    expect(screen.queryByText(/^screen:/)).toBeNull();
    expect(mounted).toEqual([]);
    expect(screen.getByLabelText('Loading')).toBeTruthy();

    await act(async () => me.resolve(completeMe('u1')));
    expect(
      await screen.findByText(`screen:${screenName}`, { includeHiddenElements: true }),
    ).toBeTruthy();
    expect(screen).toHavePathnameWithParams(url);
    // A dialog comes back over the page it belongs to.
    const under = /^\/trips\/abc\//.test(url)
      ? 'trip'
      : url === '/trips/new' || url.startsWith('/invitations/')
        ? 'home'
        : null;
    if (under) {
      expect(screen.getByText(`screen:${under}`, { includeHiddenElements: true })).toBeTruthy();
    }
  });

  it('keeps the address through a failed /me and Try again', async () => {
    const me = await reload(DAY);
    await act(async () => me.reject(new ApiError('http', 500, 'boom')));
    expect(await screen.findByText('Could not load your account')).toBeTruthy();
    expect(mounted).toEqual([]);

    getMeMock.mockResolvedValue(completeMe('u1'));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('screen:trip')).toBeTruthy();
    expect(screen).toHavePathnameWithParams(DAY);
  });

  it('keeps the address while a username is chosen, showing nothing protected before', async () => {
    const me = await reload(DAY);
    await act(async () => me.resolve(completeMe('u1', { username: null, usernameRequired: true })));
    expect(await screen.findByText('Choose your username')).toBeTruthy();
    expect(mounted).toEqual([]);

    setUsernameMock.mockResolvedValue(completeMe('u1', { username: 'ana' }));
    await fireEvent.changeText(screen.getByLabelText('Username'), 'ana');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('screen:trip')).toBeTruthy();
    expect(screen).toHavePathnameWithParams(DAY);
  });

  it('keeps the address after an offline start recovers', async () => {
    getMeMock.mockResolvedValue(completeMe('u1'));
    await renderRouter(routes, { initialUrl: DAY });
    await act(async () => setAuth('unavailable', null));
    expect(screen.getByText("Can't reach TripSync")).toBeTruthy();
    expect(mounted).toEqual([]);
    await act(async () => setAuth('signedIn', 'u1'));
    expect(await screen.findByText('screen:trip')).toBeTruthy();
    expect(screen).toHavePathnameWithParams(DAY);
  });
});

describe('restoring an address gives no access', () => {
  it('a signed-out visitor of a trip address gets Sign in, and no /me request', async () => {
    await renderRouter(routes, { initialUrl: DAY });
    await act(async () => setAuth('signedOut', null));
    expect(await screen.findByText('screen:login')).toBeTruthy();
    expect(mounted).toEqual(['login']);
    expect(getMeMock).not.toHaveBeenCalled();
  });

  it('logging out from the account gate goes to Sign in', async () => {
    const me = await reload(DAY);
    await act(async () => me.reject(new ApiError('http', 500, 'boom')));
    await fireEvent.press(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByText('screen:login')).toBeTruthy();
    expect(mounted).toEqual(['login']);
  });

  it('another account signing in after the app was open does not inherit the address', async () => {
    getMeMock.mockImplementation(async (_s: unknown, id: string) => completeMe(id));
    await renderRouter(routes, { initialUrl: DAY });
    await act(async () => setAuth('signedIn', 'u1'));
    await screen.findByText('screen:trip');

    await act(async () => setAuth('signedOut', null));
    expect(await screen.findByText('screen:login')).toBeTruthy();
    await act(async () => setAuth('signedIn', 'u2'));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(screen).toHavePathname('/');
    expect(screen.queryByText('screen:trip', { includeHiddenElements: true })).toBeNull();
  });

  it('closes the app and drops the address when the account changes under it', async () => {
    getMeMock.mockImplementation(async (_s: unknown, id: string) => completeMe(id));
    await renderRouter(routes, { initialUrl: DAY });
    await act(async () => setAuth('signedIn', 'u1'));
    await screen.findByText('screen:trip');

    await act(async () => setAuth('signedIn', 'u2'));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(screen).toHavePathname('/');
    expect(screen.queryByText('screen:trip', { includeHiddenElements: true })).toBeNull();
  });

  it('an account that replaces another before the app ever opened gets the address, after its own check', async () => {
    const first = pending<Me>();
    const second = pending<Me>();
    getMeMock.mockImplementation((_s: unknown, id: string) =>
      id === 'u1' ? first.promise : second.promise,
    );
    await renderRouter(routes, { initialUrl: DAY });
    await act(async () => setAuth('signedIn', 'u1'));
    await act(async () => setAuth('signedIn', 'u2'));
    await act(async () => first.resolve(completeMe('u1')));
    expect(mounted).toEqual([]);

    // The address is only an address: what it shows is read as u2, and the server decides.
    await act(async () => second.resolve(completeMe('u2')));
    expect(await screen.findByText('screen:trip')).toBeTruthy();
  });

  it('a link opened while the account loads waits for it, behind the same gate', async () => {
    const me = await reload('/profile');
    const first = client;
    // What an incoming link dispatches.
    await act(async () => router.navigate('/trips/abc'));
    expect(mounted).toEqual([]);
    expect(client).toBe(first);

    await act(async () => me.resolve(completeMe('u1')));
    expect(await screen.findByText('screen:trip')).toBeTruthy();
    expect(getMeMock).toHaveBeenCalledTimes(1);
  });

  it('signing in after a signed-out visit of a trip address opens My Trips, not that trip', async () => {
    getMeMock.mockImplementation(async (_s: unknown, id: string) => completeMe(id));
    await renderRouter(routes, { initialUrl: DAY });
    await act(async () => setAuth('signedOut', null));
    await screen.findByText('screen:login');

    await act(async () => setAuth('signedIn', 'u1'));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(screen).toHavePathname('/');
    expect(mounted).not.toContain('trip');
  });

  it('a signed-in visit of /login ends on My Trips', async () => {
    const me = await reload('/login');
    await act(async () => me.resolve(completeMe('u1')));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(mounted).not.toContain('login');
  });

  it('the former account-setup address opens nothing of its own', async () => {
    const me = await reload('/account-setup');
    await act(async () => me.resolve(completeMe('u1')));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(screen.queryByText('Choose your username')).toBeNull();
  });
});
