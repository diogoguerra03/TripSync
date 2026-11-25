import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { ApiError } from '@/api/client';
import { getMe, type Me } from '@/api/me';
import { QueryProvider } from '@/api/QueryProvider';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { useAuth } from '@/features/auth/AuthProvider';

import { meKeys, useCurrentUser } from './useCurrentUser';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/api/me', () => ({ getMe: jest.fn() }));

const meFor = (id: string, over: Partial<Me> = {}): Me => ({
  id,
  email: `${id}@example.com`,
  displayName: `Name of ${id}`,
  createdAt: '2026-01-01T00:00:00Z',
  username: null,
  usernameRequired: true,
  usernameChangeableAt: null,
  ...over,
});

const authAs = (userId: string | null) =>
  (useAuth as jest.Mock).mockReturnValue({
    status: userId ? 'signedIn' : 'signedOut',
    user: userId ? { id: userId } : null,
  });

function Show() {
  const { data, isPending, isError } = useCurrentUser();
  if (isError) return <Text>error</Text>;
  if (isPending || !data) return <Text>pending</Text>;
  return (
    <Text>{`${data.id}|${data.username}|${data.usernameRequired}|${data.usernameChangeableAt}`}</Text>
  );
}

let client: QueryClient;
beforeEach(() => {
  (useAuth as jest.Mock).mockReset();
  (getMe as jest.Mock).mockReset();
  client = createQueryClient({ retryDelay: 0 });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

const withClient = () => (
  <QueryClientProvider client={client}>
    <Show />
  </QueryClientProvider>
);

describe('useCurrentUser', () => {
  it('has a key scoped by the immutable user id', () => {
    expect(meKeys.current('u1')).toEqual(['me', 'u1']);
    expect(meKeys.current('u1')).not.toEqual(meKeys.current('u2'));
  });

  it('requests /me for the signed-in user, bound to that user id, and exposes the username fields', async () => {
    authAs('u1');
    (getMe as jest.Mock).mockResolvedValue(
      meFor('u1', {
        username: 'ana.s',
        usernameRequired: false,
        usernameChangeableAt: '2026-03-01T00:00:00Z',
      }),
    );
    await render(withClient());
    expect(await screen.findByText('u1|ana.s|false|2026-03-01T00:00:00Z')).toBeTruthy();
    expect(getMe).toHaveBeenCalledTimes(1);
    expect((getMe as jest.Mock).mock.calls[0][1]).toBe('u1');
    expect(client.getQueryData(['me', 'u1'])).toMatchObject({ id: 'u1' });
  });

  it('exposes a user without a username as required', async () => {
    authAs('u1');
    (getMe as jest.Mock).mockResolvedValue(meFor('u1'));
    await render(withClient());
    expect(await screen.findByText('u1|null|true|null')).toBeTruthy();
  });

  it('does not request /me, and fetches nothing, when nobody is signed in', async () => {
    authAs(null);
    await render(withClient());
    expect(screen.getByText('pending')).toBeTruthy();
    expect(getMe).not.toHaveBeenCalled();
    const fetching = client
      .getQueryCache()
      .getAll()
      .filter((q) => q.state.fetchStatus !== 'idle');
    expect(fetching).toHaveLength(0);
  });

  it('a failed request is an error, never an empty user', async () => {
    authAs('u1');
    (getMe as jest.Mock).mockRejectedValue(new ApiError('http', 500, 'boom'));
    await render(withClient());
    expect(await screen.findByText('error')).toBeTruthy();
    expect(client.getQueryData(['me', 'u1'])).toBeUndefined();
  });

  it('account B never sees account A data, not even before the answer for B arrives', async () => {
    authAs('u1');
    (getMe as jest.Mock).mockResolvedValue(meFor('u1', { username: 'alice' }));
    const view = await render(withClient());
    expect(await screen.findByText('u1|alice|true|null')).toBeTruthy();

    let release!: (v: Me) => void;
    (getMe as jest.Mock).mockReturnValue(new Promise<Me>((r) => (release = r)));
    authAs('u2');
    await act(async () => view.rerender(withClient()));
    expect(screen.queryByText(/alice/)).toBeNull();
    expect(screen.getByText('pending')).toBeTruthy();

    await act(async () => release(meFor('u2', { username: 'bob' })));
    expect(await screen.findByText('u2|bob|true|null')).toBeTruthy();
  });
});

describe('current user in QueryProvider', () => {
  const tree = () => (
    <QueryProvider>
      <Show />
      <Show />
    </QueryProvider>
  );

  it('is requested once per sign-in however many components read it, and dropped on sign-out', async () => {
    authAs('u1');
    (getMe as jest.Mock).mockResolvedValue(meFor('u1'));
    const view = await render(tree());
    await waitFor(() => expect(screen.getAllByText('u1|null|true|null')).toHaveLength(2));
    expect(getMe).toHaveBeenCalledTimes(1);

    authAs(null);
    await act(async () => view.rerender(tree()));
    expect(getMe).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/u1\|/)).toBeNull();
  });

  it('a different account signing in gets its own request and entry', async () => {
    authAs('u1');
    (getMe as jest.Mock).mockResolvedValue(meFor('u1', { username: 'alice' }));
    const view = await render(tree());
    await waitFor(() => expect(screen.getAllByText(/alice/)).toHaveLength(2));

    (getMe as jest.Mock).mockResolvedValue(meFor('u2', { username: 'bob' }));
    authAs('u2');
    await act(async () => view.rerender(tree()));
    await waitFor(() => expect(screen.getAllByText(/bob/)).toHaveLength(2));
    expect(screen.queryByText(/alice/)).toBeNull();
    expect(getMe).toHaveBeenCalledTimes(2);
    expect((getMe as jest.Mock).mock.calls[1][1]).toBe('u2');
  });
});
