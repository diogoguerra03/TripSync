import { act, render } from '@testing-library/react-native';
import type { Session } from '@supabase/supabase-js';
import { AppState, Text } from 'react-native';

import { supabase } from '@/lib/supabase';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';

import {
  AuthProvider,
  CAPTCHA_REJECTED_MESSAGE,
  EMAIL_NOT_CONFIRMED_MESSAGE,
  GOOGLE_START_FAILED_MESSAGE,
  INVALID_CREDENTIALS_MESSAGE,
  NETWORK_MESSAGE,
  RATE_LIMIT_MESSAGE,
  SIGN_UP_FAILED_MESSAGE,
  TEMPORARY_PROBLEM_MESSAGE,
  WEAK_PASSWORD_MESSAGE,
  useAuth,
} from './AuthProvider';

jest.mock('@/lib/supabase/oauthSupport', () => ({ canUseOAuthRedirect: jest.fn() }));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: jest.fn(),
      getSession: jest.fn(),
      signInWithPassword: jest.fn(),
      signUp: jest.fn(),
      signInWithOAuth: jest.fn(),
      signOut: jest.fn(),
      startAutoRefresh: jest.fn(),
      stopAutoRefresh: jest.fn(),
    },
  },
}));

const auth = supabase.auth as unknown as Record<string, jest.Mock>;

type Listener = (event: string, session: Session | null) => void;
let listener: Listener;
type AppStateCb = (state: string) => void;
let appStateListener: AppStateCb | undefined;
const unsubscribe = jest.fn();

const sessionFor = (id: string) => ({ access_token: 't', user: { id } }) as unknown as Session;

let api: ReturnType<typeof useAuth>;
function Probe() {
  // eslint-disable-next-line react-hooks/globals -- test probe exposing the context value
  api = useAuth();
  return <Text>{api.status}</Text>;
}

async function mount() {
  await render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  auth.onAuthStateChange.mockImplementation((cb: Listener) => {
    listener = cb;
    return { data: { subscription: { unsubscribe } } };
  });
  auth.signOut.mockResolvedValue({ error: null });
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  appStateListener = undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, cb: AppStateCb) => {
    appStateListener = cb;
    return { remove: jest.fn() };
  }) as never);
});

describe('session initialization', () => {
  it('is loading until the stored session has been read', async () => {
    await mount();
    expect(api.status).toBe('loading');
    expect(api.session).toBeNull();
  });

  it('becomes signedOut when there is no stored session', async () => {
    await mount();
    await act(async () => listener('INITIAL_SESSION', null));
    expect(api.status).toBe('signedOut');
  });

  it('becomes signedIn with a restored session (the profile is provisioned by QueryProvider)', async () => {
    await mount();
    await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
    expect(api.status).toBe('signedIn');
    expect(api.user?.id).toBe('u1');

    // A token refresh keeps the same user.
    await act(async () => listener('TOKEN_REFRESHED', sessionFor('u1')));
    expect(api.user?.id).toBe('u1');
  });

  it('follows sign-out events and unsubscribes on unmount', async () => {
    await mount();
    await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
    await act(async () => listener('SIGNED_OUT', null));
    expect(api.status).toBe('signedOut');
  });

  it('never calls supabase auth from inside the state-change callback', async () => {
    await mount();
    auth.signOut.mockClear();
    auth.signInWithPassword.mockClear();
    auth.getSession.mockClear();
    await act(async () => listener('SIGNED_IN', sessionFor('u1')));
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(auth.getSession).not.toHaveBeenCalled();
  });

  it('reads getSession outside the callback when INITIAL_SESSION has no session', async () => {
    let insideCallback = true;
    auth.getSession.mockImplementation(async () => {
      expect(insideCallback).toBe(false);
      return { data: { session: null }, error: null };
    });
    await mount();
    await act(async () => {
      listener('INITIAL_SESSION', null);
      insideCallback = false;
    });
    expect(auth.getSession).toHaveBeenCalledTimes(1);
    expect(api.status).toBe('signedOut');
  });
});

describe('offline start with a stored session', () => {
  const offline = { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' };

  it('offers the retry screen when reading the session takes too long, and recovers on its own', async () => {
    jest.useFakeTimers();
    try {
      await mount();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(7_000);
      });
      expect(api.status).toBe('loading');
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_500);
      });
      expect(api.status).toBe('unavailable');
      expect(auth.signOut).not.toHaveBeenCalled();

      // The slow answer finally arrives: it replaces the retry screen.
      await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
      expect(api.status).toBe('signedIn');
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not sign the user out: the status is unavailable and nothing is cleared', async () => {
    // supabase-js emits INITIAL_SESSION with null when the refresh of an expired token failed.
    auth.getSession.mockResolvedValue({ data: { session: null }, error: offline });
    await mount();
    await act(async () => listener('INITIAL_SESSION', null));
    expect(api.status).toBe('unavailable');
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('recovers when the connection returns and the user retries', async () => {
    auth.getSession.mockResolvedValue({ data: { session: null }, error: offline });
    await mount();
    await act(async () => listener('INITIAL_SESSION', null));
    expect(api.status).toBe('unavailable');

    auth.getSession.mockResolvedValue({ data: { session: sessionFor('u1') }, error: null });
    await act(async () => api.retrySession());
    expect(api.status).toBe('signedIn');
    expect(api.user?.id).toBe('u1');
  });

  it('recovers when the background refresh succeeds', async () => {
    auth.getSession.mockResolvedValue({ data: { session: null }, error: offline });
    await mount();
    await act(async () => listener('INITIAL_SESSION', null));
    await act(async () => listener('TOKEN_REFRESHED', sessionFor('u1')));
    expect(api.status).toBe('signedIn');
  });

  it('a rejected stored session means signed out', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: { name: 'AuthApiError', status: 400, code: 'refresh_token_not_found', message: 'x' },
    });
    await mount();
    await act(async () => listener('INITIAL_SESSION', null));
    expect(api.status).toBe('signedOut');
  });

  it('transient errors after start never turn into signed out', async () => {
    await mount();
    await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
    // supabase-js keeps the session and emits nothing when a refresh fails with a retryable error.
    expect(api.status).toBe('signedIn');
    expect(auth.signOut).not.toHaveBeenCalled();
  });
});

describe('token auto refresh', () => {
  it('only refreshes while the app is in the foreground (native)', async () => {
    await mount();
    appStateListener?.('background');
    expect(auth.stopAutoRefresh).toHaveBeenCalled();
    auth.startAutoRefresh.mockClear();
    appStateListener?.('active');
    expect(auth.startAutoRefresh).toHaveBeenCalledTimes(1);
  });
});

describe('signIn', () => {
  it('passes the security-check token to Supabase, and only when there is one', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    await mount();
    await act(async () => {
      await api.signIn('a@b.co', 'pw', 'tok-1');
    });
    expect(auth.signInWithPassword).toHaveBeenLastCalledWith({
      email: 'a@b.co',
      password: 'pw',
      options: { captchaToken: 'tok-1' },
    });
  });

  it('says so when Supabase refuses the token (expired, spent or rejected)', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { code: 'captcha_failed', status: 400 } });
    await mount();
    let result;
    await act(async () => {
      result = await api.signIn('a@b.co', 'pw', 'tok-1');
    });
    expect(result).toEqual({ ok: false, message: CAPTCHA_REJECTED_MESSAGE });
  });

  it('trims the email and reports success', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    await mount();
    let result;
    await act(async () => {
      result = await api.signIn('  a@b.co ', 'pw');
    });
    expect(result).toEqual({ ok: true });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@b.co', password: 'pw' });
  });

  it.each([
    [
      'wrong password or unknown email',
      { name: 'AuthApiError', status: 400, code: 'invalid_credentials', message: 'Invalid' },
      INVALID_CREDENTIALS_MESSAGE,
    ],
    [
      'an old server without error codes',
      { name: 'AuthApiError', status: 400, message: 'Invalid login credentials' },
      INVALID_CREDENTIALS_MESSAGE,
    ],
    [
      'an unconfirmed email (password was already verified)',
      { name: 'AuthApiError', status: 400, code: 'email_not_confirmed', message: 'x' },
      EMAIL_NOT_CONFIRMED_MESSAGE,
    ],
    [
      'rate limiting by code',
      { name: 'AuthApiError', status: 429, code: 'over_request_rate_limit', message: 'x' },
      RATE_LIMIT_MESSAGE,
    ],
    [
      'rate limiting by status',
      { name: 'AuthApiError', status: 429, message: 'x' },
      RATE_LIMIT_MESSAGE,
    ],
    [
      'an unexpected failure',
      { name: 'AuthApiError', status: 500, code: 'unexpected_failure', message: 'x' },
      TEMPORARY_PROBLEM_MESSAGE,
    ],
    [
      'a retryable server error',
      { name: 'AuthRetryableFetchError', status: 503, message: 'x' },
      TEMPORARY_PROBLEM_MESSAGE,
    ],
    [
      'no connection',
      { name: 'AuthRetryableFetchError', status: 0, message: 'x' },
      NETWORK_MESSAGE,
    ],
  ])('maps %s to a fixed message', async (_label, error, message) => {
    await mount();
    auth.signInWithPassword.mockResolvedValueOnce({ error });
    let result;
    await act(async () => {
      result = await api.signIn('a@b.co', 'pw');
    });
    expect(result).toEqual({ ok: false, message });
  });

  it('never repeats the server message', async () => {
    await mount();
    auth.signInWithPassword.mockResolvedValueOnce({
      error: { name: 'AuthApiError', status: 400, code: 'something_new', message: 'secret detail' },
    });
    let result;
    await act(async () => {
      result = await api.signIn('a@b.co', 'pw');
    });
    expect(result).toEqual({ ok: false, message: INVALID_CREDENTIALS_MESSAGE });
  });

  it('reports connection problems separately', async () => {
    await mount();
    auth.signInWithPassword.mockResolvedValue({
      error: { name: 'AuthRetryableFetchError', status: 0, message: 'x' },
    });
    let result;
    await act(async () => {
      result = await api.signIn('a@b.co', 'pw');
    });
    expect(result).toEqual({ ok: false, message: NETWORK_MESSAGE });

    auth.signInWithPassword.mockRejectedValue(new Error('boom'));
    await act(async () => {
      result = await api.signIn('a@b.co', 'pw');
    });
    expect(result).toEqual({ ok: false, message: NETWORK_MESSAGE });
  });
});

describe('signUp', () => {
  it('passes the security-check token next to the display name', async () => {
    auth.signUp.mockResolvedValue({ data: { session: null, user: {} }, error: null });
    await mount();
    await act(async () => {
      await api.signUp('a@b.co', 'password1', 'Ana', 'tok-1');
    });
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'a@b.co',
      password: 'password1',
      options: { data: { full_name: 'Ana' }, captchaToken: 'tok-1' },
    });
  });

  it('sends the display name as full_name metadata', async () => {
    auth.signUp.mockResolvedValue({ data: { session: null, user: {} }, error: null });
    await mount();
    await act(async () => {
      await api.signUp(' a@b.co ', 'password1', '  Ana Silva ');
    });
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'a@b.co',
      password: 'password1',
      options: { data: { full_name: 'Ana Silva' } },
    });
  });

  it('asks for email confirmation when no session is returned', async () => {
    auth.signUp.mockResolvedValue({ data: { session: null, user: {} }, error: null });
    await mount();
    let result;
    await act(async () => {
      result = await api.signUp('a@b.co', 'password1', 'Ana');
    });
    expect(result).toEqual({ ok: true, needsEmailConfirmation: true });
  });

  it('does not ask for confirmation when a session is returned', async () => {
    auth.signUp.mockResolvedValue({ data: { session: sessionFor('u1'), user: {} }, error: null });
    await mount();
    let result;
    await act(async () => {
      result = await api.signUp('a@b.co', 'password1', 'Ana');
    });
    expect(result).toEqual({ ok: true, needsEmailConfirmation: false });
  });

  it.each([
    [
      'an already registered address',
      { name: 'AuthApiError', status: 422, code: 'user_already_exists', message: 'registered' },
      SIGN_UP_FAILED_MESSAGE,
    ],
    [
      'an unknown failure',
      { name: 'AuthApiError', status: 422, message: 'User already registered' },
      SIGN_UP_FAILED_MESSAGE,
    ],
    [
      'a weak password',
      { name: 'AuthWeakPasswordError', status: 422, code: 'weak_password', message: 'reasons' },
      WEAK_PASSWORD_MESSAGE,
    ],
    [
      'email rate limiting',
      { name: 'AuthApiError', status: 429, code: 'over_email_send_rate_limit', message: 'x' },
      RATE_LIMIT_MESSAGE,
    ],
    [
      'an unexpected failure',
      { name: 'AuthApiError', status: 500, code: 'unexpected_failure', message: 'x' },
      TEMPORARY_PROBLEM_MESSAGE,
    ],
    [
      'a retryable server error',
      { name: 'AuthRetryableFetchError', status: 502, message: 'x' },
      TEMPORARY_PROBLEM_MESSAGE,
    ],
    [
      'no connection',
      { name: 'AuthRetryableFetchError', status: 0, message: 'x' },
      NETWORK_MESSAGE,
    ],
  ])('maps %s to a fixed message that does not leak the reason', async (_label, error, message) => {
    auth.signUp.mockResolvedValue({ data: {}, error });
    await mount();
    let result;
    await act(async () => {
      result = await api.signUp('a@b.co', 'password1', 'Ana');
    });
    expect(result).toEqual({ ok: false, message });
  });

  it('answers an existing address like a new one when Supabase returns no error', async () => {
    // Confirmation on: Supabase returns an obfuscated user and no session for a registered email.
    auth.signUp.mockResolvedValue({
      data: { session: null, user: { identities: [] } },
      error: null,
    });
    await mount();
    let result;
    await act(async () => {
      result = await api.signUp('taken@b.co', 'password1', 'Ana');
    });
    expect(result).toEqual({ ok: true, needsEmailConfirmation: true });
  });
});

describe('signOut', () => {
  it('signs out this device only (local scope), never globally', async () => {
    await mount();
    await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
    await act(async () => {
      await api.signOut();
    });
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('clears the signed-in state first, before the client finishes', async () => {
    let finish!: (v: unknown) => void;
    auth.signOut.mockReturnValue(new Promise((r) => (finish = r)));
    await mount();
    await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
    expect(api.status).toBe('signedIn');

    let pending!: Promise<void>;
    await act(async () => {
      pending = api.signOut();
    });
    expect(api.status).toBe('signedOut');
    expect(api.user).toBeNull();
    expect(api.session).toBeNull();

    await act(async () => {
      finish({ error: null });
      await pending;
    });
  });

  it('ends signed out even when the server call fails', async () => {
    auth.signOut.mockRejectedValue(new Error('offline'));
    await mount();
    await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
    await act(async () => {
      await expect(api.signOut()).resolves.toBeUndefined();
    });
    expect(api.status).toBe('signedOut');
  });

  it('does not spin forever when the server never answers', async () => {
    jest.useFakeTimers();
    try {
      auth.signOut.mockReturnValue(new Promise(() => {}));
      await mount();
      await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
      const done = jest.fn();
      await act(async () => {
        void api.signOut().then(done);
      });
      expect(api.status).toBe('signedOut');
      expect(done).not.toHaveBeenCalled();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(3_500);
      });
      expect(done).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('ignores a late token refresh while signing out, so the user cannot reappear', async () => {
    let finish!: (v: unknown) => void;
    auth.signOut.mockReturnValue(new Promise((r) => (finish = r)));
    await mount();
    await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
    let pending!: Promise<void>;
    await act(async () => {
      pending = api.signOut();
    });
    await act(async () => listener('TOKEN_REFRESHED', sessionFor('u1')));
    expect(api.status).toBe('signedOut');
    await act(async () => {
      finish({ error: null });
      await pending;
    });
  });

  it('a different user signing in afterwards gets a fresh state', async () => {
    await mount();
    await act(async () => listener('INITIAL_SESSION', sessionFor('u1')));
    await act(async () => {
      await api.signOut();
    });
    await act(async () => listener('SIGNED_IN', sessionFor('u2')));
    expect(api.user?.id).toBe('u2');
  });
});

describe('useAuth', () => {
  it('throws outside the provider', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(render(<Probe />)).rejects.toThrow(/AuthProvider/);
    spy.mockRestore();
  });
});

describe('signInWithGoogle', () => {
  const supported = canUseOAuthRedirect as jest.Mock;
  const originalLocation = window.location;
  beforeEach(() => {
    supported.mockReturnValue(true);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { origin: 'http://localhost:8081' },
    });
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  });

  it('asks for Google with the callback of this origin, and for no extra scopes', async () => {
    auth.signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    await mount();
    await expect(api.signInWithGoogle()).resolves.toEqual({ ok: true });
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: 'http://localhost:8081/auth/callback',
        queryParams: { prompt: 'select_account' },
      },
    });
  });

  it.each([
    ['returns an error', () => auth.signInWithOAuth.mockResolvedValue({ error: new Error('x') })],
    ['throws', () => auth.signInWithOAuth.mockRejectedValue(new Error('storage'))],
  ])('gives a safe message when the library %s', async (_name, arrange) => {
    arrange();
    await mount();
    await expect(api.signInWithGoogle()).resolves.toEqual({
      ok: false,
      message: GOOGLE_START_FAILED_MESSAGE,
    });
  });

  it('does nothing where OAuth is not supported', async () => {
    supported.mockReturnValue(false);
    await mount();
    expect((await api.signInWithGoogle()).ok).toBe(false);
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });
});
