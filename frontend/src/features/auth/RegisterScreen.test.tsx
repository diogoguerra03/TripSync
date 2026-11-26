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

async function fill(name: string, email: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText('Display name'), name);
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
}
const submit = () => fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

describe('RegisterScreen', () => {
  it('validates every field when submitted with Enter', async () => {
    await render(<RegisterScreen />);
    await fireEvent(screen.getByLabelText('Password'), 'submitEditing');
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
    expect(button()).toBeEnabled();
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Abcdef1');
    expect(button()).toBeDisabled();
  });

  it('does not submit with Enter while the password is invalid', async () => {
    await render(<RegisterScreen />);
    await fill('Ana', 'a@b.co', 'abcdefgh1');
    await fireEvent(screen.getByLabelText('Password'), 'submitEditing');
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

describe('CheckEmailScreen', () => {
  it('shows a neutral message and a way back to sign in', async () => {
    await render(<CheckEmailScreen />);
    expect(screen.getByText('Check your email')).toBeTruthy();
    expect(screen.getByText(/If the address can be used/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(router.replace).toHaveBeenCalledWith('/login');
  });
});
