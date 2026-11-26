import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Text } from 'react-native';

import { ApiError } from '@/api/client';
import { getMe, setUsername, type Me } from '@/api/me';
import { QueryProvider } from '@/api/QueryProvider';
import { clearQueryClient } from '@/api/queryClient';
import NotFound from '@/app/+not-found';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { completeMe } from '@/features/profile/seedCurrentUser';

/**
 * The username gate through the REAL router, RootNavigator, QueryProvider (cache isolation and the
 * provisioning observer) and setup screen. Only the network (`@/api/me`) and the auth provider's
 * state are replaced; the gate itself is not mocked.
 */

type Status = 'loading' | 'signedIn' | 'signedOut';
let mockAuth: { status: Status; userId: string | null } = { status: 'signedIn', userId: 'u1' };
const mockSubscribers = new Set<() => void>();
const mockSignOut = jest.fn();
function setAuth(status: Status, userId: string | null) {
  mockAuth = { status, userId };
  mockSubscribers.forEach((cb) => cb());
}

jest.mock('@/features/auth/AuthProvider', () => {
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

const stub = (name: string) =>
  function Stub() {
    return <Text>{`screen:${name}`}</Text>;
  };
const routes = {
  _layout: () => (
    <QueryProvider>
      <Probe />
      <RootNavigator />
    </QueryProvider>
  ),
  '(auth)/_layout': () => {
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(auth)/login': stub('login'),
  '(tabs)/_layout': () => {
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(tabs)/index': stub('home'),
  '(tabs)/profile': stub('profile'),
  'trips/new': stub('new-trip'),
  // As in the app: a URL the guard makes unavailable (the login after sign-in) is redirected from here.
  '+not-found': NotFound,
};

const required = (id: string): Me => completeMe(id, { username: null, usernameRequired: true });
const complete = (id: string): Me => completeMe(id);
const pending = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const isGated = () => screen.queryByText('Choose your username') !== null;
const appVisible = () => screen.queryByText('screen:home') !== null;

beforeEach(() => {
  jest.clearAllMocks();
  getMeMock.mockReset();
  setUsernameMock.mockReset();
  mockSignOut.mockReset().mockImplementation(async () => setAuth('signedOut', null));
  setAuth('signedIn', 'u1');
});
afterEach(async () => {
  await cleanup();
  if (client) clearQueryClient(client);
});

const typeAndSubmit = async (value: string) => {
  await fireEvent.changeText(await screen.findByLabelText('Username'), value);
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
};

describe('not signed in', () => {
  it('is never gated and never requests /me', async () => {
    setAuth('signedOut', null);
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('screen:login')).toBeTruthy();
    expect(getMeMock).not.toHaveBeenCalled();
    expect(isGated()).toBe(false);
  });
});

describe('/me loading and failure (fail closed)', () => {
  it('renders no app content while /me is loading', async () => {
    const answer = pending<Me>();
    getMeMock.mockReturnValue(answer.promise);
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(appVisible()).toBe(false);
    expect(isGated()).toBe(false);

    await act(async () => answer.resolve(complete('u1')));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(screen.queryByLabelText('Loading')).toBeNull();
  });

  it('a failed /me keeps the app closed, offers retry and recovers', async () => {
    getMeMock.mockRejectedValueOnce(new ApiError('http', 500, 'boom'));
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Could not load your account')).toBeTruthy();
    expect(appVisible()).toBe(false);
    expect(isGated()).toBe(false);

    getMeMock.mockResolvedValue(complete('u1'));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('screen:home')).toBeTruthy();
  });

  it('a persistent failure stays closed (also for a deep link) and can sign out', async () => {
    getMeMock.mockRejectedValue(new ApiError('http', 500, 'boom'));
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(await screen.findByText('Could not load your account')).toBeTruthy();
    expect(screen.queryByText('screen:profile')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Could not load your account')).toBeTruthy();
    expect(screen.queryByText('screen:profile')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Log out' }));
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('screen:login')).toBeTruthy();
  });

  it('while loading, Log out is available (a request that never answers cannot trap the user)', async () => {
    getMeMock.mockReturnValue(pending<Me>().promise);
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByText('screen:login')).toBeTruthy();
  });

  it('there is no automatic retry loop after the failure is shown', async () => {
    getMeMock.mockRejectedValue(new ApiError('http', 500, 'boom'));
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Could not load your account');
    const calls = getMeMock.mock.calls.length;
    for (let i = 0; i < 5; i++) await act(async () => {});
    expect(getMeMock).toHaveBeenCalledTimes(calls);
  });
});

describe('username required', () => {
  it('shows the setup instead of the app, whatever route was opened', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    for (const url of ['/', '/profile', '/trips/new']) {
      await renderRouter(routes, { initialUrl: url });
      expect(await screen.findByText('Choose your username')).toBeTruthy();
      expect(screen.queryByText(/^screen:/)).toBeNull();
      await cleanup();
      clearQueryClient(client);
    }
  });

  it('navigation cannot reach the app while the username is missing', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Choose your username');
    const firstClient = client;

    // What can happen from outside while gated: an incoming link (NAVIGATE) and Back.
    await act(async () => router.navigate('/profile'));
    await act(async () => router.navigate('/trips/new'));
    await act(async () => {
      if (router.canGoBack()) router.back();
    });
    expect(await screen.findByText('Choose your username')).toBeTruthy();
    expect(screen.queryByText(/^screen:/)).toBeNull();
    // Navigating while gated neither rebuilds the providers nor asks the server again.
    expect(client).toBe(firstClient);
    expect(getMeMock).toHaveBeenCalledTimes(1);

    // Nothing in the app can push or replace here (it shows no links). Expo Router would rebuild
    // the root layout for them, so only this is promised: they open nothing.
    await act(async () => router.push('/profile'));
    await act(async () => router.replace('/'));
    expect(await screen.findByText('Choose your username')).toBeTruthy();
    expect(screen.queryByText(/^screen:/)).toBeNull();
  });

  it('an explicit usernameRequired=false opens the app', async () => {
    getMeMock.mockResolvedValue(complete('u1'));
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(isGated()).toBe(false);
  });

  it('a response without a clear "false" is treated as required (fail closed)', async () => {
    getMeMock.mockResolvedValue({ ...complete('u1'), usernameRequired: undefined });
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Choose your username')).toBeTruthy();
    expect(appVisible()).toBe(false);
  });

  it('log out from the setup returns to the signed-out flow', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Choose your username');
    await fireEvent.press(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByText('screen:login')).toBeTruthy();
    expect(isGated()).toBe(false);
  });
});

describe('claiming the username', () => {
  it('sends PUT for this user, writes the answer into [me, id] without another GET and opens the app', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    setUsernameMock.mockResolvedValue(completeMe('u1', { username: 'ana.s' }));
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('  Ana.S ');

    expect(await screen.findByText('screen:home')).toBeTruthy();
    // Trimmed locally for the field only; the server canonicalises. Bound to the signed-in user.
    expect(setUsernameMock).toHaveBeenCalledWith('Ana.S', undefined, 'u1');
    expect(client.getQueryData(['me', 'u1'])).toMatchObject({
      username: 'ana.s',
      usernameRequired: false,
    });
    expect(getMeMock).toHaveBeenCalledTimes(1);
    expect(isGated()).toBe(false);
  });

  it('an empty input is refused locally and sends nothing', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('   ');
    expect(screen.getByText('Enter a username.')).toBeTruthy();
    expect(setUsernameMock).not.toHaveBeenCalled();
  });

  it('a leading @ is not stripped locally (the server decides)', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    setUsernameMock.mockRejectedValue(
      new ApiError('http', 400, 'Validation failed.', {
        fieldErrors: [
          { field: 'username', message: "may only contain the letters a-z, digits, '.' and '_'" },
        ],
      }),
    );
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('@ana');
    expect(setUsernameMock.mock.calls[0][0]).toBe('@ana');
    expect(await screen.findByText(/^Username may only contain/)).toBeTruthy();
    expect(screen.queryByText(/@ana/)).toBeNull();
  });

  it('shows the 400 field message safely and stays gated', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    setUsernameMock.mockRejectedValue(
      new ApiError('http', 400, 'Validation failed.', {
        detail: 'Validation failed.',
        fieldErrors: [{ field: 'username', message: 'must be 3 to 30 characters long' }],
      }),
    );
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('ab');
    expect(await screen.findByText('Username must be 3 to 30 characters long.')).toBeTruthy();
    expect(isGated()).toBe(true);
  });

  it('taken and reserved read the same neutral way', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    setUsernameMock.mockRejectedValue(
      new ApiError('http', 409, 'Conflict', { code: 'username_unavailable' }),
    );
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('admin');
    expect(await screen.findByText("That username isn't available.")).toBeTruthy();
    expect(screen.queryByText(/admin/)).toBeNull();
    expect(isGated()).toBe(true);
  });

  it.each([
    [
      'username_state_changed',
      409,
      'Your account changed while this was being saved. Please try again.',
    ],
    [
      'username_change_cooldown',
      409,
      "Your username can't be set right now. Please try again later.",
    ],
  ])('maps the 409 code %s', async (code, status, message) => {
    getMeMock.mockResolvedValue(required('u1'));
    setUsernameMock.mockRejectedValue(new ApiError('http', status, 'Conflict', { code }));
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('ana');
    expect(await screen.findByText(message)).toBeTruthy();
    expect(isGated()).toBe(true);
  });

  it.each([
    [
      'throttled with Retry-After',
      new ApiError('http', 429, 'x', { retryAfterSeconds: 30 }),
      /Try again in/,
    ],
    ['throttled', new ApiError('http', 429, 'x'), /Too many attempts/],
    ['email not verified', new ApiError('http', 403, 'x'), /couldn't verify your email/],
    ['offline', new ApiError('network', 0, 'x'), /Could not reach the server/],
    ['server error', new ApiError('http', 503, 'x'), /Something went wrong on our side/],
  ])('%s keeps the user gated and allows another try', async (_name, error, message) => {
    getMeMock.mockResolvedValue(required('u1'));
    setUsernameMock.mockRejectedValueOnce(error);
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('ana');
    expect(await screen.findByText(message)).toBeTruthy();
    expect(isGated()).toBe(true);
    expect(appVisible()).toBe(false);
    expect(setUsernameMock).toHaveBeenCalledTimes(1);

    setUsernameMock.mockResolvedValue(completeMe('u1', { username: 'ana' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('screen:home')).toBeTruthy();
  });

  it('a double press while the request runs sends one request', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    const answer = pending<Me>();
    setUsernameMock.mockReturnValue(answer.promise);
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('ana');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(setUsernameMock).toHaveBeenCalledTimes(1);
    await act(async () => answer.resolve(completeMe('u1', { username: 'ana' })));
    expect(await screen.findByText('screen:home')).toBeTruthy();
  });
});

describe('account switch', () => {
  it('another account never inherits the gate state of the previous one, in either direction', async () => {
    getMeMock.mockImplementation(async (_s: unknown, id: string) =>
      id === 'u1' ? required('u1') : complete(id),
    );
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Choose your username');

    await act(async () => setAuth('signedIn', 'u2'));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    expect(isGated()).toBe(false);

    getMeMock.mockImplementation(async (_s: unknown, id: string) => required(id));
    await act(async () => setAuth('signedIn', 'u3'));
    expect(await screen.findByText('Choose your username')).toBeTruthy();
    expect(appVisible()).toBe(false);
  });

  it('a late claim answer of the previous user changes nothing for the new user', async () => {
    getMeMock.mockImplementation(async (_s: unknown, id: string) =>
      id === 'u1' ? required('u1') : complete(id),
    );
    const late = pending<Me>();
    setUsernameMock.mockReturnValue(late.promise);
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('ana');

    await act(async () => setAuth('signedIn', 'u2'));
    expect(await screen.findByText('screen:home')).toBeTruthy();
    const before = client.getQueryData(['me', 'u2']);

    await act(async () => late.resolve(completeMe('u1', { username: 'ana' })));
    expect(client.getQueryData(['me', 'u2'])).toBe(before);
    expect(client.getQueryData(['me', 'u1'])).toBeUndefined();
    expect(screen.getByText('screen:home')).toBeTruthy();
    expect(isGated()).toBe(false);
  });
});

describe('background refetch of /me (focus)', () => {
  it('a read that started before the claim cannot reopen the gate with the old answer', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    const claim = pending<Me>();
    setUsernameMock.mockReturnValue(claim.promise);
    await renderRouter(routes, { initialUrl: '/' });
    await typeAndSubmit('ana');

    // A focus refetch is running (it will still say "required") when the claim is answered.
    const staleRead = pending<Me>();
    getMeMock.mockReturnValue(staleRead.promise);
    await act(async () => {
      void client.refetchQueries({ queryKey: ['me', 'u1'] });
    });
    await act(async () => claim.resolve(completeMe('u1', { username: 'ana' })));
    expect(await screen.findByText('screen:home')).toBeTruthy();

    await act(async () => staleRead.resolve(required('u1')));
    expect(screen.getByText('screen:home')).toBeTruthy();
    expect(client.getQueryData(['me', 'u1'])).toMatchObject({ usernameRequired: false });
  });

  it('re-reading while gated neither flashes a loader nor navigates', async () => {
    getMeMock.mockResolvedValue(required('u1'));
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Choose your username');
    const answer = pending<Me>();
    getMeMock.mockReturnValue(answer.promise);

    await act(async () => {
      void client.refetchQueries({ queryKey: ['me', 'u1'] });
    });
    expect(screen.getByText('Choose your username')).toBeTruthy();
    expect(screen.queryByLabelText('Loading')).toBeNull();

    await act(async () => answer.resolve(required('u1')));
    expect(screen.getByText('Choose your username')).toBeTruthy();
    expect(getMeMock).toHaveBeenCalledTimes(2);
  });

  it('a failed re-read does not shut an open app, and one that says required closes it', async () => {
    getMeMock.mockResolvedValue(complete('u1'));
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('screen:home');

    getMeMock.mockRejectedValueOnce(new ApiError('http', 500, 'boom'));
    await act(async () => {
      await client.refetchQueries({ queryKey: ['me', 'u1'] });
    });
    expect(screen.getByText('screen:home')).toBeTruthy();

    getMeMock.mockResolvedValue(required('u1'));
    await act(async () => {
      await client.refetchQueries({ queryKey: ['me', 'u1'] });
    });
    await waitFor(() => expect(screen.getByText('Choose your username')).toBeTruthy());
    expect(appVisible()).toBe(false);
  });
});
