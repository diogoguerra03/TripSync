import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { ApiError } from '@/api/client';
import { getMe, setUsername, updateMe, type Me } from '@/api/me';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { FeedbackProvider } from '@/components/feedback';
import { useAuth } from '@/features/auth/AuthProvider';
import { ProfileScreen } from '@/features/profile/ProfileScreen';
import { completeMe } from '@/features/profile/seedCurrentUser';

jest.mock('@/api/me', () => ({ getMe: jest.fn(), updateMe: jest.fn(), setUsername: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/components/ApiStatus', () => ({ ApiStatus: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const getMeMock = getMe as jest.Mock;
const setUsernameMock = setUsername as jest.Mock;
const updateMeMock = updateMe as jest.Mock;

/** A fixed "now": nothing here depends on the real date. */
const NOW = new Date('2026-06-01T12:00:00Z');
// Built in local time (noon): the formatted day does not depend on the machine's time zone.
const PAST = new Date(2026, 4, 1, 12).toISOString();
const FUTURE = new Date(2026, 11, 24, 12).toISOString();

const meWith = (id: string, over: Partial<Me> = {}) =>
  completeMe(id, { username: 'ana.s', ...over });

let client: QueryClient;
const authAs = (id: string | null) =>
  (useAuth as jest.Mock).mockReturnValue({
    status: id ? 'signedIn' : 'signedOut',
    user: id ? { id } : null,
    signOut: jest.fn(),
  });

function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <FeedbackProvider>{children}</FeedbackProvider>
    </QueryClientProvider>
  );
}

async function renderProfile(me: Me, id = 'u1') {
  authAs(id);
  getMeMock.mockResolvedValue(me);
  const view = await render(
    <Providers>
      <ProfileScreen key={id} now={NOW} />
    </Providers>,
  );
  await screen.findByText('Username');
  return view;
}

const open = async () => {
  await fireEvent.press(screen.getByRole('button', { name: 'Change username' }));
  return screen.findByLabelText('New username');
};
const submit = async (value: string) => {
  await fireEvent.changeText(await open(), value);
  await fireEvent.press(screen.getByRole('button', { name: 'Save username' }));
};

beforeEach(() => {
  jest.resetAllMocks();
  client = createQueryClient({ retryDelay: 0 });
});
afterEach(() => clearQueryClient(client));

describe('username on the profile', () => {
  it('shows @username for presentation while the stored value has no @', async () => {
    await renderProfile(meWith('u1'));
    expect(screen.getByText('@ana.s')).toBeTruthy();
    expect(screen.getByLabelText('Username: ana.s')).toBeTruthy();
    expect(client.getQueryData<Me>(['me', 'u1'])?.username).toBe('ana.s');
  });

  it('does not invent a username when there is none, and offers no change', async () => {
    await renderProfile(meWith('u1', { username: null, usernameRequired: true }));
    expect(screen.getByText('Not set')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change username' })).toBeNull();
  });
});

describe('cooldown from the server timestamp', () => {
  it('null (never renamed): the change action is available', async () => {
    await renderProfile(meWith('u1', { usernameChangeableAt: null }));
    const button = screen.getByRole('button', { name: 'Change username' });
    expect(button.props.accessibilityState?.disabled).toBeFalsy();
    expect(screen.queryByText(/You can change your username again/)).toBeNull();
  });

  it('a past timestamp: the cooldown is over', async () => {
    await renderProfile(meWith('u1', { usernameChangeableAt: PAST }));
    expect(
      screen.getByRole('button', { name: 'Change username' }).props.accessibilityState?.disabled,
    ).toBeFalsy();
    expect(screen.queryByText(/You can change your username again/)).toBeNull();
  });

  it('exactly now: allowed (the instant has been reached)', async () => {
    await renderProfile(meWith('u1', { usernameChangeableAt: NOW.toISOString() }));
    expect(
      screen.getByRole('button', { name: 'Change username' }).props.accessibilityState?.disabled,
    ).toBeFalsy();
  });

  it('a future timestamp: disabled, with the date taken from the server value (no 30-day maths)', async () => {
    await renderProfile(meWith('u1', { usernameChangeableAt: FUTURE }));
    expect(
      screen.getByText('You can change your username again on 24 December 2026.'),
    ).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Change username' });
    expect(button.props.accessibilityState?.disabled).toBe(true);
    expect(button.props.accessibilityHint).toMatch(/24 December 2026/);
    await fireEvent.press(button);
    expect(screen.queryByLabelText('New username')).toBeNull();
  });

  it('shows whatever date the server sent, even one that is not 30 days after anything local', async () => {
    await renderProfile(
      meWith('u1', { usernameChangeableAt: new Date(2026, 5, 2, 12).toISOString() }),
    );
    expect(screen.getByText('You can change your username again on 2 June 2026.')).toBeTruthy();
  });
});

describe('changing the username', () => {
  it('opens the form with the current username visible and the rules as a hint', async () => {
    await renderProfile(meWith('u1'));
    expect(await open()).toBeTruthy();
    expect(screen.getByText('@ana.s')).toBeTruthy();
    expect(screen.getByText(/3 to 30 characters/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel changing username' })).toBeTruthy();
  });

  it('cancel closes it without sending anything', async () => {
    await renderProfile(meWith('u1'));
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel changing username' }));
    expect(screen.queryByLabelText('New username')).toBeNull();
    expect(setUsernameMock).not.toHaveBeenCalled();
  });

  it('PUTs for this user, shows the new name and cooldown from the answer, and makes no GET', async () => {
    await renderProfile(meWith('u1'));
    setUsernameMock.mockResolvedValue(
      meWith('u1', { username: 'bea', usernameChangeableAt: FUTURE }),
    );
    await submit('  Bea ');

    expect(await screen.findByText('@bea')).toBeTruthy();
    expect(setUsernameMock).toHaveBeenCalledWith('Bea', undefined, 'u1');
    expect(client.getQueryData<Me>(['me', 'u1'])).toMatchObject({
      username: 'bea',
      usernameChangeableAt: FUTURE,
      usernameRequired: false, // trusted from the server: the F2 gate stays open
    });
    expect(
      screen.getByText('You can change your username again on 24 December 2026.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('New username')).toBeNull();
    expect(getMeMock).toHaveBeenCalledTimes(1);
  });

  it('the same name cannot be saved, so nothing is sent and nothing fails', async () => {
    await renderProfile(meWith('u1'));
    await fireEvent.changeText(await open(), ' ANA.S ');
    const save = screen.getByRole('button', { name: 'Save username' });
    expect(save.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(save);
    expect(setUsernameMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/available|Something went wrong/)).toBeNull();
  });

  it('an empty input is refused locally', async () => {
    await renderProfile(meWith('u1'));
    await submit('   ');
    expect(screen.getByText('Enter a username.')).toBeTruthy();
    expect(setUsernameMock).not.toHaveBeenCalled();
  });

  it('taken and reserved read the same neutral way, and the profile is unchanged', async () => {
    await renderProfile(meWith('u1'));
    setUsernameMock.mockRejectedValue(
      new ApiError('http', 409, 'Conflict', { code: 'username_unavailable' }),
    );
    await submit('admin');
    expect(await screen.findByText("That username isn't available.")).toBeTruthy();
    expect(screen.getByText('@ana.s')).toBeTruthy();
    expect(screen.getByLabelText('New username')).toBeTruthy();
  });

  it('a 400 shows the field message without echoing the input', async () => {
    await renderProfile(meWith('u1'));
    setUsernameMock.mockRejectedValue(
      new ApiError('http', 400, 'Validation failed.', {
        fieldErrors: [{ field: 'username', message: 'must be 3 to 30 characters long' }],
      }),
    );
    await submit('ab');
    expect(await screen.findByText('Username must be 3 to 30 characters long.')).toBeTruthy();
    expect(screen.queryByText(/^ab$/)).toBeNull();
  });

  it('a cooldown answer keeps the flow open, shows the server date and locks the action', async () => {
    await renderProfile(meWith('u1', { usernameChangeableAt: null }));
    setUsernameMock.mockRejectedValue(
      new ApiError('http', 409, 'Conflict', {
        code: 'username_change_cooldown',
        nextChangeAt: FUTURE,
      }),
    );
    await submit('bea');
    expect(
      await screen.findAllByText('You can change your username again on 24 December 2026.'),
    ).not.toHaveLength(0);
    expect(client.getQueryData<Me>(['me', 'u1'])?.usernameChangeableAt).toBe(FUTURE);
    expect(client.getQueryData<Me>(['me', 'u1'])?.username).toBe('ana.s');
    // Locked now: Save cannot repeat the refused request.
    expect(
      screen.getByRole('button', { name: 'Save username' }).props.accessibilityState?.disabled,
    ).toBe(true);
    expect(getMeMock).toHaveBeenCalledTimes(1);
  });

  it('a state change is neutral and the profile is read once more (no loop)', async () => {
    await renderProfile(meWith('u1'));
    setUsernameMock.mockRejectedValue(
      new ApiError('http', 409, 'Conflict', { code: 'username_state_changed' }),
    );
    getMeMock.mockResolvedValue(meWith('u1', { username: 'other' }));
    await submit('bea');
    expect(
      await screen.findByText('Your account changed while this was being saved. Please try again.'),
    ).toBeTruthy();
    await screen.findByText('@other');
    expect(getMeMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['429', new ApiError('http', 429, 'x', { retryAfterSeconds: 90 }), /Try again in/],
    ['403', new ApiError('http', 403, 'x'), /couldn't verify your email/],
    ['offline', new ApiError('network', 0, 'x'), /Could not reach the server/],
    ['5xx', new ApiError('http', 500, 'x'), /Something went wrong on our side/],
  ])('%s is recoverable and keeps the loaded profile', async (_n, error, message) => {
    await renderProfile(meWith('u1'));
    setUsernameMock.mockRejectedValueOnce(error);
    await submit('bea');
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByText('@ana.s')).toBeTruthy();
    expect(client.getQueryData<Me>(['me', 'u1'])?.username).toBe('ana.s');

    setUsernameMock.mockResolvedValue(meWith('u1', { username: 'bea' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save username' }));
    expect(await screen.findByText('@bea')).toBeTruthy();
  });

  it('a read that started before the save cannot overwrite the new name', async () => {
    await renderProfile(meWith('u1'));
    let finish!: (me: Me) => void;
    setUsernameMock.mockReturnValue(new Promise<Me>((r) => (finish = r)));
    await submit('bea');

    let staleRead!: (me: Me) => void;
    getMeMock.mockReturnValue(new Promise<Me>((r) => (staleRead = r)));
    await act(async () => {
      void client.refetchQueries({ queryKey: ['me', 'u1'] });
    });
    await act(async () => finish(meWith('u1', { username: 'bea' })));
    expect(await screen.findByText('@bea')).toBeTruthy();

    await act(async () => staleRead(meWith('u1', { username: 'ana.s' })));
    expect(screen.getByText('@bea')).toBeTruthy();
  });
});

describe('two saves of the same user', () => {
  it('an older display-name answer does not bring the old username back', async () => {
    await renderProfile(meWith('u1', { displayName: 'Ana' }));
    let finishName!: (me: Me) => void;
    updateMeMock.mockReturnValue(new Promise<Me>((r) => (finishName = r)));
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'Bea');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));

    setUsernameMock.mockResolvedValue(
      meWith('u1', { username: 'bea', usernameChangeableAt: FUTURE }),
    );
    await submit('bea');
    expect(await screen.findByText('@bea')).toBeTruthy();

    // The display-name answer was computed before the rename: it still carries the old username.
    await act(async () => finishName(meWith('u1', { displayName: 'Bea' })));
    const stored = client.getQueryData<Me>(['me', 'u1']);
    expect(stored).toMatchObject({
      displayName: 'Bea',
      username: 'bea',
      usernameChangeableAt: FUTURE,
    });
    expect(screen.getByText('@bea')).toBeTruthy();
  });
});

describe('account switch and logout', () => {
  it('shows no success message for a rename answered after the screen is gone', async () => {
    const view = await renderProfile(meWith('u1'));
    let finish!: (me: Me) => void;
    setUsernameMock.mockReturnValue(new Promise<Me>((r) => (finish = r)));
    await submit('bea');
    await view.unmount();
    await act(async () => finish(meWith('u1', { username: 'bea' })));
    expect(screen.queryByText('Username updated')).toBeNull();
  });

  it('a late answer of account A cannot update account B', async () => {
    const view = await renderProfile(meWith('u1'));
    let finish!: (me: Me) => void;
    setUsernameMock.mockReturnValue(new Promise<Me>((r) => (finish = r)));
    await submit('bea');

    // Account B signs in on the same screen (a new key, so no form state is carried over).
    client.setQueryData(['me', 'u2'], meWith('u2', { username: 'zed' }));
    authAs('u2');
    getMeMock.mockResolvedValue(meWith('u2', { username: 'zed' }));
    await view.rerender(
      <Providers>
        <ProfileScreen key="u2" now={NOW} />
      </Providers>,
    );
    expect(await screen.findByText('@zed')).toBeTruthy();
    expect(screen.queryByLabelText('New username')).toBeNull();

    await act(async () => finish(meWith('u1', { username: 'bea' })));
    expect(screen.getByText('@zed')).toBeTruthy();
    expect(screen.queryByText('@bea')).toBeNull();
    expect(client.getQueryData<Me>(['me', 'u2'])?.username).toBe('zed');
  });

  it('after logout (cache cleared) a late answer brings nothing back', async () => {
    await renderProfile(meWith('u1'));
    let finish!: (me: Me) => void;
    setUsernameMock.mockReturnValue(new Promise<Me>((r) => (finish = r)));
    await submit('bea');

    await act(async () => clearQueryClient(client));
    await act(async () => finish(meWith('u1', { username: 'bea' })));
    expect(client.getQueryData(['me', 'u1'])).toBeUndefined();
    expect(
      client
        .getQueryCache()
        .getAll()
        .filter((q) => q.state.data !== undefined),
    ).toHaveLength(0);
  });
});
