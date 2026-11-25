import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ApiError } from '@/api/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { clearQueryClient } from '@/api/queryClient';
import { FeedbackProvider } from '@/components/feedback';
import { getMe, updateMe } from '@/api/me';
import { useAuth } from '@/features/auth/AuthProvider';

import { ProfileScreen } from './ProfileScreen';

jest.mock('@/api/me', () => ({ getMe: jest.fn(), updateMe: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/components/ApiStatus', () => ({ ApiStatus: () => null }));
// Same empty client mock so that importing ApiError does not start a Supabase client.
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

let client: QueryClient;

/** The profile reads the shared current-user query, so it needs a client (retries off: deterministic). */
function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <FeedbackProvider>{children}</FeedbackProvider>
    </QueryClientProvider>
  );
}

const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

const me = {
  id: '1',
  email: 'ana@example.com',
  displayName: 'Ana',
  createdAt: '2026-01-01T00:00:00Z',
  username: null,
  usernameRequired: true,
  usernameChangeableAt: null,
};
const signOut = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  client = newClient();
  (useAuth as jest.Mock).mockReturnValue({ user: { id: '1' }, signOut });
  signOut.mockResolvedValue(undefined);
});

afterEach(() => clearQueryClient(client));

describe('ProfileScreen', () => {
  it('shows a loading state, then the profile from the backend', async () => {
    let resolve!: (v: unknown) => void;
    (getMe as jest.Mock).mockReturnValue(new Promise((r) => (resolve = r)));
    await render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );
    expect(screen.getByText('Loading your profile')).toBeTruthy();

    await act(async () => resolve(me));
    expect(await screen.findByText('ana@example.com')).toBeTruthy();
    expect(screen.getByLabelText('Display name').props.value).toBe('Ana');
  });

  it('shows an error with retry, and recovers', async () => {
    (getMe as jest.Mock).mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );
    expect(await screen.findByText('Could not load your profile')).toBeTruthy();
    expect(screen.getByText(/Could not reach the server/)).toBeTruthy();

    (getMe as jest.Mock).mockResolvedValueOnce(me);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect((await screen.findByLabelText('Display name')).props.value).toBe('Ana');
  });

  it('saves a trimmed name and confirms it with a toast', async () => {
    (getMe as jest.Mock).mockResolvedValue(me);
    (updateMe as jest.Mock).mockResolvedValue({ ...me, displayName: 'Bea' });
    await render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );
    await screen.findByLabelText('Display name');
    await fireEvent.changeText(screen.getByLabelText('Display name'), '  Bea  ');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    // Sent for the signed-in user: not sent at all if the stored session became someone else's.
    expect(updateMe).toHaveBeenCalledWith('Bea', undefined, '1');
    // One success toast, and no inline message next to the form.
    expect(await screen.findByText('Profile updated')).toBeTruthy();
    expect(screen.getAllByText('Profile updated')).toHaveLength(1);
    expect(screen.queryByText('Profile saved.')).toBeNull();
    expect(screen.getByLabelText('Display name').props.value).toBe('Bea');
    // The shared current-user entry holds the server's answer (no second request needed).
    expect(client.getQueryData(['me', '1'])).toEqual({ ...me, displayName: 'Bea' });
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  it('validates locally without calling the API', async () => {
    (getMe as jest.Mock).mockResolvedValue(me);
    await render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );
    await screen.findByLabelText('Display name');
    await fireEvent.changeText(screen.getByLabelText('Display name'), '   ');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Enter your name.')).toBeTruthy();
    expect(updateMe).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText('Display name'), 'x'.repeat(101));
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Use at most 100 characters.')).toBeTruthy();
    expect(updateMe).not.toHaveBeenCalled();
  });

  it('shows the server validation error for the display name', async () => {
    (getMe as jest.Mock).mockResolvedValue(me);
    (updateMe as jest.Mock).mockRejectedValue(
      new ApiError('http', 400, 'Validation failed.', {
        detail: 'Validation failed.',
        fieldErrors: [
          {
            field: 'displayName',
            message: 'contains characters that are not allowed or has no visible character',
          },
        ],
      }),
    );
    await render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );
    await screen.findByLabelText('Display name');
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'A​B');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText(/Display name contains characters that are not allowed/)).toBeTruthy();
    expect(screen.queryByText('Profile updated')).toBeNull();
  });

  it('shows a generic message when saving fails for another reason', async () => {
    (getMe as jest.Mock).mockResolvedValue(me);
    (updateMe as jest.Mock).mockRejectedValue(new ApiError('http', 500, 'boom'));
    await render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );
    await screen.findByLabelText('Display name');
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'Bea');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText(/Something went wrong on our side/)).toBeTruthy();
  });

  it('logs out, even when the profile failed to load', async () => {
    (getMe as jest.Mock).mockRejectedValue(new ApiError('http', 500, 'boom'));
    await render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Log out' }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
