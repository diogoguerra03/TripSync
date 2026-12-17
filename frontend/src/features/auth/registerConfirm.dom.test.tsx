import { act } from 'react';

import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';
import { click, focus, mount, named, press, unmount } from '@/test/dom';

import { useAuth } from './AuthProvider';
import { RegisterScreen } from './RegisterScreen';

/** The confirm-password field in the real registration form, in a real DOM. */

jest.mock('./AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/lib/supabase/oauthSupport', () => ({ canUseOAuthRedirect: jest.fn() }));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  router: { replace: jest.fn() },
}));

const signUp = jest.fn();
const signInWithGoogle = jest.fn();
const { TextEncoder } = jest.requireActual<{ TextEncoder: unknown }>('node:util');
Object.assign(globalThis, { TextEncoder });

beforeEach(() => {
  jest.resetAllMocks();
  (canUseOAuthRedirect as jest.Mock).mockReturnValue(true);
  (useAuth as jest.Mock).mockReturnValue({ signUp, signInWithGoogle });
  signInWithGoogle.mockResolvedValue({ ok: true });
  signUp.mockResolvedValue({ ok: true, needsEmailConfirmation: false });
});
afterEach(unmount);

const input = (label: string) => named(label) as HTMLInputElement;
async function type(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const submitButton = () => named('Create account') as HTMLButtonElement;

describe('Register: confirm password in the browser', () => {
  it('is a password input with new-password autofill, after the password', async () => {
    await mount(<RegisterScreen />);
    const [password, confirm] = [input('Password'), input('Confirm password')];
    expect(confirm.type).toBe('password');
    expect(confirm.autocomplete).toBe('new-password');
    expect(password.compareDocumentPosition(confirm)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const requirements = document.getElementById('password-requirements-title')!;
    expect(requirements.compareDocumentPosition(confirm)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('reveals each password on its own, from the keyboard', async () => {
    await mount(<RegisterScreen />);
    const showConfirm = named('Show confirm password');
    expect(showConfirm.tagName).toBe('BUTTON');
    await focus(showConfirm);
    await press(showConfirm, 'Enter');
    expect(input('Confirm password').type).toBe('text');
    expect(input('Password').type).toBe('password');
    expect(named('Hide confirm password')).toBeTruthy();
    await click(named('Show password'));
    expect(input('Password').type).toBe('text');
  });

  it('tells a mismatch with an alert tied to the field, and clears it when fixed', async () => {
    await mount(<RegisterScreen />);
    await type(input('Password'), 'Abcdef12');
    await type(input('Confirm password'), 'Abcdef13');
    const alert = document.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe('The passwords do not match.');
    const confirm = input('Confirm password');
    expect(confirm.getAttribute('aria-invalid')).toBe('true');
    expect(confirm.getAttribute('aria-describedby')).toBe(alert.id);
    await type(confirm, 'Abcdef12');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(confirm.getAttribute('aria-invalid')).toBeNull();
  });

  it('does not nag while the confirmation is still being typed', async () => {
    await mount(<RegisterScreen />);
    await type(input('Password'), 'Abcdef12');
    await type(input('Confirm password'), 'Abc');
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('keeps Create account disabled until the passwords match, then submits with Enter in the confirmation', async () => {
    await mount(<RegisterScreen />);
    await type(input('Display name'), 'Ana');
    await type(input('Email'), 'a@b.co');
    await type(input('Password'), 'Abcdef12');
    expect(submitButton().disabled || submitButton().getAttribute('aria-disabled') === 'true').toBe(
      true,
    );
    await type(input('Confirm password'), 'Abcdef12');
    expect(submitButton().getAttribute('aria-disabled')).not.toBe('true');
    await focus(input('Confirm password'));
    await press(input('Confirm password'), 'Enter');
    expect(signUp).toHaveBeenCalledTimes(1);
    expect(signUp.mock.calls[0]).toEqual(['a@b.co', 'Abcdef12', 'Ana']);
  });

  it('leaves Google registration as it was', async () => {
    await mount(<RegisterScreen />);
    await click(named('Continue with Google'));
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(signUp).not.toHaveBeenCalled();
  });
});
