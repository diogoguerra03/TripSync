import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ApiError } from '@/api/client';
import { FeedbackProvider } from '@/components/feedback';
import { getMe, updateMe } from '@/api/me';
import { useAuth } from '@/features/auth/AuthProvider';

import { ProfileScreen } from './ProfileScreen';

jest.mock('@/api/me', () => ({ getMe: jest.fn(), updateMe: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/components/ApiStatus', () => ({ ApiStatus: () => null }));
// Same empty client mock so that importing ApiError does not start a Supabase client.
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const me = {
  id: '1',
  email: 'ana@example.com',
  displayName: 'Ana',
  createdAt: '2026-01-01T00:00:00Z',
};
const signOut = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  (useAuth as jest.Mock).mockReturnValue({ signOut });
  signOut.mockResolvedValue(undefined);
});

describe('ProfileScreen', () => {
  it('shows a loading state, then the profile from the backend', async () => {
    let resolve!: (v: unknown) => void;
    (getMe as jest.Mock).mockReturnValue(new Promise((r) => (resolve = r)));
    await render(
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>,
    );
    expect(screen.getByText('Loading your profile')).toBeTruthy();

    await act(async () => resolve(me));
    expect(screen.getByText('ana@example.com')).toBeTruthy();
    expect(screen.getByLabelText('Display name').props.value).toBe('Ana');
  });

  it('shows an error with retry, and recovers', async () => {
    (getMe as jest.Mock).mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await render(
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>,
    );
    expect(screen.getByText('Could not load your profile')).toBeTruthy();
    expect(screen.getByText(/Could not reach the server/)).toBeTruthy();

    (getMe as jest.Mock).mockResolvedValueOnce(me);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByLabelText('Display name').props.value).toBe('Ana');
  });

  it('saves a trimmed name and confirms it with a toast', async () => {
    (getMe as jest.Mock).mockResolvedValue(me);
    (updateMe as jest.Mock).mockResolvedValue({ ...me, displayName: 'Bea' });
    await render(
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>,
    );
    await fireEvent.changeText(screen.getByLabelText('Display name'), '  Bea  ');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(updateMe).toHaveBeenCalledWith('Bea');
    // One success toast, and no inline message next to the form.
    expect(await screen.findByText('Profile updated')).toBeTruthy();
    expect(screen.getAllByText('Profile updated')).toHaveLength(1);
    expect(screen.queryByText('Profile saved.')).toBeNull();
    expect(screen.getByLabelText('Display name').props.value).toBe('Bea');
  });

  it('validates locally without calling the API', async () => {
    (getMe as jest.Mock).mockResolvedValue(me);
    await render(
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>,
    );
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
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>,
    );
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'A​B');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText(/Display name contains characters that are not allowed/)).toBeTruthy();
    expect(screen.queryByText('Profile updated')).toBeNull();
  });

  it('shows a generic message when saving fails for another reason', async () => {
    (getMe as jest.Mock).mockResolvedValue(me);
    (updateMe as jest.Mock).mockRejectedValue(new ApiError('http', 500, 'boom'));
    await render(
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>,
    );
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'Bea');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText(/Something went wrong on our side/)).toBeTruthy();
  });

  it('logs out, even when the profile failed to load', async () => {
    (getMe as jest.Mock).mockRejectedValue(new ApiError('http', 500, 'boom'));
    await render(
      <FeedbackProvider>
        <ProfileScreen />
      </FeedbackProvider>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Log out' }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
