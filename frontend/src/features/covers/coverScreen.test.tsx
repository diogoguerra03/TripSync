import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
  within,
} from 'expo-router/testing-library';
import { router } from 'expo-router';
import { Dimensions, Linking, Text } from 'react-native';

import { ApiError } from '@/api/client';
import { removeCover, searchCovers, selectCover } from '@/api/covers';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripCoverRoute from '@/app/(tabs)/trips/[id]/cover';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { memberKeys } from '@/features/members/memberKeys';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { tripKeys } from '@/features/trips/useTrips';

import { coverFixture as cover } from './testFixtures';

/**
 * The cover dialog and what it changes, with the real router, trip page and caches. Only the
 * network and the session are faked: nothing here can reach the provider.
 */

let mockUserId = 'user-1';
const mockSubscribers = new Set<() => void>();
/**
 * The scroll view's `refreshControl` prop is a React element (it points back at its owner, so it
 * cannot be serialised). Only that element is dropped, and only under that key: every other prop and
 * every rendered text, URL and attribute stays in the serialisation these assertions search.
 */
const withoutRefreshControl = (key: string, value: unknown) =>
  key === 'refreshControl' && typeof value === 'object' && value !== null && '$$typeof' in value
    ? undefined
    : value;

jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => {
    const id = jest.requireActual('react').useSyncExternalStore(
      (changed: () => void) => {
        mockSubscribers.add(changed);
        return () => mockSubscribers.delete(changed);
      },
      () => mockUserId,
      () => mockUserId,
    );
    return { status: 'signedIn', user: { id, email: `${id}@x.com` }, error: null, notice: null };
  },
}));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/invitations', () => ({ listMyInvitations: async () => [] }));
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));
jest.mock('@/api/covers', () => ({
  searchCovers: jest.fn(),
  selectCover: jest.fn(),
  removeCover: jest.fn(),
}));

const searchMock = searchCovers as jest.Mock;
const selectMock = selectCover as jest.Mock;
const removeMock = removeCover as jest.Mock;
const getMock = getTrip as jest.Mock;

const owned: TripDto = {
  id: 't1',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2099-03-12',
  endDate: '2099-03-18',
  description: null,
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  role: 'OWNER',
  memberCount: 2,
  cover: null,
};

let server: TripDto = owned;
let client = createQueryClient({ retryDelay: 0 });

function Root() {
  return (
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RootNavigator />
      </FeedbackProvider>
    </QueryClientProvider>
  );
}
const slot = () => {
  const { Slot } = jest.requireActual('expo-router');
  return <Slot />;
};
const routes = {
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': slot,
  '(auth)/login': () => <Text>login</Text>,
  '(tabs)/_layout': slot,
  '(tabs)/index': () => <Text>my trips</Text>,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/cover': TripCoverRoute,
};

const page = (ids: string[], number = 1, totalPages = 1) => ({
  items: ids.map((id) => cover(id)),
  page: number,
  totalPages,
});
const refusal = (status: number, code: string, retryAfterSeconds?: number) =>
  new ApiError('http', status, 'x', { code, retryAfterSeconds });
const lost = () => new ApiError('http', 404, 'x', { detail: 'Trip not found.' });

beforeEach(() => {
  [searchMock, selectMock, removeMock, getMock].forEach((m) => m.mockReset());
  (listTrips as jest.Mock).mockReset();
  mockUserId = 'user-1';
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  server = owned;
  (listTrips as jest.Mock).mockImplementation(async () => [server]);
  getMock.mockImplementation(async () => server);
  searchMock.mockImplementation(async () => page(['a', 'b']));
  selectMock.mockImplementation(async (_t, id: string) => {
    server = { ...server, cover: cover(id), coverUnreadable: undefined };
    return server;
  });
  removeMock.mockImplementation(async () => {
    server = { ...server, cover: null, coverUnreadable: undefined };
    return server;
  });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  jest.restoreAllMocks();
});

/** From the trip's page into the dialog, as an owner would. */
async function openDialog(label: 'Add cover' | 'Change cover' = 'Add cover') {
  await renderRouter(routes, { initialUrl: '/trips/t1' });
  await fireEvent.press(await screen.findByRole('link', { name: label }));
  await screen.findByLabelText('Search photos');
}
const dialog = () => within(screen.getByTestId('modal-dialog'));
const button = (name: string) => dialog().getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));
const field = () => screen.getByLabelText('Search photos');
const tile = (id: string) => dialog().queryByRole('radio', { name: new RegExp(`by Author ${id}`) });
const pick = (id: string) => fireEvent.press(tile(id)!);
const search = async () => {
  await press('Search');
  await act(async () => {});
};
const disabled = (name: string) => button(name).props.accessibilityState.disabled === true;
const closed = () => waitFor(() => expect(screen.queryByTestId('modal-dialog')).toBeNull());
const cached = () => client.getQueryData<TripDto>(tripKeys.detail('user-1', 't1'));

describe('searching', () => {
  it('starts with the destination and asks nothing on opening or while typing', async () => {
    await openDialog();

    expect(field().props.value).toBe('Lisbon Portugal');
    expect(screen.getByText('Press Search to see photos.')).toBeTruthy();
    await fireEvent.changeText(field(), 'Lisbon tram');
    await fireEvent(field(), 'focus');
    expect(searchMock).not.toHaveBeenCalled();
    expect(disabled('Save cover')).toBe(true);
  });

  it('searches on the button or Enter, once for the same words, and never saves by Enter', async () => {
    let answer!: (value: unknown) => void;
    searchMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await openDialog();

    await press('Search');
    expect(screen.getByText('Searching…')).toBeTruthy();
    await fireEvent(field(), 'submitEditing');
    await press('Search');
    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(searchMock.mock.calls[0].slice(0, 2)).toEqual([
      't1',
      { query: 'Lisbon Portugal', page: 1 },
    ]);
    expect(searchMock.mock.calls[0][3]).toBe('user-1');

    await act(async () => answer(page(['a'])));
    await pick('a');
    await fireEvent(field(), 'submitEditing');
    await act(async () => {});
    expect(selectMock).not.toHaveBeenCalled();
  });

  it('refuses words too short to search without asking', async () => {
    await openDialog();
    await fireEvent.changeText(field(), ' a ');
    await search();
    expect(screen.getByText('Type 2 to 100 characters to search.')).toBeTruthy();
    expect(searchMock).not.toHaveBeenCalled();
  });

  it('says when nothing was found', async () => {
    searchMock.mockResolvedValue(page([], 1, 0));
    await openDialog();
    await search();
    expect(screen.getByText('No photos found. Try other words.')).toBeTruthy();
    expect(dialog().queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('appends further pages without repeating a photo, up to the last, and restarts for new words', async () => {
    searchMock
      .mockResolvedValueOnce(page(['a', 'b'], 1, 2))
      .mockResolvedValueOnce(page(['b', 'c'], 2, 2))
      .mockResolvedValue(page(['z'], 1, 1));
    await openDialog();
    await search();
    await pick('a');

    await press('Load more');
    await act(async () => {});

    expect(searchMock.mock.calls[1][1]).toEqual({ query: 'Lisbon Portugal', page: 2 });
    expect(dialog().getAllByRole('radio')).toHaveLength(3);
    expect(tile('a')!.props.accessibilityState.checked).toBe(true);
    expect(dialog().queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(disabled('No more photos')).toBe(true);
    expect(screen.getByText('3 photos')).toBeTruthy();

    await fireEvent.changeText(field(), 'Porto');
    await search();
    expect(searchMock.mock.calls[2][1]).toEqual({ query: 'Porto', page: 1 });
    expect(dialog().getAllByRole('radio')).toHaveLength(1);
    expect(disabled('Save cover')).toBe(true);
  });

  it('keeps what is shown when a further page fails', async () => {
    searchMock
      .mockResolvedValueOnce(page(['a'], 1, 3))
      .mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await openDialog();
    await search();
    await press('Load more');
    await act(async () => {});

    expect(tile('a')).toBeTruthy();
    expect(screen.getByText(/Check your connection/)).toBeTruthy();
    expect(button('Load more')).toBeTruthy();
  });

  it('never uses the answer of a search that newer words replaced', async () => {
    const answers: ((value: unknown) => void)[] = [];
    searchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    await openDialog();
    await press('Search');
    await fireEvent.changeText(field(), 'Porto');
    await fireEvent(field(), 'submitEditing');
    expect(searchMock).toHaveBeenCalledTimes(2);
    expect((searchMock.mock.calls[0][2] as AbortSignal).aborted).toBe(true);

    await act(async () => answers[1](page(['new'])));
    await act(async () => answers[0](page(['old'])));

    expect(tile('new')).toBeTruthy();
    expect(tile('old')).toBeNull();
  });

  it('waits as long as a refusal says, also after the dialog is opened again', async () => {
    searchMock.mockRejectedValue(refusal(429, 'cover_search_throttled', 600));
    await openDialog();
    await search();

    expect(screen.getByText(/Try again in about 10 minutes/)).toBeTruthy();
    await search();
    expect(searchMock).toHaveBeenCalledTimes(1);

    await press('Cancel');
    await closed();
    await fireEvent.press(screen.getByRole('link', { name: 'Add cover' }));
    await screen.findByLabelText('Search photos');
    expect(screen.getByText(/Try again in about 10 minutes/)).toBeTruthy();
    await search();
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [refusal(503, 'cover_unavailable'), /unavailable right now/],
    [new ApiError('timeout', 0, 'x'), /Check your connection/],
  ])('says what failed and tries again only when asked', async (error, text) => {
    searchMock.mockRejectedValueOnce(error);
    await openDialog();
    await search();

    expect(screen.getByText(text)).toBeTruthy();
    expect(searchMock).toHaveBeenCalledTimes(1);
    await search();
    expect(tile('a')).toBeTruthy();
    expect(searchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [lost(), 'Trip not found'],
    [new ApiError('http', 403, 'x'), 'Only the owner can change the cover'],
  ])('stops when the trip or the ownership is gone', async (error, title) => {
    searchMock.mockRejectedValue(error);
    await openDialog();
    await search();

    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.queryByLabelText('Search photos')).toBeNull();
  });

  it('carries nothing over to another account', async () => {
    let signal!: AbortSignal;
    await openDialog();
    await search();
    await pick('a');
    searchMock.mockImplementation((_t, _i, s: AbortSignal) => {
      signal = s;
      return new Promise(() => {});
    });
    await fireEvent.changeText(field(), 'Porto');
    await press('Search');

    server = { ...owned, ownerId: 'user-2' };
    await act(async () => {
      mockUserId = 'user-2';
      mockSubscribers.forEach((changed) => changed());
    });

    expect(signal.aborted).toBe(true);
    expect(tile('a')).toBeNull();
    expect(screen.queryByDisplayValue('Porto')).toBeNull();
  });
});

describe('saving', () => {
  it('changes nothing by selecting, and nothing by cancelling', async () => {
    await openDialog();
    await search();
    await pick('a');

    expect(tile('a')!.props.accessibilityState.checked).toBe(true);
    expect(tile('b')!.props.accessibilityState.checked).toBe(false);
    expect(screen.getByText('Selected photo by Author a.')).toBeTruthy();
    await press('Cancel');
    await closed();

    expect(selectMock).not.toHaveBeenCalled();
    expect(cached()?.cover).toBeNull();
  });

  it('saves the id once, returns to the Overview and updates both caches', async () => {
    let answer!: () => void;
    selectMock.mockImplementation((_t, id: string) => {
      server = { ...server, cover: cover(id) };
      return new Promise((resolve) => (answer = () => resolve(server)));
    });
    await openDialog();
    client.setQueryData(tripKeys.list('user-1'), [owned]);
    await search();
    await pick('b');

    await press('Save cover');
    await press('Save cover');
    expect(selectMock).toHaveBeenCalledTimes(1);
    expect(selectMock).toHaveBeenCalledWith('t1', 'b', 'user-1');
    // Held while it runs.
    await press('Cancel');
    expect(screen.getByTestId('modal-dialog')).toBeTruthy();

    await act(async () => answer());
    await closed();

    expect(await screen.findByText('Cover saved')).toBeTruthy();
    expect(cached()?.cover?.photoId).toBe('b');
    expect(client.getQueryData<TripDto[]>(tripKeys.list('user-1'))?.[0].cover?.photoId).toBe('b');
    expect(screen.getByRole('link', { name: 'Change cover' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Author b' })).toBeTruthy();
  });

  it('replaces a cover, and the one already there is not a change', async () => {
    server = { ...owned, cover: cover('a') };
    await openDialog('Change cover');
    await search();

    await fireEvent.press(dialog().getByRole('radio', { name: /Author a, current cover/ }));
    expect(screen.getByText('This photo is already the cover.')).toBeTruthy();
    expect(disabled('Save cover')).toBe(true);
    await pick('b');
    await press('Save cover');
    await closed();
    expect(cached()?.cover?.photoId).toBe('b');
  });

  it.each([
    refusal(503, 'cover_unavailable'),
    refusal(503, 'cover_busy', undefined),
    new ApiError('http', 400, 'x'),
  ])('keeps the selection and the results after a definite failure %#', async (error) => {
    selectMock.mockRejectedValueOnce(error);
    await openDialog();
    await search();
    await pick('a');
    const reads = getMock.mock.calls.length;
    await press('Save cover');
    await act(async () => {});

    expect(screen.getByTestId('modal-dialog')).toBeTruthy();
    expect(tile('a')!.props.accessibilityState.checked).toBe(true);
    expect(tile('b')).toBeTruthy();
    expect(disabled('Save cover')).toBe(false);
    expect(screen.queryByText('Cover saved')).toBeNull();
    // A refusal made before anything is saved is not looked up.
    expect(getMock).toHaveBeenCalledTimes(reads);
  });

  it('will not save again a photo the provider no longer has', async () => {
    selectMock.mockRejectedValue(refusal(409, 'cover_photo_unavailable'));
    await openDialog();
    await search();
    await pick('a');
    await press('Save cover');
    await act(async () => {});

    expect(screen.getByText("That photo can't be used any more. Choose another one.")).toBeTruthy();
    expect(disabled('Save cover')).toBe(true);
    expect(screen.queryByText('Trip not found')).toBeNull();
    await pick('b');
    expect(disabled('Save cover')).toBe(false);
  });

  it.each([
    new ApiError('timeout', 0, 'x'),
    new ApiError('http', 500, 'x'),
    new ApiError('invalid_response', 200, 'x'),
  ])('reads the trip after an unclear answer and reports what it has %#', async (error) => {
    selectMock.mockImplementationOnce(async () => {
      server = { ...server, cover: cover('a') };
      throw error;
    });
    await openDialog();
    await search();
    await pick('a');
    await press('Save cover');
    await closed();

    expect(await screen.findByText('Cover saved')).toBeTruthy();
    expect(selectMock).toHaveBeenCalledTimes(1);
  });

  it('does not claim success when the trip has another cover', async () => {
    selectMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    server = { ...owned, cover: cover('other') };
    await openDialog('Change cover');
    await search();
    await pick('a');
    await press('Save cover');
    await act(async () => {});

    expect(screen.getByText('That cover is not on the server. You can save again.')).toBeTruthy();
    expect(screen.queryByText('Cover saved')).toBeNull();
    expect(tile('a')!.props.accessibilityState.checked).toBe(true);
  });

  it('offers only a check while nothing can be read, and sends nothing again', async () => {
    selectMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await openDialog();
    await search();
    await pick('a');
    getMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await press('Save cover');
    await waitFor(() => expect(button('Check again')).toBeTruthy());
    expect(dialog().queryByRole('button', { name: 'Save cover' })).toBeNull();

    server = { ...owned, cover: cover('a') };
    getMock.mockImplementation(async () => server);
    await press('Check again');
    await closed();

    expect(selectMock).toHaveBeenCalledTimes(1);
    expect(cached()?.cover?.photoId).toBe('a');
  });

  it('stays unconfirmed, and says so, through a new search and another pick', async () => {
    selectMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await openDialog();
    await search();
    await pick('a');
    getMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await press('Save cover');
    await waitFor(() => expect(button('Check again')).toBeTruthy());

    await fireEvent.changeText(field(), 'Porto');
    await search();
    await pick('b');

    expect(screen.getByText(/We couldn't confirm what happened/)).toBeTruthy();
    expect(button('Check again')).toBeTruthy();
    expect(dialog().queryByRole('button', { name: 'Save cover' })).toBeNull();
  });

  it('lets go of a pick when the same words are searched again', async () => {
    await openDialog();
    await search();
    await pick('a');
    searchMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await search();

    expect(screen.queryByText('Selected photo by Author a.')).toBeNull();
    expect(disabled('Save cover')).toBe(true);
  });

  it.each([
    [lost(), 'Trip not found'],
    [new ApiError('http', 403, 'x'), 'Only the owner can change the cover'],
  ])('stops when the trip or the ownership went before saving', async (error, title) => {
    selectMock.mockRejectedValue(error);
    await openDialog();
    await search();
    await pick('a');
    await press('Save cover');

    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.queryByText('Cover saved')).toBeNull();
  });
});

describe('removing', () => {
  const confirm = (name: string) =>
    fireEvent.press(within(screen.getByTestId('alert-dialog')).getByRole('button', { name }));

  it('asks first, removes without any search, and brings the fallback back', async () => {
    server = { ...owned, cover: cover('a') };
    await openDialog('Change cover');

    await press('Remove cover');
    await confirm('Keep cover');
    expect(removeMock).not.toHaveBeenCalled();

    await press('Remove cover');
    await confirm('Remove cover');
    await closed();

    expect(removeMock).toHaveBeenCalledWith('t1', 'user-1');
    expect(searchMock).not.toHaveBeenCalled();
    expect(cached()?.cover).toBeNull();
    expect(cached()?.name).toBe('Spring in Lisbon');
    expect(screen.queryByTestId('cover-banner')).toBeNull();
    expect(screen.getByRole('link', { name: 'Add cover' })).toBeTruthy();
  });

  it('is not offered without a cover, and says so when it did not happen', async () => {
    await openDialog();
    expect(dialog().queryByRole('button', { name: 'Remove cover' })).toBeNull();
    await cleanup();
    clearQueryClient(client);
    client = createQueryClient({ retryDelay: 0 });
    seedCurrentUsers(client);

    server = { ...owned, cover: cover('a') };
    removeMock.mockRejectedValue(new ApiError('http', 502, 'x'));
    await openDialog('Change cover');
    await press('Remove cover');
    await confirm('Remove cover');

    expect(await screen.findByText(/The cover is still on the server/)).toBeTruthy();
    expect(screen.queryByText('Cover removed')).toBeNull();
  });
});

const toDialog = async () => {
  await openDialog();
  await search();
  await pick('a');
};
const switchAccount = (id: string) =>
  act(async () => {
    mockUserId = id;
    mockSubscribers.forEach((changed) => changed());
  });
const held = () => {
  let answer!: (value: unknown) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { promise, answer, fail };
};

describe('what a write answer must show', () => {
  it('does not claim a save when the answer has another cover', async () => {
    selectMock.mockResolvedValue({ ...owned, cover: cover('other') });
    await toDialog();
    await press('Save cover');
    await act(async () => {});

    expect(screen.getByText('That cover is not on the server. You can save again.')).toBeTruthy();
    expect(screen.queryByText('Cover saved')).toBeNull();
  });

  it('does not claim a removal when the answer still has the cover, and says when it did', async () => {
    server = { ...owned, cover: cover('a') };
    removeMock.mockResolvedValueOnce(server);
    await openDialog('Change cover');
    const confirm = async () => {
      await press('Remove cover');
      await fireEvent.press(
        within(screen.getByTestId('alert-dialog')).getByRole('button', { name: 'Remove cover' }),
      );
      await act(async () => {});
    };
    await confirm();
    expect(screen.getByText(/The cover is still on the server/)).toBeTruthy();
    expect(screen.queryByText('Cover removed')).toBeNull();

    await confirm();
    await closed();
    expect(await screen.findByText('Cover removed')).toBeTruthy();
  });

  it('sends one request for two presses in the same moment', async () => {
    selectMock.mockImplementation(() => new Promise(() => {}));
    await toDialog();
    const save = button('Save cover');
    await act(async () => {
      save.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
      save.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
    });
    await press('Save cover');
    expect(selectMock).toHaveBeenCalledTimes(1);
  });
});

describe('losing the trip or the ownership', () => {
  it('takes a lost trip out of My Trips and goes there', async () => {
    selectMock.mockRejectedValue(lost());
    await toDialog();
    client.setQueryData(tripKeys.list('user-1'), [owned]);
    await press('Save cover');
    await screen.findByText('Trip not found');

    expect(client.getQueryData(tripKeys.list('user-1'))).toEqual([]);
    await press('Back to My Trips');
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('finds a lost trip by the read that follows an unclear answer', async () => {
    selectMock.mockRejectedValue(new ApiError('timeout', 0, 'x'));
    await toDialog();
    client.setQueryData(tripKeys.list('user-1'), [owned]);
    getMock.mockRejectedValue(lost());
    await press('Save cover');

    expect(await screen.findByText('Trip not found')).toBeTruthy();
    expect(client.getQueryData(tripKeys.list('user-1'))).toEqual([]);
  });

  it('has the trip and the members read again after a refusal for the role', async () => {
    selectMock.mockRejectedValue(new ApiError('http', 403, 'x'));
    await toDialog();
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    await press('Save cover');
    await screen.findByText('Only the owner can change the cover');

    const keys = invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
    expect(keys).toEqual(
      expect.arrayContaining([
        JSON.stringify(tripKeys.detail('user-1', 't1')),
        JSON.stringify(tripKeys.list('user-1')),
        JSON.stringify(memberKeys.list('user-1', 't1')),
      ]),
    );
  });

  it('closes to a refusal when the trip read behind it says the role changed', async () => {
    await toDialog();
    await act(async () => {
      client.setQueryData(tripKeys.detail('user-1', 't1'), {
        ...owned,
        role: 'MEMBER',
        ownerId: 'user-9',
      });
    });

    expect(await screen.findByText('Only the owner can change the cover')).toBeTruthy();
    expect(screen.queryByLabelText('Search photos')).toBeNull();
  });

  it.each([
    ['a lost trip', lost()],
    ['the role', new ApiError('http', 403, 'x')],
  ])('learnt from a search, %s leaves nothing stale', async (_what, error) => {
    searchMock.mockRejectedValue(error);
    await openDialog();
    client.setQueryData(tripKeys.list('user-1'), [owned]);
    await search();

    const state = client.getQueryState(tripKeys.list('user-1'));
    expect(error.status === 404 ? state?.data : state?.isInvalidated).toEqual(
      error.status === 404 ? [] : true,
    );
  });

  it('lets no older read of the trip land on a cover just saved', async () => {
    await toDialog();
    const old = held();
    getMock.mockImplementationOnce(() => old.promise);
    void client.refetchQueries({ queryKey: tripKeys.detail('user-1', 't1') });
    await press('Save cover');
    await closed();
    await act(async () => old.answer(owned));

    expect(cached()?.cover?.photoId).toBe('a');
  });
});

describe('while a request runs, or after the dialog has gone', () => {
  it('cannot be closed by Back or by its close button', async () => {
    selectMock.mockImplementation(() => new Promise(() => {}));
    await toDialog();
    await press('Save cover');

    await press('Close');
    await act(async () => router.back());

    expect(screen.getByTestId('modal-dialog')).toBeTruthy();
    expect(screen).toHavePathname('/trips/t1/cover');
  });

  it('says and does nothing for a save that ends under another account', async () => {
    const request = held();
    selectMock.mockImplementation(() => request.promise);
    await toDialog();
    await press('Save cover');
    server = { ...owned, ownerId: 'user-2' };
    await switchAccount('user-2');

    await act(async () => request.answer({ ...owned, cover: cover('a') }));

    expect(screen.queryByText('Cover saved')).toBeNull();
    expect(client.getQueryData<TripDto>(tripKeys.detail('user-2', 't1'))?.cover).toBeFalsy();
  });

  it('ignores the failure of a search that newer words replaced', async () => {
    const first = held();
    searchMock.mockImplementationOnce(() => first.promise);
    await openDialog();
    await press('Search');
    await fireEvent.changeText(field(), 'Porto');
    await search();

    await act(async () => first.fail(new ApiError('network', 0, 'x')));

    expect(tile('a')).toBeTruthy();
    expect(screen.queryByText(/Check your connection/)).toBeNull();
  });

  it('starts afresh for another account, and for another trip', async () => {
    getMock.mockImplementation(async (id: string) => ({
      ...server,
      id,
      ...(id === 't2' ? { destinationCity: 'Porto' } : null),
    }));
    await toDialog();
    await fireEvent.changeText(field(), 'tram');
    await act(async () => router.replace('/trips/t2/cover'));
    await screen.findByDisplayValue('Porto Portugal');
    expect(tile('a')).toBeNull();

    await search();
    await pick('b');
    server = { ...owned, ownerId: 'user-2' };
    await switchAccount('user-2');
    expect(await screen.findByDisplayValue('Porto Portugal')).toBeTruthy();
    expect(tile('b')).toBeNull();
    expect(disabled('Save cover')).toBe(true);
  });
});

describe('cooldowns', () => {
  it('ends by itself when the time has passed', async () => {
    searchMock.mockRejectedValueOnce(refusal(503, 'cover_search_quota_exhausted', 1));
    await openDialog();
    await search();
    expect(screen.getByText(/hourly limit/)).toBeTruthy();

    await waitFor(() => expect(screen.queryByText(/hourly limit/)).toBeNull(), { timeout: 3000 });
    await search();
    expect(searchMock).toHaveBeenCalledTimes(2);
  });

  it('after a refused save, holds saving and searching', async () => {
    selectMock.mockRejectedValue(refusal(429, 'cover_search_throttled', 600));
    await toDialog();
    await press('Save cover');
    await act(async () => {});

    expect(disabled('Save cover')).toBe(true);
    await search();
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it('from a refused search still lets what was found be saved', async () => {
    searchMock
      .mockResolvedValueOnce(page(['a'], 1, 3))
      .mockRejectedValueOnce(refusal(503, 'cover_search_quota_exhausted', 3600));
    await openDialog();
    await search();
    await pick('a');
    await press('Load more');
    await act(async () => {});

    expect(screen.getByText(/hourly limit/)).toBeTruthy();
    expect(disabled('Load more')).toBe(true);
    expect(disabled('Save cover')).toBe(false);
    await press('Save cover');
    await closed();
    expect(selectMock).toHaveBeenCalledWith('t1', 'a', 'user-1');
  });

  it('is said once for a refused save', async () => {
    selectMock.mockRejectedValue(refusal(429, 'cover_search_throttled', 600));
    await toDialog();
    await press('Save cover');
    await act(async () => {});

    expect(screen.getAllByText(/a lot of cover requests/)).toHaveLength(1);
  });

  it('belongs to the account it was learnt for', async () => {
    searchMock.mockRejectedValueOnce(refusal(429, 'cover_search_throttled', 600));
    await openDialog();
    await search();
    server = { ...owned, ownerId: 'user-2' };
    await switchAccount('user-2');
    await screen.findByLabelText('Search photos');

    expect(screen.queryByText(/a lot of cover requests/)).toBeNull();
    await search();
    expect(searchMock).toHaveBeenCalledTimes(2);
  });
});

describe('the photograph itself', () => {
  const image = () => screen.queryByTestId('cover-image', { includeHiddenElements: true });

  it('is on the Overview at banner size with its description, and gives way when it fails', async () => {
    server = { ...owned, cover: cover('a') };
    await renderRouter(routes, { initialUrl: '/trips/t1' });
    await screen.findByTestId('cover-banner');

    expect(image()!.props.source.uri).toContain(
      'photo-a?ixid=test-ixid&ixlib=rb-4.1.0&w=800&h=450',
    );
    expect(image()!.props.alt).toBe('A view a');
    await fireEvent(image()!, 'error');

    expect(image()).toBeNull();
    expect(screen.queryByRole('link', { name: 'Author a' })).toBeNull();
    expect(screen.getByTestId('cover-banner')).toBeTruthy();
  });

  it('is asked for wider on a wide window', async () => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width: 1280, height: 800 } });
    try {
      server = { ...owned, cover: cover('a') };
      await renderRouter(routes, { initialUrl: '/trips/t1' });
      await screen.findByTestId('cover-banner');
      expect(image()!.props.source.uri).toContain('w=1600&h=686');
    } finally {
      Dimensions.set({ window });
    }
  });

  it('is shown in each result at tile size, with a note where it cannot be', async () => {
    await openDialog();
    await search();
    const images = screen.queryAllByTestId('cover-image', { includeHiddenElements: true });

    expect(images).toHaveLength(2);
    expect(images[0].props.source.uri).toContain('w=400&h=225');
    await fireEvent(images[0], 'error');
    expect(screen.getByText('Preview unavailable', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('a saved cover the app cannot read', () => {
  const { asTrip } = jest.requireActual<typeof import('@/api/trips')>('@/api/trips');
  const UNSAFE = 'https://evil.test/photo';
  /** As the client reads it: the same parsing as a real answer. */
  const unreadable = (over: Partial<TripDto> = {}) =>
    asTrip({ ...owned, ...over, cover: { ...cover('a'), imageUrl: UNSAFE, photoUrl: UNSAFE } });
  const removeConfirmed = async () => {
    await press('Remove cover');
    await fireEvent.press(
      within(screen.getByTestId('alert-dialog')).getByRole('button', { name: 'Remove cover' }),
    );
    await act(async () => {});
  };
  const nothingOfItShown = () => {
    expect(screen.queryByTestId('cover-banner')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Author a' })).toBeNull();
    expect(JSON.stringify(screen.toJSON(), withoutRefreshControl)).not.toContain('evil.test');
  };

  it('shows nothing of it, and lets the owner remove it without any search', async () => {
    server = unreadable();
    await openDialog('Change cover');
    nothingOfItShown();
    expect(screen.getByText(/The saved cover can't be shown/)).toBeTruthy();

    await removeConfirmed();
    await closed();

    expect(removeMock).toHaveBeenCalledWith('t1', 'user-1');
    expect(searchMock).not.toHaveBeenCalled();
    expect(cached()?.cover).toBeNull();
    expect(cached()?.coverUnreadable).toBeUndefined();
    expect(screen.getByRole('link', { name: 'Add cover' })).toBeTruthy();
  });

  it.each([
    ['the answer', () => removeMock.mockImplementation(async () => server)],
    [
      'the read after no answer',
      () => removeMock.mockRejectedValue(new ApiError('network', 0, 'x')),
    ],
  ])('does not claim a removal while %s still has it', async (_name, arrange) => {
    server = unreadable();
    arrange();
    await openDialog('Change cover');
    await removeConfirmed();

    expect(await screen.findByText(/The cover is still on the server/)).toBeTruthy();
    expect(screen.queryByText('Cover removed')).toBeNull();
    expect(button('Remove cover')).toBeTruthy();
  });

  it('is replaced like any other', async () => {
    server = unreadable();
    await openDialog('Change cover');
    await search();
    await pick('b');
    await press('Save cover');
    await closed();

    expect(selectMock).toHaveBeenCalledWith('t1', 'b', 'user-1');
    expect(cached()?.cover?.photoId).toBe('b');
    expect(cached()?.coverUnreadable).toBeUndefined();
    expect(screen.getByTestId('cover-banner')).toBeTruthy();
  });

  it('says a save could not be confirmed when what is saved cannot be read', async () => {
    selectMock.mockImplementation(async () => {
      server = unreadable();
      return server;
    });
    await openDialog();
    await search();
    await pick('a');
    await press('Save cover');
    await act(async () => {});

    expect(screen.getByText(/so the save couldn't be confirmed/)).toBeTruthy();
    expect(screen.queryByText('Cover saved')).toBeNull();
    expect(screen.queryByText(/That cover is not on the server/)).toBeNull();
    await waitFor(() => expect(button('Remove cover')).toBeTruthy());
    // The links of the search results are theirs; nothing of the saved one is on the page.
    expect(screen.queryByTestId('cover-banner')).toBeNull();
    expect(JSON.stringify(screen.toJSON(), withoutRefreshControl)).not.toContain('evil.test');
  });

  it('finds it by "Check again" too, and still claims no save', async () => {
    selectMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await openDialog();
    await search();
    await pick('a');
    getMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await press('Save cover');
    await act(async () => {});
    server = unreadable();
    getMock.mockImplementation(async () => server);
    await press('Check again');

    expect(await screen.findByText(/so the save couldn't be confirmed/)).toBeTruthy();
    expect(screen.queryByText('Cover saved')).toBeNull();
    await waitFor(() => expect(button('Remove cover')).toBeTruthy());
  });

  it('gives a member nothing to see or to manage', async () => {
    server = unreadable({ role: 'MEMBER', ownerId: 'user-9' });
    await renderRouter(routes, { initialUrl: '/trips/t1' });
    await screen.findByRole('header', { name: 'Spring in Lisbon' });
    nothingOfItShown();
    expect(screen.queryByRole('link', { name: 'Change cover' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add cover' })).toBeNull();

    await act(async () => router.push('/trips/t1/cover'));
    expect(await screen.findByText('Only the owner can change the cover')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove cover' })).toBeNull();
  });
});

describe('who may', () => {
  it('shows a member the cover and its credit, with no way to change it', async () => {
    server = { ...owned, role: 'MEMBER', ownerId: 'user-9', cover: cover('a') };
    await renderRouter(routes, { initialUrl: '/trips/t1' });
    await screen.findByTestId('cover-banner');

    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await fireEvent.press(screen.getByRole('link', { name: 'Author a' }));
    await fireEvent.press(screen.getByRole('link', { name: 'Unsplash' }));
    expect(open.mock.calls.map((call) => call[0])).toEqual([
      cover('a').photographerUrl,
      cover('a').providerUrl,
    ]);
    expect(screen.queryByRole('link', { name: 'Change cover' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add cover' })).toBeNull();

    await act(async () => router.push('/trips/t1/cover'));
    expect(await screen.findByText('Only the owner can change the cover')).toBeTruthy();
    expect(screen.queryByLabelText('Search photos')).toBeNull();
    expect(searchMock).not.toHaveBeenCalled();
  });

  it('opens from a direct address over the trip and closes back to it', async () => {
    await renderRouter(routes, { initialUrl: '/trips/t1/cover' });
    await screen.findByLabelText('Search photos');
    await press('Cancel');
    await closed();
    expect(screen).toHavePathname('/trips/t1');
  });

  it('shows no cover outside the Overview', async () => {
    server = { ...owned, cover: cover('a') };
    await renderRouter(routes, { initialUrl: '/trips/t1?section=members' });
    await screen.findByRole('header', { name: 'Spring in Lisbon' });
    expect(screen.queryByTestId('cover-banner')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Unsplash' })).toBeNull();
  });
});
