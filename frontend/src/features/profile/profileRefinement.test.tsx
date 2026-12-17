import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { TextInput } from 'react-native';

import { ApiError } from '@/api/client';
import { getMe, updateMe } from '@/api/me';
import { clearQueryClient } from '@/api/queryClient';
import { FeedbackProvider } from '@/components/feedback';
import { LoginScreen } from '@/features/auth/LoginScreen';
import { RegisterScreen } from '@/features/auth/RegisterScreen';
import { useAuth } from '@/features/auth/AuthProvider';

import { ProfileScreen } from './ProfileScreen';

/** When "Save changes" can be used, and where the focus goes when a form is refused. */

jest.mock('@/api/me', () => ({ getMe: jest.fn(), updateMe: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/components/ApiStatus', () => ({ ApiStatus: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn() },
  Link: ({ children }: { children: unknown }) => children,
}));

const me = {
  id: '1',
  email: 'ana@example.com',
  displayName: 'Ana',
  createdAt: '2026-01-01T00:00:00Z',
  username: 'ana',
  usernameRequired: false,
  usernameChangeableAt: null,
};

let client: QueryClient;
/** The labels of the inputs that were given the focus. */
let focused: string[];

beforeEach(() => {
  jest.resetAllMocks();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  (useAuth as jest.Mock).mockReturnValue({
    user: { id: '1' },
    signOut: jest.fn(),
    signIn: jest.fn(),
    signUp: jest.fn(),
  });
  (getMe as jest.Mock).mockResolvedValue(me);
  focused = [];
  jest
    .spyOn(TextInput.prototype as unknown as { focus: () => void }, 'focus')
    .mockImplementation(function (this: { props: { accessibilityLabel: string } }) {
      focused.push(this.props.accessibilityLabel);
    });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  jest.restoreAllMocks();
});

async function open() {
  await render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByLabelText('Display name');
}
const name = () => screen.getByLabelText('Display name');
const type = (text: string) => fireEvent.changeText(name(), text);
const save = () => screen.getByRole('button', { name: 'Save changes' });
const enter = () => act(async () => void fireEvent(name(), 'submitEditing'));

it.each([
  ['nothing was typed', null],
  ['only spaces were added', '  Ana  '],
  ['the name was changed back', 'Ana'],
])('cannot save when %s', async (_, text) => {
  await open();
  if (text !== null) {
    await type('Someone else');
    expect(save()).toBeEnabled();
    await type(text);
  }
  expect(save()).toBeDisabled();
  await enter();
  expect(updateMe).not.toHaveBeenCalled();
});

it('can send the old name after a save whose outcome is unknown', async () => {
  (updateMe as jest.Mock).mockRejectedValueOnce(new ApiError('network', 0, 'x'));
  await open();
  await type('Bea');
  await fireEvent.press(save());
  expect(await screen.findByText(/Could not reach the server/)).toBeTruthy();

  // The server may hold "Bea" while this screen still shows the older "Ana".
  await type('Ana');
  expect(save()).toBeEnabled();
  (updateMe as jest.Mock).mockResolvedValueOnce(me);
  await fireEvent.press(save());
  expect(updateMe).toHaveBeenLastCalledWith('Ana', undefined, '1');
});

it('is off again once saved', async () => {
  (updateMe as jest.Mock).mockResolvedValue({ ...me, displayName: 'Bea' });
  await open();
  await type('Bea');
  await fireEvent.press(save());
  expect(await screen.findByText('Profile updated')).toBeTruthy();
  expect(save()).toBeDisabled();
});

it('puts the focus on the name when it is refused', async () => {
  await open();
  await type('   ');
  await fireEvent.press(save());
  expect(focused).toEqual(['Display name']);
  expect(updateMe).not.toHaveBeenCalled();
});

it.each([
  ['Sign in', {}, 'Email'],
  ['Sign in', { Email: 'ana@example.com' }, 'Password'],
  ['Create account', {}, 'Display name'],
  ['Create account', { 'Display name': 'Ana' }, 'Email'],
  ['Create account', { 'Display name': 'Ana', Email: 'ana@example.com' }, 'Password'],
  [
    'Create account',
    { 'Display name': 'Ana', Email: 'ana@example.com', Password: 'Abcdef12' },
    'Confirm password',
  ],
])('%s with %o missing the rest focuses %s', async (action, filled, expected) => {
  await render(action === 'Sign in' ? <LoginScreen /> : <RegisterScreen />);
  for (const [label, value] of Object.entries(filled as Record<string, string>)) {
    await fireEvent.changeText(screen.getByLabelText(label), value);
  }
  if (action === 'Sign in') {
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  } else {
    // "Create account" stays off until the passwords match: the keyboard's Go (on the confirmation) submits.
    await act(
      async () => void fireEvent(screen.getByLabelText('Confirm password'), 'submitEditing'),
    );
  }
  expect(focused).toEqual([expected]);
});
