/**
 * Live updates in the app: the real router, trip layout, pages, caches and connection. Only the
 * stream, the network (api/*), the session, tab visibility and the tab navigator are stand-ins.
 */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Dimensions } from 'react-native';

import * as api from '@/api/checklists';
import { ApiError } from '@/api/client';
import { listMembers } from '@/api/collaboration';
import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { QueryProvider } from '@/api/QueryProvider';
import * as queryClients from '@/api/queryClient';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import TripChecklistRename from '@/app/(tabs)/trips/[id]/checklists/[checklistId]/index';
import TripChecklistItem from '@/app/(tabs)/trips/[id]/checklists/[checklistId]/items/[itemId]';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import { unstable_settings } from '@/app/_layout';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { checklistKeys } from '@/features/checklists/checklistCache';
import { SAVE_UNCERTAIN } from '@/features/checklists/messages';
import { checklist, checklistServer, http, item, member } from '@/features/checklists/testServer';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { tripKeys } from '@/features/trips/useTrips';

import { PAUSED_MESSAGE, PAUSED_SHORT, RECONNECTING_MESSAGE } from './LiveNotice';
import { GRACE_MS } from './connection';
import { testStream, type TestStream } from './testStream';

let mockUserId = 'user-1';
let mockStatus = 'signedIn';
const mockListeners = new Set<() => void>();
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => {
    const key = jest.requireActual('react').useSyncExternalStore(
      (listener: () => void) => {
        mockListeners.add(listener);
        return () => mockListeners.delete(listener);
      },
      () => `${mockStatus}|${mockUserId}`,
    ) as string;
    const [status, id] = key.split('|');
    return { status, user: status === 'signedIn' ? { id } : null };
  },
}));

let mockVisible = true;
const mockVisibility = new Set<() => void>();
jest.mock('@/features/realtime/useAppVisible', () => ({
  useAppVisible: () =>
    jest.requireActual('react').useSyncExternalStore(
      (listener: () => void) => {
        mockVisibility.add(listener);
        return () => mockVisibility.delete(listener);
      },
      () => mockVisible,
    ),
}));

type Opened = TestStream & { tripId: string; userId: string; signal: AbortSignal };
let mockStreams: Opened[] = [];
/** Answers for the next attempts; any further attempt gets a stream. */
let mockRefusals: (number | { status: number; retryAfter: string })[] = [];
jest.mock('@/features/realtime/transport', () => ({
  openTripStream: jest.fn(async (tripId: string, userId: string, signal: AbortSignal) => {
    const { testStream: make } = jest.requireActual('./testStream') as {
      testStream: typeof testStream;
    };
    const next = mockRefusals.shift() ?? 200;
    const made =
      typeof next === 'number'
        ? make(signal, next)
        : make(signal, next.status, { 'retry-after': next.retryAfter });
    const stream = { ...made, tripId, userId, signal };
    mockStreams.push(stream);
    return stream.response;
  }),
}));

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));
jest.mock('@/api/me', () => ({
  ...jest.requireActual('@/api/me'),
  getMe: jest.fn(async (_signal: unknown, id: string) =>
    jest.requireActual('@/features/profile/seedCurrentUser').completeMe(id),
  ),
}));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(),
  listInvitations: jest.fn(async () => []),
  leaveTrip: jest.fn(),
}));
jest.mock('@/api/checklists', () => ({
  ...jest.requireActual('@/api/checklists'),
  listChecklists: jest.fn(),
  renameChecklist: jest.fn(),
  deleteChecklist: jest.fn(),
  updateItem: jest.fn(),
}));

const mocked = (fn: unknown) => fn as jest.Mock;
const listMock = mocked(api.listChecklists);
const renameMock = mocked(api.renameChecklist);
const updateMock = mocked(api.updateItem);
const tripMock = mocked(getTrip);
const removeMock = mocked(api.deleteChecklist);

const trip: TripDto = {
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
};

let server = checklistServer();
let client = createQueryClient({ retryDelay: 0 });
function Root() {
  return (
    <QueryProvider>
      <FeedbackProvider>
        <RootNavigator />
      </FeedbackProvider>
    </QueryProvider>
  );
}
const slot = () => {
  const { Slot } = jest.requireActual('expo-router');
  return <Slot />;
};
const routes = {
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': slot,
  '(auth)/login': () => null,
  '(tabs)/_layout': slot,
  '(tabs)/index': () => null,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/checklists/[checklistId]/index': TripChecklistRename,
  '(tabs)/trips/[id]/checklists/[checklistId]/items/[itemId]': TripChecklistItem,
};

const SECTION = '/trips/t1?section=checklists';

const wait = async (ms: number) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};
const flush = async () => {
  for (let turn = 0; turn < 5; turn++) await wait(1);
};
const open = async (url = SECTION) => {
  await renderRouter(routes, { initialUrl: url });
  await flush();
};
const go = async (url: string) => {
  await act(async () => router.navigate(url as never));
  await flush();
};
const stream = () => mockStreams[mockStreams.length - 1];
const openNow = () => mockStreams.filter((s) => !s.signal.aborted);
const send = async (say: (s: Opened) => void, then = 600) => {
  await act(async () => say(stream()));
  await wait(then);
  await flush();
};
const ready = () => send((s) => s.ready(), 10);
const setVisible = async (visible: boolean) => {
  await act(async () => {
    mockVisible = visible;
    mockVisibility.forEach((l) => l());
  });
  await flush();
};
const setSession = async (status: string, id: string) => {
  await act(async () => {
    mockStatus = status;
    mockUserId = id;
    mockListeners.forEach((l) => l());
  });
  await flush();
};
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await flush();
};
const dialog = () => within(screen.getByTestId('modal-dialog'));
const inDialog = async (name: string) => {
  await fireEvent.press(dialog().getByRole('button', { name }));
  await flush();
};
const type = async (label: string, value: string) => {
  await fireEvent.changeText(screen.getByLabelText(label), value);
};
const value = (label: string) => screen.getByLabelText(label).props.value as string;
const seen = (text: string) => screen.queryAllByText(text, { includeHiddenElements: true }).length;
const cached = () => client.getQueryData(checklistKeys.trip('user-1', 't1'));

beforeEach(() => {
  jest.clearAllMocks();
  mockStreams = [];
  mockRefusals = [];
  mockVisible = true;
  mockUserId = 'user-1';
  mockStatus = 'signedIn';
  server = checklistServer();
  server.state.members = [member('user-1', 'Ana', true), member('user-2', 'Bruno')];
  server.state.lists = [checklist('a', 'Packing', [item('a1', 'Passport')])];
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  jest.spyOn(queryClients, 'createQueryClient').mockImplementation(() => client);
  mocked(listTrips).mockResolvedValue([]);
  tripMock.mockResolvedValue(trip);
  mocked(listMembers).mockImplementation(async () => server.state.members.map((m) => ({ ...m })));
  listMock.mockImplementation(async (_t, _s, user: string) => server.list(user));
  renameMock.mockImplementation(async (_t, l, input, user) => server.rename(user, l, input));
  updateMock.mockImplementation(async (_t, l, i, input, user) =>
    server.updateItem(user, l, i, input),
  );
});
afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
  clearQueryClient(client);
});

describe('one stream for the trip being looked at', () => {
  it('opens once, for this account and trip, also with a dialog on top', async () => {
    await open();
    expect(mockStreams).toHaveLength(1);
    expect([stream().tripId, stream().userId]).toEqual(['t1', 'user-1']);
    await go('/trips/t1/checklists/a');
    await go(SECTION);
    expect(mockStreams).toHaveLength(1);
    expect(openNow()).toHaveLength(1);
  });

  it('keeps the stream through a short absence, reading what changed only on the way back', async () => {
    await open();
    await ready();
    const reads = listMock.mock.calls.length;
    for (let i = 0; i < 10; i++) {
      await setVisible(false);
      await wait(150);
      await setVisible(true);
    }
    await setVisible(false);
    server.state.lists[0].title = 'Luggage';
    await send((s) => s.change('checklists'), 3000);
    expect(listMock).toHaveBeenCalledTimes(reads);
    await setVisible(true);
    await wait(600);
    expect(mockStreams).toHaveLength(1);
    expect(openNow()).toHaveLength(1);
    expect(seen('Luggage')).toBeGreaterThan(0);
  });

  it('does not trust a stream whose grace timer could not run (a suspended app)', async () => {
    await open();
    await ready();
    const old = stream();
    await setVisible(false);
    // The clock moves on, no timer fires.
    jest.setSystemTime(Date.now() + GRACE_MS + 1);
    await setVisible(true);
    expect(old.signal.aborted).toBe(true);
    expect(mockStreams).toHaveLength(2);
    expect(openNow()).toHaveLength(1);
  });

  it('holds to what the server said about waiting, across trips of one account only', async () => {
    mockRefusals = [{ status: 429, retryAfter: '30' }];
    await open();
    expect(mockStreams).toHaveLength(1);
    await go('/trips/t2?section=checklists');
    await wait(20_000);
    expect(mockStreams).toHaveLength(1);
    await wait(12_000);
    expect(mockStreams).toHaveLength(2);
    expect(stream().tripId).toBe('t2');
  });

  it('does not make another account wait for it', async () => {
    mockRefusals = [{ status: 429, retryAfter: '30' }];
    await open();
    await setSession('signedIn', 'user-2');
    expect(mockStreams.length).toBeGreaterThan(1);
    expect(stream().userId).toBe('user-2');
  });

  it('closes in the background and reads again on the way back', async () => {
    await open();
    await ready();
    await setVisible(false);
    await wait(GRACE_MS - 100);
    expect(openNow()).toHaveLength(1);
    await wait(200);
    expect(openNow()).toHaveLength(0);
    expect(stream().state.cancelled).toBe(true);
    await wait(10 * 60_000);
    expect(mockStreams).toHaveLength(1);
    // Missed while away: the next `ready` reads it.
    server.state.lists[0].title = 'Luggage';
    await setVisible(true);
    expect(mockStreams).toHaveLength(2);
    await ready();
    expect(seen('Luggage')).toBeGreaterThan(0);
  });

  it('closes when the trip is left for another page', async () => {
    await open();
    await ready();
    await go('/');
    await wait(GRACE_MS);
    expect(openNow()).toHaveLength(0);
    await wait(10 * 60_000);
    expect(mockStreams).toHaveLength(1);
  });

  it('closes at sign out, and opens nothing for nobody', async () => {
    await open();
    await ready();
    await setSession('signedOut', '');
    expect(openNow()).toHaveLength(0);
    await wait(10 * 60_000);
    expect(mockStreams).toHaveLength(1);
  });

  it('closes at an account switch and ignores what the old stream still says', async () => {
    await open();
    await ready();
    const old = stream();
    await setSession('signedIn', 'user-2');
    expect(old.signal.aborted).toBe(true);
    // The app leaves the trip pages on a switch: nothing is open, for either account.
    expect(openNow()).toHaveLength(0);
    expect(seen('Passport')).toBe(0);
    const reads = listMock.mock.calls.length;
    await act(async () => {
      old.change('checklists');
      old.closed('access_ended');
    });
    await wait(10_000);
    expect(listMock).toHaveBeenCalledTimes(reads);
    expect(screen.queryByText(TRIP_UNAVAILABLE_MESSAGE)).toBeNull();
  });
});

describe('remote changes', () => {
  it('are shown after a change event, with one read for a burst', async () => {
    await open();
    await ready();
    const reads = listMock.mock.calls.length;
    server.state.lists[0].title = 'Luggage';
    await act(async () => {
      for (let i = 0; i < 20; i++) stream().change('checklists');
    });
    await wait(600);
    await flush();
    expect(listMock).toHaveBeenCalledTimes(reads + 1);
    expect(seen('Luggage')).toBeGreaterThan(0);
  });
});

describe('losing access', () => {
  it.each(['access_ended', 'trip_deleted'])(
    'hides and forgets the trip after %s, and asks no more',
    async (reason) => {
      await open();
      await ready();
      expect(seen('Passport')).toBeGreaterThan(0);
      const reads = [listMock.mock.calls.length, tripMock.mock.calls.length];
      await send((s) => s.closed(reason), 10);
      expect(seen('Trip not found')).toBeGreaterThan(0);
      expect(seen(TRIP_UNAVAILABLE_MESSAGE)).toBeGreaterThan(0);
      expect(seen('Passport')).toBe(0);
      expect(seen('Spring in Lisbon')).toBe(0);
      expect(cached()).toBeUndefined();
      expect(client.getQueryData(tripKeys.detail('user-1', 't1'))).toBeUndefined();
      await wait(10 * 60_000);
      expect(mockStreams).toHaveLength(1);
      expect([listMock.mock.calls.length, tripMock.mock.calls.length]).toEqual(reads);
      expect(cached()).toBeUndefined();
      await press('Back to My Trips');
      expect(seen('Trip not found')).toBe(0);
    },
  );

  it('takes an open dialog down with it', async () => {
    await open('/trips/t1/checklists/a/items/a1');
    await ready();
    await type('Item', 'Secret text');
    await send((s) => s.closed('access_ended'), 10);
    expect(screen.queryByLabelText('Item', { includeHiddenElements: true })).toBeNull();
    expect(seen('Trip not found')).toBeGreaterThan(0);
  });

  it('is confirmed by reading the trip when the stream answers 404', async () => {
    mockRefusals = [404];
    tripMock.mockResolvedValueOnce(trip).mockRejectedValue(http(404));
    await open();
    expect(seen('Trip not found')).toBeGreaterThan(0);
    expect(cached()).toBeUndefined();
  });

  it('is not assumed when the stream answers 404 but the trip can be read', async () => {
    mockRefusals = [404];
    await open();
    await wait(2100);
    await flush();
    expect(seen('Trip not found')).toBe(0);
    expect(mockStreams).toHaveLength(2);
  });

  it('is not assumed when the connection or the confirmation fails', async () => {
    mockRefusals = [404, 503, 500, 429];
    tripMock.mockResolvedValueOnce(trip).mockRejectedValue(new ApiError('network', 0, 'x'));
    await open();
    await wait(60_000);
    await flush();
    expect(seen(TRIP_UNAVAILABLE_MESSAGE)).toBe(0);
    expect(cached()).toBeDefined();
  });
});

describe('while this app is itself leaving or deleting the trip', () => {
  const status = async (key: readonly unknown[], value: string) => {
    await act(async () => {
      client.setQueryData(key, value);
    });
    await flush();
  };
  const cases = [
    ['leaving', tripKeys.leaveStatus('user-1', 't1')],
    ['deleting', tripKeys.deleteStatus('user-1', 't1')],
    ['verifying', tripKeys.deleteStatus('user-1', 't1')],
  ] as const;

  it.each(cases)('holds no stream while %s, and opens one again after', async (value, key) => {
    await open();
    await ready();
    await status(key, value);
    expect(openNow()).toHaveLength(0);
    await status(key, 'idle');
    expect(openNow()).toHaveLength(1);
  });

  it.each(cases)(
    'leaves the news to that flow when it arrives as %s starts',
    async (value, key) => {
      await open();
      await ready();
      const old = stream();
      await act(async () => {
        client.setQueryData(key, value);
        old.closed('access_ended');
      });
      await flush();
      expect(seen(TRIP_UNAVAILABLE_MESSAGE)).toBe(0);
      expect(cached()).toBeDefined();
    },
  );
});

describe('after being out of the trip', () => {
  it('asks the server again when the trip is opened anew', async () => {
    await open();
    await ready();
    await send((s) => s.closed('access_ended'), 10);
    await go('/');
    await go(SECTION);
    expect(seen(TRIP_UNAVAILABLE_MESSAGE)).toBe(0);
    expect(openNow()).toHaveLength(1);
  });

  it('removes anything late that is put back while it is shown as gone', async () => {
    await open();
    await ready();
    await send((s) => s.closed('access_ended'), 10);
    await act(async () => {
      client.setQueryData(checklistKeys.trip('user-1', 't1'), server.list('user-1'));
    });
    expect(cached()).toBeUndefined();
  });

  const rename = async (to: string) => {
    await go('/trips/t1/checklists/a');
    await type('Checklist title', to);
    await inDialog('Save');
  };

  it('takes away a message that names something of the trip', async () => {
    await open();
    await ready();
    await rename('Secret plans');
    expect(seen('Checklist renamed')).toBeGreaterThan(0);
    await send((s) => s.closed('access_ended'), 10);
    expect(seen('Checklist renamed')).toBe(0);
    expect(seen('Secret plans')).toBe(0);
  });

  it('says nothing about a write answered after the access was lost', async () => {
    // A lost answer is what a dialog that is gone still speaks about.
    let answer = () => {};
    renameMock.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          answer = () => reject(new ApiError('network', 0, 'offline'));
        }),
    );
    await open();
    await ready();
    await rename('Secret plans');
    await send((s) => s.closed('access_ended'), 10);
    await act(async () => answer());
    await wait(1000);
    await flush();
    expect(seen(SAVE_UNCERTAIN)).toBe(0);
    expect(seen('Secret plans')).toBe(0);
    expect(cached()).toBeUndefined();
  });

  it('does say it while the access is there (the same lost answer)', async () => {
    let answer = () => {};
    renameMock.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          answer = () => reject(new ApiError('network', 0, 'offline'));
        }),
    );
    await open();
    await ready();
    await rename('Secret plans');
    await go(SECTION);
    await act(async () => answer());
    await wait(1000);
    await flush();
    expect(seen(SAVE_UNCERTAIN)).toBeGreaterThan(0);
  });

  it('shows messages again once the trip is opened anew', async () => {
    await open();
    await ready();
    await send((s) => s.closed('access_ended'), 10);
    await go('/');
    await go(SECTION);
    await ready();
    await rename('Luggage');
    expect(seen('Checklist renamed')).toBeGreaterThan(0);
  });

  it('keeps removing late content after the pages are gone, until the trip is opened again', async () => {
    await open();
    await ready();
    await send((s) => s.closed('access_ended'), 10);
    await go('/');
    const late = server.list('user-1');
    await act(async () => {
      client.setQueryData(checklistKeys.trip('user-1', 't1'), late);
    });
    expect(cached()).toBeUndefined();
    await go(SECTION);
    expect(cached()).toBeDefined();
  });

  it('closes an open question about something of the trip, without doing it', async () => {
    await open();
    await ready();
    await fireEvent.press(screen.getByRole('button', { name: 'Checklist actions for Packing' }));
    await fireEvent.press(
      within(screen.getByTestId('menu-modal')).getByRole('menuitem' as never, {
        name: 'Delete Packing',
      }),
    );
    await wait(1000);
    await flush();
    expect(screen.getByTestId('alert-dialog')).toBeTruthy();
    await send((s) => s.closed('access_ended'), 1000);
    expect(screen.queryByTestId('alert-dialog')).toBeNull();
    expect(removeMock).not.toHaveBeenCalled();
  });
});

describe('the notice', () => {
  it('is absent while healthy, then says reconnecting, then paused with Refresh', async () => {
    await open();
    await ready();
    await wait(30_000);
    expect(seen(RECONNECTING_MESSAGE) + seen(PAUSED_MESSAGE)).toBe(0);
    mockRefusals = [503, 503, 503, 503, 503];
    await send((s) => s.fail(), 100);
    expect(seen(RECONNECTING_MESSAGE)).toBe(0);
    await wait(6000);
    await flush();
    expect(seen(PAUSED_MESSAGE) + seen(RECONNECTING_MESSAGE)).toBeGreaterThan(0);
    await wait(30_000);
    await flush();
    expect(seen(PAUSED_MESSAGE)).toBeGreaterThan(0);

    const reads = listMock.mock.calls.length;
    const attempts = mockStreams.length;
    mockRefusals = [];
    await press('Refresh');
    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    expect(mockStreams).toHaveLength(attempts + 1);
    await ready();
    expect(seen(PAUSED_MESSAGE)).toBe(0);
  });

  it('on a wide screen sits in the header row, short, named by the whole message', async () => {
    const before = Dimensions.get('window');
    Dimensions.set({ window: { ...before, width: 1280 } });
    try {
      await open();
      await ready();
      mockRefusals = Array<number>(10).fill(503);
      await send((s) => s.fail(), 100);
      await wait(40_000);
      await flush();
      expect(seen(PAUSED_MESSAGE)).toBe(0);
      expect(seen(PAUSED_SHORT)).toBe(1);
      expect(screen.getByLabelText(PAUSED_MESSAGE)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
    } finally {
      Dimensions.set({ window: before });
    }
  });

  it('on a tablet (wide, but the title needs the header row) stays a banner above the section', async () => {
    const before = Dimensions.get('window');
    Dimensions.set({ window: { ...before, width: 900 } });
    try {
      await open();
      await ready();
      mockRefusals = Array<number>(10).fill(503);
      await send((s) => s.fail(), 100);
      await wait(40_000);
      await flush();
      expect(seen(PAUSED_MESSAGE)).toBe(1);
      expect(seen(PAUSED_SHORT)).toBe(0);
    } finally {
      Dimensions.set({ window: before });
    }
  });

  it('keeps reading every 45 s while paused', async () => {
    await open();
    mockRefusals = Array<number>(100).fill(503);
    await send((s) => s.fail(), 10_000);
    const reads = listMock.mock.calls.length;
    await wait(45_000);
    await flush();
    expect(listMock.mock.calls.length).toBe(reads + 1);
    await wait(45_000);
    await flush();
    expect(listMock.mock.calls.length).toBe(reads + 2);
  });
});

describe('forms open while someone else writes', () => {
  const remote = async () => send((s) => s.change('checklists'));

  it('keeps the typed title and the version of a checklist being renamed', async () => {
    await open('/trips/t1/checklists/a');
    await ready();
    await type('Checklist title', 'Mine');
    server.rename('user-2', 'a', { version: 0, title: 'Theirs' });
    await remote();
    expect(value('Checklist title')).toBe('Mine');
    expect(dialog().getByText('Someone else renamed this checklist.')).toBeTruthy();
    await inDialog('Save');
    expect(renameMock.mock.calls[0][2]).toEqual({ version: 0, title: 'Mine' });
    // Refused, shown, and not sent again by itself.
    expect(renameMock).toHaveBeenCalledTimes(1);
    expect(value('Checklist title')).toBe('Mine');
    expect(server.state.lists[0].title).toBe('Theirs');
  });

  it('does not rename over a remote title without being asked, then saves against it', async () => {
    await open('/trips/t1/checklists/a');
    await ready();
    server.rename('user-2', 'a', { version: 0, title: 'Theirs' });
    await remote();
    expect(value('Checklist title')).toBe('Packing');
    await inDialog('Show changes');
    expect(value('Checklist title')).toBe('Theirs');
    expect(renameMock).not.toHaveBeenCalled();
  });

  it('keeps the typed text and the version of an item being edited', async () => {
    await open('/trips/t1/checklists/a/items/a1');
    await ready();
    await type('Item', 'Mine');
    server.updateItem('user-2', 'a', 'a1', { version: 0, assigneeUserId: 'user-2' });
    await remote();
    expect(value('Item')).toBe('Mine');
    expect(dialog().getByText('Someone else changed this item.')).toBeTruthy();
    expect(updateMock).not.toHaveBeenCalled();
    await inDialog('Save');
    expect(updateMock.mock.calls[0][3]).toEqual({ version: 0, title: 'Mine' });
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(server.state.lists[0].items[0].assigneeUserId).toBe('user-2');
  });

  it.each([
    ['could not be read back', true],
    ['was not carried out', false],
  ])('does not take a later change unasked after a save that %s', async (_name, unread) => {
    await open('/trips/t1/checklists/a/items/a1');
    await ready();
    await type('Item', 'Mine');
    updateMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    if (unread) listMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await inDialog('Save');
    server.updateItem('user-2', 'a', 'a1', { version: 0, assigneeUserId: 'user-2' });
    await remote();
    expect(dialog().getByText('Someone else changed this item.')).toBeTruthy();
    await inDialog('Save');
    expect(updateMock.mock.calls[1][3]).toEqual({ version: 0, title: 'Mine' });
  });

  it('does not take a later title unasked after a rename that was not carried out', async () => {
    await open('/trips/t1/checklists/a');
    await ready();
    await type('Checklist title', 'Mine');
    renameMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await inDialog('Save');
    server.rename('user-2', 'a', { version: 0, title: 'Theirs' });
    await remote();
    await inDialog('Save');
    expect(renameMock.mock.calls[1][2]).toEqual({ version: 0, title: 'Mine' });
    expect(server.state.lists[0].title).toBe('Theirs');
  });

  it('says that the item being edited was deleted, keeps the text and cannot save', async () => {
    await open('/trips/t1/checklists/a/items/a1');
    await ready();
    await type('Item', 'Mine');
    server.removeItem('user-2', 'a', 'a1');
    await remote();
    expect(
      dialog().getByText(
        'This item was deleted, so these changes cannot be saved. Your text is still here to copy.',
      ),
    ).toBeTruthy();
    expect(value('Item')).toBe('Mine');
    await inDialog('Save');
    expect(updateMock).not.toHaveBeenCalled();
  });
});
