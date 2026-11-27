import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';

import { ApiError } from '@/api/client';
import { getMe, type Me } from '@/api/me';
import { clearQueryClient } from '@/api/queryClient';
import { Avatar } from '@/components/Avatar';
import { FeedbackProvider } from '@/components/feedback';
import { useAuth } from '@/features/auth/AuthProvider';

import { ProfileScreen } from './ProfileScreen';

/** How the Profile is laid out: identity, the two cards and the connection indicator. */

jest.mock('@/api/me', () => ({ getMe: jest.fn(), updateMe: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/components/ApiStatus', () => {
  const { Text } = jest.requireActual('react-native');
  return { ApiStatus: () => <Text>connection indicator</Text> };
});
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const me: Me = {
  id: '1',
  email: 'ana.silva@example.com',
  displayName: 'Ana Silva',
  createdAt: '2026-01-01T00:00:00Z',
  username: 'ana.s',
  usernameRequired: false,
  usernameChangeableAt: null,
};
const signOut = jest.fn();
const window = Dimensions.get('window');
let client: QueryClient;

const resize = (width: number) =>
  act(async () => Dimensions.set({ window: { ...window, width }, screen: { ...window, width } }));

beforeEach(() => {
  jest.resetAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  (useAuth as jest.Mock).mockReturnValue({ user: { id: '1' }, signOut });
  (getMe as jest.Mock).mockResolvedValue(me);
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  await resize(window.width);
});

async function open() {
  await render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}
const loaded = () => screen.findByLabelText('Display name');
const headings = () => screen.getAllByRole('header').map((node) => node.props.children);
const logout = () => screen.getByRole('button', { name: 'Log out' });

it('heads the page with the name and username, then two titled cards', async () => {
  await resize(360);
  await open();
  await loaded();
  expect(screen.getByText('Ana Silva')).toBeTruthy();
  expect(screen.getByText('AS', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getAllByText('@ana.s')).toHaveLength(2);
  expect(headings()).toEqual(
    expect.arrayContaining(['Profile', 'Personal information', 'Username', 'Account']),
  );
  expect(screen.getByLabelText('Email: ana.silva@example.com')).toBeTruthy();
  // The username's action keeps its full name for screen readers.
  expect(screen.getByRole('button', { name: 'Change username' })).toHaveTextContent('Change');
  expect(screen.queryByText('Connection')).toBeNull();
});

it('invents nothing for a profile without a username', async () => {
  (getMe as jest.Mock).mockResolvedValue({ ...me, username: null });
  await open();
  await loaded();
  expect(screen.queryByText(/^@/)).toBeNull();
  expect(screen.getByText('Not set')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Change username' })).toBeNull();
});

it.each([
  ['while the profile loads', () => new Promise(() => {}), 'Loading your profile'],
  [
    'when it cannot be loaded',
    () => Promise.reject(new ApiError('network', 0, 'x')),
    'Could not load your profile',
  ],
])('can log out %s, and shows nobody’s details', async (_, answer, title) => {
  (getMe as jest.Mock).mockImplementation(answer);
  await open();
  expect(await screen.findByText(title)).toBeTruthy();
  expect(screen.queryByText('ana.silva@example.com')).toBeNull();
  expect(screen.queryByText('Ana Silva')).toBeNull();
  await fireEvent.press(logout());
  expect(signOut).toHaveBeenCalledTimes(1);
});

it('signs out once, however often the row is pressed meanwhile', async () => {
  signOut.mockReturnValue(new Promise(() => {}));
  await open();
  await loaded();
  const user = userEvent.setup();
  await user.press(logout());
  await user.press(logout());
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(logout()).toBeBusy();
});

it('shows the connection indicator on a phone only, where there is no sidebar', async () => {
  await resize(360);
  await open();
  await loaded();
  expect(screen.getByText('connection indicator')).toBeTruthy();
  await resize(1280);
  expect(screen.queryByText('connection indicator')).toBeNull();
});

it('keeps Save changes full width on a phone and at the end on a wide screen', async () => {
  const wrapper = () =>
    StyleSheet.flatten(screen.getByRole('button', { name: 'Save changes' }).parent!.props.style);
  await resize(360);
  await open();
  await loaded();
  expect(wrapper()?.alignSelf).toBeUndefined();
  await resize(1280);
  expect(wrapper()?.alignSelf).toBe('flex-end');
});

it.each([
  [undefined, 40],
  [64 as const, 64],
])('draws an avatar of size %s at %i', async (size, expected) => {
  await render(<Avatar initials="AS" size={size} />);
  const circle = screen.getByText('AS', { includeHiddenElements: true }).parent!;
  expect(StyleSheet.flatten(circle.props.style)).toMatchObject({
    width: expected,
    height: expected,
  });
});
