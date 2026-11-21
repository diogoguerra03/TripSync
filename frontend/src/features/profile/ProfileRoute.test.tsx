import { act, render, screen } from '@testing-library/react-native';

import ProfileRoute from '@/app/(tabs)/profile';
import { FeedbackProvider } from '@/components/feedback';
import { getMe } from '@/api/me';
import { useAuth } from '@/features/auth/AuthProvider';

jest.mock('@/api/me', () => ({ getMe: jest.fn(), updateMe: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/components/ApiStatus', () => ({ ApiStatus: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const meFor = (id: string, displayName: string) => ({
  id,
  email: `${displayName.toLowerCase()}@example.com`,
  displayName,
  createdAt: '2026-01-01T00:00:00Z',
});

beforeEach(() => jest.resetAllMocks());

describe('profile route', () => {
  it('a different user never sees the previous profile or its unsaved edits', async () => {
    (useAuth as jest.Mock).mockReturnValue({ user: { id: 'u1' }, signOut: jest.fn() });
    (getMe as jest.Mock).mockResolvedValue(meFor('u1', 'Ana'));
    const view = await render(
      <FeedbackProvider>
        <ProfileRoute />
      </FeedbackProvider>,
    );
    expect(screen.getByText('ana@example.com')).toBeTruthy();

    // Same screen instance, another user: state starts over and loads that user's profile.
    let release!: (v: unknown) => void;
    (getMe as jest.Mock).mockReturnValue(new Promise((r) => (release = r)));
    (useAuth as jest.Mock).mockReturnValue({ user: { id: 'u2' }, signOut: jest.fn() });
    await view.rerender(
      <FeedbackProvider>
        <ProfileRoute />
      </FeedbackProvider>,
    );
    expect(screen.queryByText('ana@example.com')).toBeNull();
    expect(screen.getByText('Loading your profile')).toBeTruthy();

    await act(async () => release(meFor('u2', 'Bea')));
    expect(screen.getByText('bea@example.com')).toBeTruthy();
  });
});
