import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { TurnstileChallengeProps } from '@/lib/turnstile/types';
import {
  CAPTCHA_FAILED_MESSAGE,
  CAPTCHA_NOT_CONFIGURED_MESSAGE,
  CAPTCHA_WAIT_MESSAGE,
} from '@/lib/turnstile/useCaptcha';

import { CAPTCHA_REJECTED_MESSAGE, useAuth } from './AuthProvider';
import { ForgotPasswordScreen } from './ForgotPasswordScreen';
import { LoginScreen } from './LoginScreen';
import { requestPasswordReset } from './passwordRecovery';
import { RegisterScreen } from './RegisterScreen';

/**
 * The three signed-out forms with the challenge ON (a fake widget: tokens are pushed by the test). What is
 * checked is the contract with the sign-in, sign-up and reset calls: the token that goes with each request,
 * that it is never sent twice and that every request is followed by a new challenge.
 */

const mockWidget: { props: TurnstileChallengeProps | null; config: object } = {
  props: null,
  config: { mode: 'on', siteKey: '1x00000000000000000000AA' },
};
jest.mock('@/lib/turnstile/config', () => ({ turnstileConfig: () => mockWidget.config }));
jest.mock('@/lib/turnstile/TurnstileChallenge', () => ({
  TurnstileChallenge: (props: TurnstileChallengeProps) => {
    mockWidget.props = props;
    return null;
  },
}));
jest.mock('./AuthProvider', () => ({
  ...jest.requireActual('./AuthProvider'),
  useAuth: jest.fn(),
}));
jest.mock('./passwordRecovery', () => ({
  ...jest.requireActual('./passwordRecovery'),
  requestPasswordReset: jest.fn(),
}));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
const mockBrowser = { redirects: false };
jest.mock('@/lib/supabase/oauthSupport', () => ({
  canUseOAuthRedirect: () => mockBrowser.redirects,
}));
jest.mock('expo-router', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  return {
    Link: ({ children }: { children: React.ReactNode }) => <RNText>{children}</RNText>,
    Redirect: () => null,
    router: { replace: jest.fn() },
  };
});

const signIn = jest.fn();
const signUp = jest.fn();
const widget = () => mockWidget.props as TurnstileChallengeProps;
const token = (value: string) => act(async () => widget().onToken(value));

beforeEach(() => {
  jest.resetAllMocks();
  mockWidget.props = null;
  mockWidget.config = { mode: 'on', siteKey: '1x00000000000000000000AA' };
  (useAuth as jest.Mock).mockReturnValue({ signIn, signUp });
});

async function fillLogin() {
  await fireEvent.changeText(screen.getByLabelText('Email'), 'a@b.co');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'secret-pw');
}
const pressSignIn = () => fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));

describe('Sign in with the challenge on', () => {
  it('does not send anything until the challenge has produced a token', async () => {
    await render(<LoginScreen />);
    await fillLogin();
    await pressSignIn();
    expect(signIn).not.toHaveBeenCalled();
    expect(screen.getByText(CAPTCHA_WAIT_MESSAGE)).toBeTruthy();
  });

  it('sends the token with the credentials, then asks for a new challenge', async () => {
    signIn.mockResolvedValue({ ok: false, message: 'Invalid email or password.' });
    await render(<LoginScreen />);
    await fillLogin();
    await token('tok-1');
    const before = widget().resetSignal;
    await pressSignIn();
    expect(signIn).toHaveBeenCalledWith('a@b.co', 'secret-pw', 'tok-1');
    expect(widget().resetSignal).toBe(before + 1);
  });

  it('never reuses a spent token: the retry waits for, and then sends, the new one', async () => {
    signIn.mockResolvedValue({ ok: false, message: 'Invalid email or password.' });
    await render(<LoginScreen />);
    await fillLogin();
    await token('tok-1');
    await pressSignIn();
    await pressSignIn(); // before the new challenge answered
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(screen.getByText(CAPTCHA_WAIT_MESSAGE)).toBeTruthy();

    await token('tok-2');
    await pressSignIn();
    expect(signIn).toHaveBeenCalledTimes(2);
    expect(signIn).toHaveBeenLastCalledWith('a@b.co', 'secret-pw', 'tok-2');
  });

  it('a double press while the request runs sends one request with one token', async () => {
    let finish: (v: unknown) => void = () => {};
    signIn.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<LoginScreen />);
    await fillLogin();
    await token('tok-1');
    await pressSignIn();
    await pressSignIn();
    expect(signIn).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: false, message: 'x' }));
  });

  it('a token the server rejected shows its message and a fresh challenge replaces it', async () => {
    signIn.mockResolvedValue({ ok: false, message: CAPTCHA_REJECTED_MESSAGE });
    await render(<LoginScreen />);
    await fillLogin();
    await token('tok-1');
    await pressSignIn();
    expect(screen.getByText(CAPTCHA_REJECTED_MESSAGE)).toBeTruthy();
    await pressSignIn();
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('a failed challenge blocks the form with an accessible retry, and sends nothing', async () => {
    await render(<LoginScreen />);
    await fillLogin();
    await act(async () => widget().onProblem('challenge'));
    await pressSignIn();
    expect(signIn).not.toHaveBeenCalled();
    expect(screen.getAllByText(CAPTCHA_FAILED_MESSAGE).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('an expired token is not sent', async () => {
    await render(<LoginScreen />);
    await fillLogin();
    await token('tok-1');
    await act(async () => widget().onExpired());
    await pressSignIn();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('a misconfigured build says so and sends nothing', async () => {
    mockWidget.config = { mode: 'misconfigured' };
    await render(<LoginScreen />);
    await fillLogin();
    await pressSignIn();
    expect(signIn).not.toHaveBeenCalled();
    expect(screen.getAllByText(CAPTCHA_NOT_CONFIGURED_MESSAGE).length).toBeGreaterThan(0);
  });

  it('validation errors keep the token: nothing was sent, so nothing was spent', async () => {
    signIn.mockResolvedValue({ ok: true });
    await render(<LoginScreen />);
    await token('tok-1');
    await pressSignIn(); // empty form
    expect(signIn).not.toHaveBeenCalled();
    await fillLogin();
    await pressSignIn();
    expect(signIn).toHaveBeenCalledWith('a@b.co', 'secret-pw', 'tok-1');
  });
});

describe('Create account with the challenge on', () => {
  async function fillRegister() {
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'Ana');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'a@b.co');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef12');
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'Abcdef12');
  }
  const press = () => fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

  it('waits for a token, sends it once and starts a new challenge', async () => {
    signUp.mockResolvedValue({ ok: false, message: 'We could not create your account.' });
    await render(<RegisterScreen />);
    await fillRegister();
    await press();
    expect(signUp).not.toHaveBeenCalled();

    await token('tok-1');
    const before = widget().resetSignal;
    await press();
    expect(signUp).toHaveBeenCalledWith('a@b.co', 'Abcdef12', 'Ana', 'tok-1');
    expect(widget().resetSignal).toBe(before + 1);
    await press();
    expect(signUp).toHaveBeenCalledTimes(1);
  });
});

describe('Reset password request with the challenge on', () => {
  beforeEach(() => {
    mockBrowser.redirects = true; // the reset screen needs a browser that can keep the PKCE verifier
  });
  afterEach(() => {
    mockBrowser.redirects = false;
  });
  async function fillEmail() {
    await fireEvent.changeText(screen.getByLabelText('Email'), 'a@b.co');
  }
  const press = () => fireEvent.press(screen.getByRole('button', { name: 'Send reset link' }));

  it('sends the token with the request and starts a new challenge', async () => {
    (requestPasswordReset as jest.Mock).mockResolvedValue({ ok: false, message: 'nope' });
    await render(<ForgotPasswordScreen />);
    await fillEmail();
    await press();
    expect(requestPasswordReset).not.toHaveBeenCalled();

    await token('tok-1');
    const before = widget().resetSignal;
    await press();
    expect(requestPasswordReset).toHaveBeenCalledWith('a@b.co', 'tok-1');
    expect(widget().resetSignal).toBe(before + 1);
    await press();
    expect(requestPasswordReset).toHaveBeenCalledTimes(1);
  });
});

describe('with the challenge off (local development, tests, Preview, production before activation)', () => {
  it('no widget, no token, the calls are exactly what they were before', async () => {
    mockWidget.config = { mode: 'off' };
    signIn.mockResolvedValue({ ok: true });
    await render(<LoginScreen />);
    await fillLogin();
    await pressSignIn();
    expect(mockWidget.props).toBeNull();
    expect(signIn).toHaveBeenCalledWith('a@b.co', 'secret-pw');
  });
});
