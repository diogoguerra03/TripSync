import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { LoginScreen } from './LoginScreen';
import { useAuth } from './AuthProvider';

jest.mock('./AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('expo-router', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  return {
    Link: ({ children }: { children: React.ReactNode }) => <RNText>{children}</RNText>,
    router: { replace: jest.fn() },
  };
});

const signIn = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  (useAuth as jest.Mock).mockReturnValue({ signIn });
});

async function fill(email: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
}

describe('LoginScreen', () => {
  it('renders labelled inputs and a submit button', async () => {
    await render(<LoginScreen />);
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows validation errors and does not call the API', async () => {
    await render(<LoginScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter your email address.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('rejects a malformed email', async () => {
    await render(<LoginScreen />);
    await fill('nope', 'pw');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('submits the credentials', async () => {
    signIn.mockResolvedValue({ ok: true });
    await render(<LoginScreen />);
    await fill('a@b.co', 'secret-pw');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(signIn).toHaveBeenCalledWith('a@b.co', 'secret-pw');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('submits from the keyboard (enter on the password field)', async () => {
    signIn.mockResolvedValue({ ok: true });
    await render(<LoginScreen />);
    await fill('a@b.co', 'pw');
    await fireEvent(screen.getByLabelText('Password'), 'onSubmitEditing');
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('disables the button and ignores repeat submits while pending', async () => {
    let finish!: (v: unknown) => void;
    signIn.mockReturnValue(new Promise((r) => (finish = r)));
    await render(<LoginScreen />);
    await fill('a@b.co', 'pw');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Sign in' }).props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await fireEvent(screen.getByLabelText('Password'), 'onSubmitEditing');
    expect(signIn).toHaveBeenCalledTimes(1);
    await finish({ ok: true });
  });

  it('shows the generic error in an alert and lets the user retry', async () => {
    signIn.mockResolvedValueOnce({ ok: false, message: 'Invalid email or password.' });
    await render(<LoginScreen />);
    await fill('a@b.co', 'wrong');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Invalid email or password.')).toBeTruthy();

    signIn.mockResolvedValueOnce({ ok: true });
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(signIn).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('can reveal the password', async () => {
    await render(<LoginScreen />);
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(false);
  });

  it('has a link to register', async () => {
    await render(<LoginScreen />);
    expect(screen.getByText('Create an account')).toBeTruthy();
    expect(Text).toBeDefined();
  });
});
