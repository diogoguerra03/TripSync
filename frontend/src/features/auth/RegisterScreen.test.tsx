import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { CheckEmailScreen } from './CheckEmailScreen';
import { RegisterScreen } from './RegisterScreen';
import { useAuth } from './AuthProvider';

jest.mock('./AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('expo-router', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  return {
    Link: ({ children }: { children: React.ReactNode }) => <RNText>{children}</RNText>,
    router: { replace: jest.fn() },
  };
});

const signUp = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  (useAuth as jest.Mock).mockReturnValue({ signUp });
});

async function fill(name: string, email: string, password: string, confirm = password) {
  await fireEvent.changeText(screen.getByLabelText('Display name'), name);
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
  await fireEvent.changeText(screen.getByLabelText('Confirm password'), confirm);
}
const submit = () => fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

describe('RegisterScreen', () => {
  it('validates every field when submitted with Enter', async () => {
    await render(<RegisterScreen />);
    await fireEvent(screen.getByLabelText('Confirm password'), 'submitEditing');
    expect(screen.getByText('Enter your name.')).toBeTruthy();
    expect(screen.getByText('Enter your email address.')).toBeTruthy();
    expect(screen.getByText('Use at least 8 characters.')).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('keeps the button disabled until every password rule is met', async () => {
    await render(<RegisterScreen />);
    const button = () => screen.getByRole('button', { name: 'Create account' });
    expect(button()).toBeDisabled();
    for (const weak of ['Abcdef1', 'abcdefg1', 'ABCDEFG1', 'Abcdefgh']) {
      await fireEvent.changeText(screen.getByLabelText('Password'), weak);
      expect(button()).toBeDisabled();
    }
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef12');
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'Abcdef12');
    expect(button()).toBeEnabled();
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef1');
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'Abcdef1');
    expect(button()).toBeDisabled();
  });

  it('does not submit with Enter while the password is invalid', async () => {
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'abcdefgh1');
    await fireEvent(screen.getByLabelText('Confirm password'), 'submitEditing');
    expect(signUp).not.toHaveBeenCalled();
    expect(screen.getByText('Your password does not meet all the requirements.')).toBeTruthy();
  });

  it('sends the password exactly as typed', async () => {
    signUp.mockResolvedValue({ ok: true, needsEmailConfirmation: true });
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', ' Abcdef12 ');
    await submit();
    expect(signUp).toHaveBeenCalledWith('a@b.co', ' Abcdef12 ', 'Ana');
  });

  it('shows the requirement checklist, updating as the user types', async () => {
    await render(<RegisterScreen />);
    expect(screen.getByLabelText('One number (0-9), requirement not met')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Password'), 'a1');
    expect(screen.getByLabelText('One number (0-9), requirement met')).toBeTruthy();
    expect(screen.getByLabelText('One uppercase letter (A-Z), requirement not met')).toBeTruthy();
  });

  it('rejects a name over 100 characters', async () => {
    await render(<RegisterScreen />);
    await fill('x'.repeat(101), 'a@b.co', 'Password1');
    await submit();
    expect(screen.getByText('Use at most 100 characters.')).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('clears a field error once the user edits the field', async () => {
    await render(<RegisterScreen />);
    await submit();
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'Ana');
    expect(screen.queryByText('Enter your name.')).toBeNull();
  });

  it('goes to the check-email screen when confirmation is required', async () => {
    signUp.mockResolvedValue({ ok: true, needsEmailConfirmation: true });
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Password1');
    await submit();
    expect(signUp).toHaveBeenCalledWith('a@b.co', 'Password1', 'Ana');
    expect(router.replace).toHaveBeenCalledWith('/check-email');
  });

  it('does not navigate once the screen has gone (signed in elsewhere meanwhile)', async () => {
    let finish!: (v: unknown) => void;
    signUp.mockReturnValue(new Promise((r) => (finish = r)));
    const view = await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Password1');
    await submit();
    await view.unmount();
    await act(async () => finish({ ok: true, needsEmailConfirmation: true }));
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('does not navigate itself when a session was created (auth guard takes over)', async () => {
    signUp.mockResolvedValue({ ok: true, needsEmailConfirmation: false });
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Password1');
    await submit();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('shows a generic failure banner and stays on the form', async () => {
    signUp.mockResolvedValue({ ok: false, message: 'We could not create your account.' });
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Password1');
    await submit();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('is busy and ignores duplicate submits while pending', async () => {
    let finish!: (v: unknown) => void;
    signUp.mockReturnValue(new Promise((r) => (finish = r)));
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Password1');
    await submit();
    await submit();
    expect(signUp).toHaveBeenCalledTimes(1);
    await finish({ ok: true, needsEmailConfirmation: true });
  });
});

describe('RegisterScreen: confirm password', () => {
  const confirm = () => screen.getByLabelText('Confirm password');
  const button = () => screen.getByRole('button', { name: 'Create account' });
  const MISMATCH = 'The passwords do not match.';

  it('sits right below the requirements, after the password', async () => {
    await render(<RegisterScreen />);
    const labels = screen.getAllByLabelText(/password$/i).map((n) => n.props.accessibilityLabel);
    expect(labels.indexOf('Password')).toBeLessThan(labels.indexOf('Confirm password'));
    expect(screen.getByText('Your password must contain:')).toBeTruthy();
  });

  it('uses new-password autofill, no autocorrect or capitals', async () => {
    await render(<RegisterScreen />);
    expect(confirm().props.autoComplete).toBe('new-password');
    expect(confirm().props.textContentType).toBe('newPassword');
    expect(confirm().props.autoCapitalize).toBe('none');
    expect(confirm().props.autoCorrect).toBe(false);
    expect(confirm().props.secureTextEntry).toBe(true);
  });

  it('shows no error while the confirmation is still a shorter, untouched entry', async () => {
    await render(<RegisterScreen />);
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef12');
    await fireEvent.changeText(confirm(), 'Abc');
    expect(screen.queryByText(MISMATCH)).toBeNull();
    expect(screen.queryByText('Confirm your password.')).toBeNull();
  });

  it('shows the mismatch when the field is left, or once it is as long as the password', async () => {
    await render(<RegisterScreen />);
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef12');
    await fireEvent.changeText(confirm(), 'Abc');
    await fireEvent(confirm(), 'blur');
    expect(screen.getByText(MISMATCH)).toBeTruthy();
    await fireEvent.changeText(confirm(), 'Abcdef12');
    expect(screen.queryByText(MISMATCH)).toBeNull();
    await fireEvent.changeText(confirm(), 'Abcdef13');
    expect(screen.getByText(MISMATCH)).toBeTruthy();
  });

  it('announces the mismatch as an alert tied to the input', async () => {
    await render(<RegisterScreen />);
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef12');
    await fireEvent.changeText(confirm(), 'Abcdef13');
    expect(screen.getByRole('alert', { name: MISMATCH })).toBeTruthy();
    expect(confirm().props['aria-invalid']).toBe(true);
    expect(confirm().props.accessibilityHint).toBe(MISMATCH);
  });

  it('clears the mismatch when the password is changed to match, and brings it back', async () => {
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Abcdef12');
    expect(button()).toBeEnabled();
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef123');
    expect(screen.getByText(MISMATCH)).toBeTruthy();
    expect(button()).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef12');
    expect(screen.queryByText(MISMATCH)).toBeNull();
    expect(button()).toBeEnabled();
  });

  it('asks for the confirmation after a submit attempt with it empty', async () => {
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Abcdef12', '');
    expect(button()).toBeDisabled();
    await fireEvent(confirm(), 'submitEditing');
    expect(screen.getByText('Confirm your password.')).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
    await fireEvent.changeText(confirm(), 'A');
    expect(screen.queryByText('Confirm your password.')).toBeNull();
  });

  it('does not submit with Enter on a mismatch', async () => {
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Abcdef12', 'Abcdef13');
    await fireEvent(confirm(), 'submitEditing');
    expect(signUp).not.toHaveBeenCalled();
    expect(screen.getByText(MISMATCH)).toBeTruthy();
  });

  it('keeps the other fields validated as before', async () => {
    await render(<RegisterScreen />);
    await fill('', 'nope', 'Abcdef12');
    await fireEvent(confirm(), 'submitEditing');
    expect(screen.getByText('Enter your name.')).toBeTruthy();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('moves from the password to the confirmation with the keyboard action', async () => {
    await render(<RegisterScreen />);
    expect(screen.getByLabelText('Password').props.returnKeyType).toBe('next');
    expect(confirm().props.returnKeyType).toBe('go');
  });

  it('shows and hides each password on its own', async () => {
    await render(<RegisterScreen />);
    const password = () => screen.getByLabelText('Password');
    expect(password().props.secureTextEntry).toBe(true);
    expect(confirm().props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Show confirm password' }));
    expect(confirm().props.secureTextEntry).toBe(false);
    expect(password().props.secureTextEntry).toBe(true);
    expect(screen.getByRole('button', { name: 'Hide confirm password' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show password' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(password().props.secureTextEntry).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Hide confirm password' }));
    expect(confirm().props.secureTextEntry).toBe(true);
    expect(password().props.secureTextEntry).toBe(false);
  });

  it('never hands the confirmation to the sign-up call, nor logs a password', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      jest.spyOn(console, m).mockImplementation(() => {}),
    );
    signUp.mockResolvedValue({ ok: true, needsEmailConfirmation: true });
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Abcdef12');
    await submit();
    expect(signUp).toHaveBeenCalledTimes(1);
    expect(signUp.mock.calls[0]).toEqual(['a@b.co', 'Abcdef12', 'Ana']);
    expect(signUp.mock.calls[0]).toHaveLength(3);
    for (const spy of spies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('Abcdef12');
      spy.mockRestore();
    }
  });

  it('locks the confirmation while a sign-up is under way', async () => {
    signUp.mockReturnValue(new Promise(() => {}));
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'Abcdef12');
    await submit();
    expect(confirm().props.editable).toBe(false);
  });
});

describe('CheckEmailScreen', () => {
  it('shows a neutral message and a way back to sign in', async () => {
    await render(<CheckEmailScreen />);
    expect(screen.getByText('Check your email')).toBeTruthy();
    expect(screen.getByText(/If the address can be used/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(router.replace).toHaveBeenCalledWith('/login');
  });
});
