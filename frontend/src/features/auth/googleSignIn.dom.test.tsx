import { act } from 'react';

import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';
import { click, focus, mount, named, press, unmount } from '@/test/dom';

import { useAuth } from './AuthProvider';
import { GOOGLE_LABEL, GOOGLE_RELEASE_MS } from './GoogleSignIn';
import { LoginScreen } from './LoginScreen';
import { RegisterScreen } from './RegisterScreen';

/** The Google button inside the two real forms, in a real DOM. */

jest.mock('./AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/lib/supabase/oauthSupport', () => ({ canUseOAuthRedirect: jest.fn() }));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  router: { replace: jest.fn() },
}));

const FAILED = 'Could not open Google sign-in. Please try again.';
const start = jest.fn();
const signIn = jest.fn();
const signUp = jest.fn();

// jsdom has none, and the password rules count UTF-8 bytes.
const { TextEncoder } = jest.requireActual<{ TextEncoder: unknown }>('node:util');
Object.assign(globalThis, { TextEncoder });

beforeEach(() => {
  jest.resetAllMocks();
  (canUseOAuthRedirect as jest.Mock).mockReturnValue(true);
  (useAuth as jest.Mock).mockReturnValue({ signIn, signUp, signInWithGoogle: start });
  start.mockResolvedValue({ ok: true });
});
afterEach(async () => {
  await unmount();
  jest.useRealTimers();
});

const google = () => named(GOOGLE_LABEL) as HTMLButtonElement;
const inputs = () => Array.from(document.querySelectorAll('input'));
const busy = () => google().getAttribute('aria-busy') === 'true';

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Values every field accepts, so only the lock can stop a submission. */
async function fillValid() {
  // Register has a name, an email, a password and its confirmation; Sign in an email and a password.
  const values = inputs().length === 4 ? ['Ana', 'a@b.co'] : ['a@b.co'];
  const secret = 'Correct-horse-1';
  for (const [index, value] of [
    ...values,
    secret,
    ...(inputs().length === 4 ? [secret] : []),
  ].entries()) {
    await type(inputs()[index], value);
  }
}

describe.each([
  ['Sign in', LoginScreen, 'Sign in'],
  ['Create account', RegisterScreen, 'Create account'],
])('%s', (_title, Screen, submitName) => {
  it('offers Google as a real button before the email fields', async () => {
    await mount(<Screen />);
    expect(google().tagName).toBe('BUTTON');
    expect(google().compareDocumentPosition(inputs()[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it.each(['Enter', ' '])('starts from the keyboard with %j', async (key) => {
    await mount(<Screen />);
    await focus(google());
    await press(google(), key);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('starts once, locks the form and keeps the focus', async () => {
    await mount(<Screen />);
    await fillValid();
    await focus(google());
    await click(google());
    await click(google());
    expect(start).toHaveBeenCalledTimes(1);
    expect(busy()).toBe(true);
    expect(google().disabled).toBe(false);
    expect(document.activeElement).toBe(google());
    expect(inputs().every((input) => input.readOnly)).toBe(true);
    await click(named(submitName));
    // Enter in the (read-only) password field submits the form too.
    const password = inputs().at(-1)!;
    await focus(password);
    await press(password, 'Enter');
    expect(signIn).not.toHaveBeenCalled();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('shows why it could not start and can be tried again', async () => {
    start.mockResolvedValueOnce({ ok: false, message: FAILED });
    await mount(<Screen />);
    await click(google());
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(FAILED);
    expect(busy()).toBe(false);
    await click(google());
    expect(start).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('is usable again when the browser comes back from Google', async () => {
    await mount(<Screen />);
    await click(google());
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    });
    expect(busy()).toBe(false);
    expect(inputs().some((input) => input.readOnly)).toBe(false);
    await click(google());
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('submits with Enter when Google was not chosen', async () => {
    signIn.mockResolvedValue({ ok: true });
    signUp.mockResolvedValue({ ok: true, needsEmailConfirmation: false });
    await mount(<Screen />);
    await fillValid();
    const password = inputs().at(-1)!;
    await focus(password);
    await press(password, 'Enter');
    expect(signIn.mock.calls.length + signUp.mock.calls.length).toBe(1);
  });

  it('is usable again if the browser never leaves', async () => {
    jest.useFakeTimers();
    await mount(<Screen />);
    await click(google());
    expect(busy()).toBe(true);
    await act(async () => jest.advanceTimersByTimeAsync(GOOGLE_RELEASE_MS));
    expect(busy()).toBe(false);
    await click(google());
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('shows no Google button where OAuth is not supported', async () => {
    (canUseOAuthRedirect as jest.Mock).mockReturnValue(false);
    await mount(<Screen />);
    expect(document.body.textContent).not.toContain('Google');
  });
});

it('cannot start while the password sign-in is running', async () => {
  signIn.mockReturnValue(new Promise(() => {}));
  await mount(<LoginScreen />);
  await fillValid();
  await click(named('Sign in'));
  expect(signIn).toHaveBeenCalledTimes(1);
  expect(google().getAttribute('aria-disabled')).toBe('true');
  await click(google());
  expect(start).not.toHaveBeenCalled();
});
