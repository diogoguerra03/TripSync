import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { fireEvent, render, screen } from '@testing-library/react-native';
import { SplashScreen } from 'expo-router';

import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { RootNavigator } from './RootNavigator';
import { useAuth } from './AuthProvider';

jest.mock('./AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('expo-router', () => {
  const { Text: RNText, View } = jest.requireActual('react-native');
  function Stack({ children }: { children: React.ReactNode }) {
    return <View testID="stack">{children}</View>;
  }
  Stack.Protected = function Protected({
    guard,
    children,
  }: {
    guard: boolean;
    children: React.ReactNode;
  }) {
    return guard ? <>{children}</> : null;
  };
  Stack.Screen = function Screen({
    name,
    options,
  }: {
    name: string;
    options?: { presentation?: string };
  }) {
    return (
      <>
        <RNText>{`screen:${name}`}</RNText>
        {options?.presentation ? <RNText>{`${name}:${options.presentation}`}</RNText> : null}
      </>
    );
  };
  return {
    Stack,
    SplashScreen: { hideAsync: jest.fn().mockResolvedValue(undefined) },
    usePathname: () => '/',
  };
});

const setStatus = (status: string) =>
  (useAuth as jest.Mock).mockReturnValue({
    status,
    user: status === 'signedIn' ? { id: 'user-1' } : null,
  });

/** The gate behind "signed in" reads the current user: here it is already loaded and complete. */
let client: QueryClient;
const mount = () =>
  render(
    <QueryClientProvider client={client}>
      <RootNavigator />
    </QueryClientProvider>,
  );

afterEach(() => clearQueryClient(client));
beforeEach(() => {
  client = createQueryClient();
  seedCurrentUsers(client);
});

beforeEach(() => jest.clearAllMocks());

describe('RootNavigator', () => {
  it('renders no route and keeps the splash while the session is loading', async () => {
    setStatus('loading');
    await mount();
    expect(screen.queryByTestId('stack')).toBeNull();
    expect(screen.queryByText('screen:(tabs)')).toBeNull();
    expect(screen.queryByText('screen:(auth)')).toBeNull();
    expect(SplashScreen.hideAsync).not.toHaveBeenCalled();
  });

  it('offline start: shows a retry instead of the login form or the app, and keeps the session', async () => {
    const retrySession = jest.fn();
    (useAuth as jest.Mock).mockReturnValue({ status: 'unavailable', user: null, retrySession });
    await mount();
    expect(screen.queryByTestId('stack')).toBeNull();
    expect(screen.queryByText('screen:(auth)')).toBeNull();
    expect(screen.queryByText('screen:(tabs)')).toBeNull();
    expect(screen.getByText("Can't reach TripSync")).toBeTruthy();
    expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(retrySession).toHaveBeenCalledTimes(1);
  });

  it('only exposes the tabs when signed in, and hides the splash', async () => {
    setStatus('signedIn');
    await mount();
    expect(screen.getByText('screen:(tabs)')).toBeTruthy();
    // The New trip dialog lives outside the tabs, but behind the same signed-in guard.
    expect(screen.getByText('screen:trips/new')).toBeTruthy();
    expect(screen.queryByText('screen:(auth)')).toBeNull();
    expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1);
  });

  it('signed in with an incomplete account shows the setup and mounts no route at all', async () => {
    setStatus('signedIn');
    client.setQueryData(['me', 'user-1'], { usernameRequired: true });
    await mount();
    expect(screen.getByText('Choose your username')).toBeTruthy();
    expect(screen.queryByTestId('stack')).toBeNull();
    expect(screen.queryByText(/^screen:/)).toBeNull();
  });

  it('signed in while /me has not loaded shows a loader and mounts no route', async () => {
    setStatus('signedIn');
    client.removeQueries({ queryKey: ['me'] });
    (client as QueryClient).setQueryDefaults(['me'], { queryFn: () => new Promise(() => {}) });
    await mount();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByTestId('stack')).toBeNull();
    expect(screen.queryByText(/^screen:/)).toBeNull();
  });

  it('only exposes the auth screens when signed out, and hides the splash', async () => {
    setStatus('signedOut');
    await mount();
    expect(screen.getByText('screen:(auth)')).toBeTruthy();
    expect(screen.queryByText('screen:(tabs)')).toBeNull();
    expect(screen.queryByText('screen:trips/new')).toBeNull();
    expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1);
  });

  it('presents New trip as a transparent modal, so My Trips stays visible behind it', async () => {
    setStatus('signedIn');
    await mount();
    expect(screen.getByText('trips/new:transparentModal')).toBeTruthy();
    // The tabs are an ordinary screen.
    expect(screen.queryByText(/^\(tabs\):/)).toBeNull();
  });
});
