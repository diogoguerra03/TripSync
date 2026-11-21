import { fireEvent, render, screen } from '@testing-library/react-native';
import { SplashScreen } from 'expo-router';

import { RootNavigator } from './RootNavigator';
import { useAuth } from './AuthProvider';

jest.mock('./AuthProvider', () => ({ useAuth: jest.fn() }));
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
  return { Stack, SplashScreen: { hideAsync: jest.fn().mockResolvedValue(undefined) } };
});

const setStatus = (status: string) => (useAuth as jest.Mock).mockReturnValue({ status });

beforeEach(() => jest.clearAllMocks());

describe('RootNavigator', () => {
  it('renders no route and keeps the splash while the session is loading', async () => {
    setStatus('loading');
    await render(<RootNavigator />);
    expect(screen.queryByTestId('stack')).toBeNull();
    expect(screen.queryByText('screen:(tabs)')).toBeNull();
    expect(screen.queryByText('screen:(auth)')).toBeNull();
    expect(SplashScreen.hideAsync).not.toHaveBeenCalled();
  });

  it('offline start: shows a retry instead of the login form or the app, and keeps the session', async () => {
    const retrySession = jest.fn();
    (useAuth as jest.Mock).mockReturnValue({ status: 'unavailable', retrySession });
    await render(<RootNavigator />);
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
    await render(<RootNavigator />);
    expect(screen.getByText('screen:(tabs)')).toBeTruthy();
    // The New trip dialog lives outside the tabs, but behind the same signed-in guard.
    expect(screen.getByText('screen:trips/new')).toBeTruthy();
    expect(screen.queryByText('screen:(auth)')).toBeNull();
    expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1);
  });

  it('only exposes the auth screens when signed out, and hides the splash', async () => {
    setStatus('signedOut');
    await render(<RootNavigator />);
    expect(screen.getByText('screen:(auth)')).toBeTruthy();
    expect(screen.queryByText('screen:(tabs)')).toBeNull();
    expect(screen.queryByText('screen:trips/new')).toBeNull();
    expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1);
  });

  it('presents New trip as a transparent modal, so My Trips stays visible behind it', async () => {
    setStatus('signedIn');
    await render(<RootNavigator />);
    expect(screen.getByText('trips/new:transparentModal')).toBeTruthy();
    // The tabs are an ordinary screen.
    expect(screen.queryByText(/^\(tabs\):/)).toBeNull();
  });
});
