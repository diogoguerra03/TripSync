import type { Session } from '@supabase/supabase-js';
import { act, cleanup, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AppState, Text } from 'react-native';

import { getMe } from '@/api/me';
import { QueryProvider } from '@/api/QueryProvider';
import { unstable_settings } from '@/app/_layout';
import NotFound from '@/app/+not-found';
import { completeMe } from '@/features/profile/seedCurrentUser';
import { supabase } from '@/lib/supabase';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';
import { recoveryClient } from '@/lib/supabase/recovery';

import { AuthProvider, NETWORK_MESSAGE } from './AuthProvider';
import { ForgotPasswordScreen, REQUEST_SENT_MESSAGE } from './ForgotPasswordScreen';
import { LoginScreen } from './LoginScreen';
import {
  currentRecovery,
  endRecovery,
  LINK_EXPIRED_MESSAGE,
  LINK_OTHER_BROWSER_MESSAGE,
} from './passwordRecovery';
import {
  MISMATCH_MESSAGE,
  NO_LINK_MESSAGE,
  OTHERS_RETRY_MESSAGE,
  OTHERS_SIGNED_OUT_MESSAGE,
  OTHERS_UNCONFIRMED_MESSAGE,
  ResetPasswordScreen,
} from './ResetPasswordScreen';
import { RootNavigator } from './RootNavigator';

/**
 * The recovery screens through the REAL router, AuthProvider, QueryProvider and RootNavigator; the
 * two Supabase clients and /me are fakes.
 */

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: jest.fn(),
      getSession: jest.fn(),
      signOut: jest.fn(),
      startAutoRefresh: jest.fn(),
      stopAutoRefresh: jest.fn(),
    },
  },
}));
jest.mock('@/lib/supabase/recovery', () => {
  const auth = {
    resetPasswordForEmail: jest.fn(),
    exchangeCodeForSession: jest.fn(),
    updateUser: jest.fn(),
    signOut: jest.fn(),
    getSession: jest.fn(),
    admin: { signOut: jest.fn() },
  };
  return {
    recoveryClient: () => ({ auth }),
    keepingVerifier: (request: () => unknown) => request(),
    exchangingVerifier: (request: () => unknown) => request(),
    keepingEveryVerifier: (request: () => unknown) => request(),
    signOutRecovery: () => auth.signOut({ scope: 'local' }),
  };
});
jest.mock('@/lib/supabase/oauthSupport', () => ({ canUseOAuthRedirect: jest.fn() }));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/api/me', () => ({ getMe: jest.fn(), setUsername: jest.fn(), updateMe: jest.fn() }));

const auth = supabase.auth as unknown as Record<string, jest.Mock>;
const recovery = recoveryClient().auth as unknown as Record<string, jest.Mock>;
const revoke = (recoveryClient().auth.admin as unknown as { signOut: jest.Mock }).signOut;
const getMeMock = getMe as jest.Mock;

let emit: (event: string, session: Session | null) => void;
let stored: Session | null;

const sessionFor = (id: string) =>
  ({ access_token: 't', user: { id, email: `${id}@example.com` } }) as unknown as Session;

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
          <RootNavigator />
        </QueryProvider>
      </AuthProvider>
    ),
  },
  '(auth)/_layout': slot,
  '(auth)/login': LoginScreen,
  '(auth)/forgot-password': ForgotPasswordScreen,
  '(tabs)/_layout': slot,
  '(tabs)/index': stub('home'),
  'trips/new': stub('new-trip'),
  'invitations/[id]': stub('invitation'),
  'auth/callback': stub('callback'),
  'reset-password': ResetPasswordScreen,
  '+not-found': NotFound,
};

const originalLocation = window.location;
const originalHistory = window.history;
const replaceState = jest.fn();
const define = (name: 'location' | 'history', value: unknown) =>
  Object.defineProperty(window, name, { configurable: true, value });

/** `renderRouter` runs on fake timers. */
const settle = async (ms = 5) => {
  for (let turn = 0; turn < 4; turn++) {
    await act(async () => jest.advanceTimersByTimeAsync(ms));
  }
};
const open = async (url: string) => {
  await renderRouter(routes, { initialUrl: url });
  await settle();
};
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const follow = async (name: string) => {
  await fireEvent.press(screen.getByRole('link' as never, { name }));
  await settle();
};
const type = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const choosePassword = async (password: string, again = password) => {
  await type('New password', password);
  await type('Confirm new password', again);
  await press('Update password');
};

beforeEach(() => {
  // Not `resetAllMocks`: that would also empty the preset's own native fakes.
  jest.clearAllMocks();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() } as unknown as ReturnType<
      typeof AppState.addEventListener
    >);
  (canUseOAuthRedirect as jest.Mock).mockReturnValue(true);
  define('location', { origin: 'http://localhost:8081', pathname: '/reset-password' });
  define('history', { state: null, replaceState });
  // The Google button listens for the browser's Back (`pageshow`).
  Object.assign(window, { addEventListener: jest.fn(), removeEventListener: jest.fn() });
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
  recovery.resetPasswordForEmail.mockReset().mockResolvedValue({ error: null });
  recovery.exchangeCodeForSession.mockReset().mockResolvedValue({
    data: { redirectType: 'recovery', user: { email: 'ana@example.com' } },
    error: null,
  });
  recovery.updateUser.mockReset().mockResolvedValue({ error: null });
  recovery.signOut.mockReset().mockResolvedValue({ error: null });
  recovery.getSession
    .mockReset()
    .mockResolvedValue({ data: { session: { access_token: 'recovery-token' } }, error: null });
  revoke.mockReset().mockResolvedValue({ error: null });
});
afterEach(async () => {
  await cleanup();
  await endRecovery();
});
afterAll(() => {
  define('location', originalLocation);
  define('history', originalHistory);
});

// Each test uses codes of its own: a code is exchanged once for the life of the page.

describe('asking for a link', () => {
  it('is reached from Sign in and confirms without saying whether the account exists', async () => {
    await open('/login');
    await follow('Forgot password?');
    expect(screen).toHavePathname('/forgot-password');
    await type('Email', 'nonsense');
    await press('Send reset link');
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(recovery.resetPasswordForEmail).not.toHaveBeenCalled();

    await type('Email', 'ana@example.com');
    await press('Send reset link');
    expect(screen.getByText(REQUEST_SENT_MESSAGE)).toBeTruthy();
    expect(recovery.resetPasswordForEmail).toHaveBeenCalledWith('ana@example.com', {
      redirectTo: 'http://localhost:8081/reset-password',
    });
    await press('Back to sign in');
    expect(screen).toHavePathname('/login');
  });

  it('sends one request however often it is pressed', async () => {
    recovery.resetPasswordForEmail.mockReturnValue(new Promise(() => {}));
    await open('/forgot-password');
    await type('Email', 'ana@example.com');
    await press('Send reset link');
    await press('Send reset link');
    await fireEvent(screen.getByLabelText('Email'), 'submitEditing');
    expect(recovery.resetPasswordForEmail).toHaveBeenCalledTimes(1);
  });

  it('keeps the form and says what happened when it fails', async () => {
    recovery.resetPasswordForEmail.mockRejectedValue(new Error('offline'));
    await open('/forgot-password');
    await type('Email', 'ana@example.com');
    await press('Send reset link');
    expect(screen.getByText(NETWORK_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText('Email').props.value).toBe('ana@example.com');
  });

  it('is not offered where the link could not be opened', async () => {
    (canUseOAuthRedirect as jest.Mock).mockReturnValue(false);
    await open('/login');
    expect(screen.queryByRole('link' as never, { name: 'Forgot password?' })).toBeNull();
    await cleanup();
    await open('/forgot-password');
    expect(screen).toHavePathname('/login');
  });
});

describe('opening the link', () => {
  it('takes the new password and goes back to sign in, never into the app', async () => {
    await open('/reset-password?code=c1');
    expect(screen.getByText('For ana@example.com')).toBeTruthy();
    expect(recovery.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/reset-password');

    await type('New password', 'weak');
    expect(
      screen.getByRole('button', { name: 'Update password' }).props.accessibilityState.disabled,
    ).toBe(true);
    await choosePassword('New-passw0rd', 'New-passw0rD');
    expect(screen.getByText(MISMATCH_MESSAGE)).toBeTruthy();
    expect(recovery.updateUser).not.toHaveBeenCalled();

    await choosePassword('New-passw0rd');
    expect(recovery.updateUser).toHaveBeenCalledWith({ password: 'New-passw0rd' });
    expect(screen.getByText('Password updated')).toBeTruthy();
    expect(screen.getByText(OTHERS_SIGNED_OUT_MESSAGE)).toBeTruthy();
    expect(revoke).toHaveBeenCalledWith('recovery-token', 'global');
    expect(recovery.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(currentRecovery()).toBeNull();
    await press('Back to sign in');
    expect(screen).toHavePathname('/login');
    expect(getMeMock).not.toHaveBeenCalled();
    expect(screen.queryByText('screen:home')).toBeNull();
  });

  it('keeps the form after a refusal that can be put right', async () => {
    recovery.updateUser.mockResolvedValue({ error: { code: 'same_password', status: 422 } });
    await open('/reset-password?code=c2');
    await choosePassword('New-passw0rd');
    expect(screen.getByText(/have not been using/)).toBeTruthy();
    expect(screen.getByLabelText('New password').props.value).toBe('New-passw0rd');
  });

  it('asks for a new link when the recovery ended meanwhile', async () => {
    recovery.updateUser.mockResolvedValue({ error: { code: 'session_not_found', status: 403 } });
    await open('/reset-password?code=c3');
    await choosePassword('New-passw0rd');
    expect(screen.getByText(LINK_EXPIRED_MESSAGE)).toBeTruthy();
    await press('Request a new link');
    expect(screen).toHavePathname('/forgot-password');
  });

  it.each([
    ['a used or expired link', 'error=access_denied&error_code=otp_expired', LINK_EXPIRED_MESSAGE],
    ['an address without anything', '', NO_LINK_MESSAGE],
  ])('explains %s without exchanging anything', async (_name, query, message) => {
    await open(`/reset-password?${query}`);
    expect(screen.getByText(message)).toBeTruthy();
    expect(recovery.exchangeCodeForSession).not.toHaveBeenCalled();
    await press('Back to sign in');
    expect(screen).toHavePathname('/login');
  });

  it('says to use the browser that asked', async () => {
    recovery.exchangeCodeForSession.mockResolvedValue({
      data: {},
      error: { name: 'AuthPKCECodeVerifierMissingError' },
    });
    await open('/reset-password?code=c4');
    expect(screen.getByText(LINK_OTHER_BROWSER_MESSAGE)).toBeTruthy();
    expect(screen.queryByLabelText('New password')).toBeNull();
  });

  it('offers to try again when the server was not reached', async () => {
    recovery.exchangeCodeForSession.mockRejectedValueOnce(new Error('offline'));
    await open('/reset-password?code=c5');
    expect(screen.getByText(NETWORK_MESSAGE)).toBeTruthy();
    await press('Try again');
    expect(screen.getByText('For ana@example.com')).toBeTruthy();
    expect(recovery.exchangeCodeForSession).toHaveBeenCalledTimes(2);
  });

  it('ends the recovery when the screen is left unfinished', async () => {
    await open('/reset-password?code=c6');
    expect(currentRecovery()).not.toBeNull();
    await press('Cancel');
    expect(screen).toHavePathname('/login');
    expect(currentRecovery()).toBeNull();
    expect(recovery.signOut).toHaveBeenCalledTimes(1);
    expect(recovery.updateUser).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  });
});

describe('signing out the other sessions fails', () => {
  const unreachable = { error: { name: 'AuthRetryableFetchError', status: 0 } };

  it('says so, keeps that across a remount and succeeds on request', async () => {
    revoke.mockResolvedValueOnce(unreachable);
    await open('/reset-password?code=revoke-retry');
    await choosePassword('New-passw0rd');
    expect(screen.getByText('Password updated')).toBeTruthy();
    expect(screen.getByText(OTHERS_RETRY_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(OTHERS_SIGNED_OUT_MESSAGE)).toBeNull();
    expect(recovery.signOut).not.toHaveBeenCalled();

    await cleanup();
    await open('/reset-password');
    expect(screen.getByText(OTHERS_RETRY_MESSAGE)).toBeTruthy();

    await press('Try signing them out again');
    expect(screen.getByText(OTHERS_SIGNED_OUT_MESSAGE)).toBeTruthy();
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(recovery.updateUser).toHaveBeenCalledTimes(1);
    expect(currentRecovery()).toBeNull();
  });

  it('ends only the recovery session when the person moves on', async () => {
    revoke.mockResolvedValue(unreachable);
    await open('/reset-password?code=revoke-leave');
    await choosePassword('New-passw0rd');
    await press('Back to sign in');
    expect(screen).toHavePathname('/login');
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(recovery.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(currentRecovery()).toBeNull();
  });

  it('offers no retry once the server refuses the token', async () => {
    revoke.mockResolvedValue({ error: { name: 'AuthSessionMissingError', status: 400 } });
    await open('/reset-password?code=revoke-refused');
    await choosePassword('New-passw0rd');
    expect(screen.getByText(OTHERS_UNCONFIRMED_MESSAGE)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try signing them out again' })).toBeNull();
    expect(currentRecovery()).toBeNull();
  });
});

describe('a sign-in from another tab while the recovery is open', () => {
  it.each([
    ['a complete account', false],
    ['an account without a username', true],
  ])('keeps the form and what was typed: %s', async (_name, usernameRequired) => {
    getMeMock.mockImplementation(async (_signal: unknown, id: string) =>
      completeMe(id, usernameRequired ? { username: null, usernameRequired } : undefined),
    );
    await open(`/reset-password?code=tab-${usernameRequired}`);
    await type('New password', 'New-passw0rd');
    await act(async () => {
      stored = sessionFor('bob');
      emit('SIGNED_IN', stored);
    });
    await settle();
    expect(screen.getByLabelText('New password').props.value).toBe('New-passw0rd');
    expect(recovery.signOut).not.toHaveBeenCalled();
    await type('Confirm new password', 'New-passw0rd');
    await press('Update password');
    expect(screen.getByText('Password updated')).toBeTruthy();
    expect(auth.signOut).not.toHaveBeenCalled();
    // The outcome stays when the app's session moves again.
    await act(async () => emit('TOKEN_REFRESHED', { ...sessionFor('bob'), access_token: 'u' }));
    await settle();
    expect(screen.getByText('Password updated')).toBeTruthy();
  });

  it.each([
    ['a complete account', false],
    ['an account without a username', true],
  ])('keeps "Try again" after a failed exchange: %s', async (_name, usernameRequired) => {
    getMeMock.mockImplementation(async (_signal: unknown, id: string) =>
      completeMe(id, usernameRequired ? { username: null, usernameRequired } : undefined),
    );
    recovery.exchangeCodeForSession.mockRejectedValueOnce(new Error('offline'));
    await open(`/reset-password?code=tab-retry-${usernameRequired}`);
    await act(async () => {
      stored = sessionFor('bob');
      emit('SIGNED_IN', stored);
    });
    await settle();
    expect(screen.getByRole('button', { name: 'Go to TripSync' })).toBeTruthy();
    await press('Try again');
    expect(screen.getByText('For ana@example.com')).toBeTruthy();
  });

  it('lets an exchange under way finish', async () => {
    let answer!: (value: unknown) => void;
    recovery.exchangeCodeForSession.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open('/reset-password?code=tab-slow');
    await act(async () => {
      stored = sessionFor('bob');
      emit('SIGNED_IN', stored);
    });
    await settle();
    await act(async () =>
      answer({ data: { redirectType: 'recovery', user: { email: 'ana@example.com' } } }),
    );
    await settle();
    expect(screen.getByText('For ana@example.com')).toBeTruthy();
    expect(recovery.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });
});

describe('a link opened while signed in', () => {
  beforeEach(() => {
    stored = sessionFor('bob');
  });

  it('leaves that session alone unless asked', async () => {
    await open('/reset-password?code=c7');
    expect(screen.getByText(/sign out of bob@example\.com/)).toBeTruthy();
    expect(recovery.exchangeCodeForSession).not.toHaveBeenCalled();
    // The address keeps the link while the person decides.
    expect(replaceState).not.toHaveBeenCalled();
    await press('Stay signed in');
    expect(screen.getByText('screen:home')).toBeTruthy();
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(recovery.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('continues with the link after an explicit sign-out', async () => {
    await open('/reset-password?code=c8');
    await press('Sign out and continue');
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(screen).toHavePathname('/reset-password');
    expect(recovery.exchangeCodeForSession).toHaveBeenCalledWith('c8');
    expect(screen.getByText('For ana@example.com')).toBeTruthy();
  });

  it('asks an account without a username to finish setting up first', async () => {
    getMeMock.mockImplementation(async (_signal: unknown, id: string) =>
      completeMe(id, { username: null, usernameRequired: true }),
    );
    await open('/reset-password?code=no-username');
    expect(screen.queryByText(/sign out of bob@example\.com/)).toBeNull();
    expect(recovery.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('goes to the app when there is no link', async () => {
    await open('/reset-password');
    expect(screen.getByText('screen:home')).toBeTruthy();
  });
});
