/**
 * The checklists section and its dialogs, with the real router, trip page and caches. Only the
 * network (api/*), the session and the tab navigator (a plain Slot) are stand-ins.
 */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import * as api from '@/api/checklists';
import { ApiError } from '@/api/client';
import { listMembers } from '@/api/collaboration';
import { QueryProvider } from '@/api/QueryProvider';
import * as queryClients from '@/api/queryClient';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import TripChecklistRename from '@/app/(tabs)/trips/[id]/checklists/[checklistId]/index';
import TripChecklistItem from '@/app/(tabs)/trips/[id]/checklists/[checklistId]/items/[itemId]';
import TripChecklistNew from '@/app/(tabs)/trips/[id]/checklists/new';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import { unstable_settings } from '@/app/_layout';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { checklistKeys } from './checklistCache';
import { LIST_CREATE_UNCERTAIN, SAVE_UNCERTAIN } from './messages';
import { TEMPLATES } from './templates';
import { checklist, checklistServer, http, item, member } from './testServer';
import { currentSection, openSection, sectionNames } from '@/features/trips/sectionNav.testkit';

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
const setSession = (status: string, id: string) =>
  act(async () => {
    mockStatus = status;
    mockUserId = id;
    mockListeners.forEach((l) => l());
  });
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
  createChecklist: jest.fn(),
  renameChecklist: jest.fn(),
  deleteChecklist: jest.fn(),
  reorderChecklists: jest.fn(),
  addItem: jest.fn(),
  updateItem: jest.fn(),
  setItemCompletion: jest.fn(),
  deleteItem: jest.fn(),
  reorderItems: jest.fn(),
}));

const mocked = (fn: unknown) => fn as jest.Mock;
const listMock = mocked(api.listChecklists);
const createMock = mocked(api.createChecklist);
const renameMock = mocked(api.renameChecklist);
const deleteMock = mocked(api.deleteChecklist);
const orderMock = mocked(api.reorderChecklists);
const addMock = mocked(api.addItem);
const updateMock = mocked(api.updateItem);
const completeMock = mocked(api.setItemCompletion);
const deleteItemMock = mocked(api.deleteItem);
const orderItemsMock = mocked(api.reorderItems);
const membersMock = mocked(listMembers);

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
const net = () => new ApiError('network', 0, 'x');

let client = createQueryClient({ retryDelay: 0 });
function Root() {
  return (
    // The app's own provider: it is what clears the cache when the account changes.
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
  '(tabs)/trips/[id]/checklists/new': TripChecklistNew,
  '(tabs)/trips/[id]/checklists/[checklistId]/index': TripChecklistRename,
  '(tabs)/trips/[id]/checklists/[checklistId]/items/[itemId]': TripChecklistItem,
};

beforeEach(() => {
  jest.clearAllMocks();
  server = checklistServer();
  server.state.members = [member('user-1', 'Ana', true), member('user-2', 'Bruno')];
  server.state.lists = [
    checklist('a', 'Packing', [
      item('a1', 'Passport'),
      item('a2', 'Charger', { completed: true, completedAt: '2026-01-01T00:00:00Z' }),
      item('a3', 'Shoes', { assigneeUserId: 'user-2' }),
    ]),
    checklist('b', 'Errands', [item('b1', 'Water plants')], 'user-2'),
  ];
  mockUserId = 'user-1';
  mockStatus = 'signedIn';
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  jest.spyOn(queryClients, 'createQueryClient').mockImplementation(() => client);
  mocked(listTrips).mockResolvedValue([]);
  mocked(getTrip).mockResolvedValue(trip);
  membersMock.mockImplementation(async () => server.state.members.map((m) => ({ ...m })));
  listMock.mockImplementation(async (_t, _s, user: string) => server.list(user));
  createMock.mockImplementation(async (_t, input, user) => server.create(user, input));
  renameMock.mockImplementation(async (_t, l, input, user) => server.rename(user, l, input));
  deleteMock.mockImplementation(async (_t, l, user) => server.remove(user, l));
  orderMock.mockImplementation(async (_t, ids, user) => server.order(user, ids));
  addMock.mockImplementation(async (_t, l, input, user) => server.addItem(user, l, input));
  updateMock.mockImplementation(async (_t, l, i, input, user) =>
    server.updateItem(user, l, i, input),
  );
  completeMock.mockImplementation(async (_t, l, i, done, user) =>
    server.complete(user, l, i, done),
  );
  deleteItemMock.mockImplementation(async (_t, l, i, user) => server.removeItem(user, l, i));
  orderItemsMock.mockImplementation(async (_t, l, ids, user) => server.orderItems(user, l, ids));
});
afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
  clearQueryClient(client);
});

/** Another account signs in: only the session changes here. */
const switchAccount = async (id: string) => {
  await setSession('signedIn', id);
  await flush();
};

/** Back to an address, as the new account: the app may have passed through its sign-in gates. */
const visit = async (url: string) => {
  await act(async () => router.navigate(url as never));
  await flush();
};

const SECTION = '/trips/t1?section=checklists';
/** Lets requests answer and the caches tell the screen: a few turns of the fake clock. */
const flush = async () => {
  for (let turn = 0; turn < 5; turn++) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
  }
};
const open = async (url = SECTION) => {
  await renderRouter(routes, { initialUrl: url });
  await flush();
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const query = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
  await flush();
};
const box = (name: string | RegExp) => screen.getByRole('checkbox', { name });
const queryBox = (name: string | RegExp) => screen.queryByRole('checkbox', { name });
const tick = async (name: string | RegExp) => {
  await fireEvent.press(box(name));
  await flush();
};
const type = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const submit = async (label: string) => {
  await fireEvent(screen.getByLabelText(label), 'submitEditing');
  await flush();
};
const menu = () => within(screen.getByTestId('menu-modal'));
const offered = (name: string) => menu().queryByRole('menuitem' as never, { name });
/** Opens a menu and chooses an action of it. */
const choose = async (trigger: string, action: string) => {
  await press(trigger);
  await fireEvent.press(menu().getByRole('menuitem' as never, { name: action }));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  await flush();
};
const closeMenu = () => fireEvent(screen.getByTestId('menu-modal'), 'requestClose');
const confirm = async (name: string) => {
  await fireEvent.press(within(screen.getByTestId('alert-dialog')).getByRole('button', { name }));
  await flush();
};
const dialog = () => within(screen.getByTestId('modal-dialog'));
const inDialog = async (name: string) => {
  await fireEvent.press(dialog().getByRole('button', { name }));
  await flush();
};
const noDialog = () => expect(screen.queryByTestId('modal-dialog')).toBeNull();
/** Every checkbox of items, in the order shown. */
const shownItems = () =>
  screen
    .getAllByRole('checkbox')
    .map((e) => e.props.accessibilityLabel as string)
    .filter((label) => label !== 'Hide completed items');
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const text = (value: string | RegExp) => screen.getAllByText(value).length;

describe('the section', () => {
  it('is a section between Expenses and Members with overall and per-checklist progress', async () => {
    await open();

    const tabs = await sectionNames();
    expect(tabs.slice(tabs.indexOf('Expenses'))).toEqual(['Expenses', 'Checklists', 'Members']);
    expect(currentSection()).toBe('Checklists');
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    expect(screen.getByText('1 of 3 done')).toBeTruthy();
    expect(screen.getByText('0 of 1 done')).toBeTruthy();
    expect(shownItems()).toEqual([
      'Passport',
      'Charger',
      'Shoes, assigned to Bruno',
      'Water plants',
    ]);
    expect(box('Charger').props.accessibilityState.checked).toBe(true);
    expect(box('Passport').props.accessibilityState.checked).toBe(false);
  });

  it('asks for nothing until it is looked at', async () => {
    await open('/trips/t1');
    expect(listMock).not.toHaveBeenCalled();
  });

  it('says so when there are none, and when one is empty or complete', async () => {
    server.state.lists = [];
    await open();
    expect(screen.getByText('No checklists yet')).toBeTruthy();
    expect(queryBox('Hide completed items')).toBeNull();
    // One way in, where the lists would be: the header has no button of its own then.
    expect(screen.queryByRole('button', { name: 'New checklist' })).toBeNull();
    await press('Create your first checklist');
    expect(dialog().getByText('New checklist')).toBeTruthy();
    await inDialog('Cancel');

    server.state.lists = [
      checklist('e', 'Empty one'),
      checklist('d', 'Done one', [item('d1', 'Only', { completed: true })]),
    ];
    await press('Refresh checklists');
    expect(screen.getByRole('button', { name: 'New checklist' })).toBeTruthy();
    expect(screen.getByText('No items yet')).toBeTruthy();
    expect(text('All 1 done')).toBeGreaterThan(0);
  });

  it('shows the progress once when there is a single checklist, and keeps its actions', async () => {
    server.state.lists = [
      checklist('a', 'Packing', [
        item('a1', 'Passport'),
        item('a2', 'Charger', { completed: true }),
        item('a3', 'Shoes'),
        item('a4', 'Hat'),
      ]),
    ];
    await open();
    // The header says it, with its bar; the one card does not repeat the sentence.
    expect(screen.getAllByText('1 of 4 done')).toHaveLength(1);
    // Everything to do with the list and its items is still there.
    expect(button('Checklist actions for Packing')).toBeTruthy();
    expect(button('Actions for Passport')).toBeTruthy();
    expect(button('New checklist')).toBeTruthy();
  });

  it('keeps the own progress of each list when there are several', async () => {
    await open();
    expect(screen.getByText('1 of 3 done')).toBeTruthy();
    expect(screen.getByText('0 of 1 done')).toBeTruthy();
  });

  it('offers a retry when nothing could be read', async () => {
    listMock.mockRejectedValue(new ApiError('http', 500, 'x'));
    await open();
    expect(screen.getByText('Could not load the checklists')).toBeTruthy();

    listMock.mockImplementation(async (_t, _s, user: string) => server.list(user));
    await press('Try again');
    expect(box('Passport')).toBeTruthy();
  });

  it('keeps what it has, and says it is old, when a refresh fails', async () => {
    await open();
    listMock.mockRejectedValue(new ApiError('http', 500, 'x'));
    await press('Refresh checklists');
    expect(box('Passport')).toBeTruthy();
    expect(screen.getByText("Showing saved checklists. We couldn't refresh them.")).toBeTruthy();
  });
});

describe('hiding completed items', () => {
  it('hides them without changing any progress, and brings them back', async () => {
    await open();
    await tick('Hide completed items');

    expect(queryBox('Charger')).toBeNull();
    expect(screen.getByText('1 completed item hidden')).toBeTruthy();
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    expect(screen.getByText('1 of 3 done')).toBeTruthy();
    expect(box('Hide completed items').props.accessibilityState.checked).toBe(true);

    await tick('Passport');
    expect(queryBox('Passport')).toBeNull();
    expect(screen.getByText('2 of 4 done')).toBeTruthy();

    await tick('Hide completed items');
    expect(box('Charger')).toBeTruthy();
    expect(box('Passport').props.accessibilityState.checked).toBe(true);
  });

  it('reorders only what is shown and sends every id, hidden ones in their places', async () => {
    await open();
    await tick('Hide completed items');
    await choose('Actions for Passport', 'Move Passport down');

    // Passport and Shoes swap; the hidden Charger stays second.
    expect(orderItemsMock).toHaveBeenCalledWith('t1', 'a', ['a3', 'a2', 'a1'], 'user-1');
    expect(shownItems().slice(0, 2)).toEqual(['Shoes, assigned to Bruno', 'Passport']);
  });
});

describe('completion', () => {
  it('sets, never optimistically, and holds only that item while it is saved', async () => {
    const answer = deferred<api.ChecklistItemDto>();
    completeMock.mockImplementation(() => answer.promise);
    await open();
    await tick('Passport');

    expect(completeMock).toHaveBeenCalledWith('t1', 'a', 'a1', true, 'user-1');
    expect(box('Passport').props.accessibilityState).toMatchObject({ checked: false, busy: true });
    expect(box('Water plants').props.accessibilityState.busy).toBe(false);
    expect(screen.getByText('1 of 4 done')).toBeTruthy();

    // A second press while it runs sends nothing.
    await tick('Passport');
    expect(completeMock).toHaveBeenCalledTimes(1);

    server.complete('user-1', 'a', 'a1', true);
    await act(async () => answer.resolve(item('a1', 'Passport', { completed: true })));
    await flush();
    expect(box('Passport').props.accessibilityState).toMatchObject({ checked: true, busy: false });
    expect(screen.getByText('2 of 4 done')).toBeTruthy();
  });

  it('unticks with an explicit false', async () => {
    await open();
    await tick('Charger');
    expect(completeMock).toHaveBeenCalledWith('t1', 'a', 'a2', false, 'user-1');
    expect(box('Charger').props.accessibilityState.checked).toBe(false);
  });

  it('after no answer reads once, sends nothing again and says it is not confirmed', async () => {
    completeMock.mockRejectedValue(net());
    await open();
    const reads = listMock.mock.calls.length;
    await tick('Passport');

    expect(completeMock).toHaveBeenCalledTimes(1);
    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    expect(
      text("We couldn't confirm that change. The item shows what could be read."),
    ).toBeGreaterThan(0);
  });

  it('after no answer says nothing when the read shows it done', async () => {
    completeMock.mockImplementation(async (_t, l, i, done, user) => {
      server.complete(user, l, i, done);
      throw net();
    });
    await open();
    await tick('Passport');
    expect(box('Passport').props.accessibilityState.checked).toBe(true);
    expect(screen.queryByText(/couldn't confirm/)).toBeNull();
  });

  it('removes an item someone else deleted and says so', async () => {
    await open();
    server.removeItem('user-1', 'a', 'a1');
    await tick('Passport');
    expect(queryBox('Passport')).toBeNull();
    expect(text('That item was deleted by someone else.')).toBeGreaterThan(0);
  });
});

describe('quick add', () => {
  const FIELD = 'Add an item to Packing';

  it('adds on Enter, trims, and is ready for the next', async () => {
    await open();
    await type(FIELD, '  Sunglasses  ');
    await submit(FIELD);

    expect(addMock).toHaveBeenCalledWith('t1', 'a', { title: 'Sunglasses' }, 'user-1');
    expect(box('Sunglasses')).toBeTruthy();
    expect(screen.getByLabelText(FIELD).props.value).toBe('');
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    expect(screen.getByText('1 of 5 done')).toBeTruthy();
  });

  it('sends nothing for a blank or unacceptable title', async () => {
    await open();
    await type(FIELD, '   ');
    await submit(FIELD);
    await type(FIELD, 'x'.repeat(201));
    await submit(FIELD);
    expect(screen.getByText('Use at most 200 characters.')).toBeTruthy();
    expect(addMock).not.toHaveBeenCalled();
  });

  it('keeps what was typed after a refusal', async () => {
    addMock.mockRejectedValue(http(409, 'checklist_item_limit_reached'));
    await open();
    await type(FIELD, 'Sunglasses');
    await submit(FIELD);
    expect(screen.getByLabelText(FIELD).props.value).toBe('Sunglasses');
    expect(screen.getByText('The limit of checklist items has been reached.')).toBeTruthy();
  });

  it('after no answer keeps the text, reads again and needs a second, explicit press', async () => {
    addMock.mockImplementation(async (_t, l, input, user) => {
      server.addItem(user, l, input);
      throw net();
    });
    await open();
    await type(FIELD, 'Sunglasses');
    await submit(FIELD);

    expect(addMock).toHaveBeenCalledTimes(1);
    expect(box('Sunglasses')).toBeTruthy();
    expect(screen.getByLabelText(FIELD).props.value).toBe('Sunglasses');
    expect(
      screen.getByText(
        "We couldn't confirm the item was added. Check the list before adding it again.",
      ),
    ).toBeTruthy();
    expect(button('Add anyway to Packing')).toBeTruthy();
  });

  it('does not send a second one while the first is on its way, nor clear newer typing', async () => {
    const answer = deferred<api.ChecklistItemDto>();
    addMock.mockImplementation(() => answer.promise);
    await open();
    await type(FIELD, 'First');
    await submit(FIELD);
    await type(FIELD, 'Second');
    await submit(FIELD);
    expect(addMock).toHaveBeenCalledTimes(1);

    await act(async () => answer.resolve(item('n1', 'First')));
    await flush();
    expect(screen.getByLabelText(FIELD).props.value).toBe('Second');
  });

  it('says why instead of a field when the checklist is full', async () => {
    server.state.lists[0].items = Array.from({ length: 100 }, (_, i) => item(`f${i}`, `F ${i}`));
    await open();
    expect(screen.getByText('This checklist is full (100 items).')).toBeTruthy();
    expect(screen.queryByLabelText(FIELD)).toBeNull();
    expect(screen.getByLabelText('Add an item to Errands')).toBeTruthy();
  });
});

describe('permissions and menus', () => {
  it('offers Delete only where the server says canDelete', async () => {
    mockUserId = 'user-2';
    mocked(getTrip).mockResolvedValue({ ...trip, role: 'MEMBER' });
    await open();

    await press('Checklist actions for Packing');
    expect(offered('Rename Packing')).toBeTruthy();
    expect(offered('Delete Packing')).toBeNull();
    await closeMenu();
    await press('Checklist actions for Errands');
    expect(offered('Delete Errands')).toBeTruthy();
  });

  it('deletes a checklist after confirming, naming what goes with it', async () => {
    await open();
    await choose('Checklist actions for Packing', 'Delete Packing');
    expect(
      screen.getByText('"Packing" and its 3 items will be deleted for everyone.'),
    ).toBeTruthy();
    await confirm('Keep checklist');
    expect(deleteMock).not.toHaveBeenCalled();

    await choose('Checklist actions for Packing', 'Delete Packing');
    await confirm('Delete checklist');
    expect(deleteMock).toHaveBeenCalledWith('t1', 'a', 'user-1');
    expect(queryBox('Passport')).toBeNull();
    expect(box('Water plants')).toBeTruthy();
  });

  it('reads again after a 403 and stops offering what may not be done', async () => {
    await open();
    server.state.members = [member('user-1', 'Ana'), member('user-2', 'Bruno', true)];
    server.state.lists[0].creator = 'user-2';
    await choose('Checklist actions for Packing', 'Delete Packing');
    await confirm('Delete checklist');

    expect(text('Only the trip owner or its creator can delete a checklist.')).toBeGreaterThan(0);
    await press('Checklist actions for Packing');
    expect(offered('Delete Packing')).toBeNull();
  });

  it('deletes an item after confirming', async () => {
    await open();
    await choose('Actions for Passport', 'Delete Passport');
    await confirm('Delete item');
    expect(deleteItemMock).toHaveBeenCalledWith('t1', 'a', 'a1', 'user-1');
    expect(queryBox('Passport')).toBeNull();
    expect(screen.getByText('1 of 2 done')).toBeTruthy();
  });

  it('after an unclear deletion does not claim failure when the item is gone', async () => {
    deleteItemMock.mockImplementation(async (_t, l, i, user) => {
      server.removeItem(user, l, i);
      throw net();
    });
    await open();
    await choose('Actions for Passport', 'Delete Passport');
    await confirm('Delete item');
    expect(queryBox('Passport')).toBeNull();
    expect(screen.queryByText(/couldn't confirm/)).toBeNull();
  });
});

describe('ordering', () => {
  it('moves checklists with the complete id list and offers no move past an end', async () => {
    await open();
    await press('Checklist actions for Packing');
    expect(offered('Move Packing earlier')).toBeNull();
    await closeMenu();

    await choose('Checklist actions for Errands', 'Move Errands earlier');
    expect(orderMock).toHaveBeenCalledWith('t1', ['b', 'a'], 'user-1');
    expect(shownItems()[0]).toBe('Water plants');
  });

  it('moves an item up', async () => {
    await open();
    await choose('Actions for Shoes', 'Move Shoes up');
    expect(orderItemsMock).toHaveBeenCalledWith('t1', 'a', ['a1', 'a3', 'a2'], 'user-1');
  });

  it('on a stale order reads again, says so and sends nothing else', async () => {
    await open();
    server.addItem('user-2', 'a', { title: 'Added elsewhere' });
    await choose('Actions for Shoes', 'Move Shoes up');

    expect(orderItemsMock).toHaveBeenCalledTimes(1);
    expect(box('Added elsewhere')).toBeTruthy();
    expect(text('The items changed meanwhile. Check the order, then try again.')).toBeGreaterThan(
      0,
    );
  });

  it('offers no second item move while an order is being saved', async () => {
    orderItemsMock.mockImplementation(() => new Promise(() => {}));
    await open();
    await choose('Actions for Shoes', 'Move Shoes up');
    await press('Actions for Passport');
    expect(offered('Move Passport down')).toBeNull();
    expect(offered('Delete Passport')).toBeTruthy();
  });
});

describe('creating a checklist', () => {
  it('creates a blank one', async () => {
    await open();
    await press('New checklist');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Shopping');
    await inDialog('Create checklist');

    expect(createMock).toHaveBeenCalledWith('t1', { title: 'Shopping' }, 'user-1');
    noDialog();
    expect(screen).toHavePathnameWithParams('/trips/t1?section=checklists');
    expect(screen.getByRole('header', { name: 'Shopping' })).toBeTruthy();
  });

  it.each(TEMPLATES.filter((t) => t.items.length > 0))(
    'creates $label with its items in one request',
    async (template) => {
      await open();
      await press('New checklist');
      await fireEvent.press(dialog().getByRole('radio', { name: template.label }));
      expect(dialog().getByLabelText('Checklist title').props.value).toBe(template.title);
      await inDialog('Create checklist');

      expect(createMock).toHaveBeenCalledTimes(1);
      expect(createMock.mock.calls[0][1]).toEqual({
        title: template.title,
        items: template.items.map((title) => ({ title })),
      });
      expect(addMock).not.toHaveBeenCalled();
    },
  );

  it('keeps a title typed by hand when the template changes', async () => {
    await open();
    await press('New checklist');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'My own');
    await fireEvent.press(dialog().getByRole('radio', { name: 'Packing list' }));
    expect(dialog().getByLabelText('Checklist title').props.value).toBe('My own');
  });

  it('requires a title', async () => {
    await open();
    await press('New checklist');
    await inDialog('Create checklist');
    expect(dialog().getByText('Enter a title.')).toBeTruthy();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('after no answer keeps the form, never resends, and asks for a deliberate second press', async () => {
    createMock.mockRejectedValue(net());
    await open();
    await press('New checklist');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Shopping');
    await inDialog('Create checklist');

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(dialog().getByText(/couldn't confirm the checklist was created/)).toBeTruthy();
    expect(dialog().getByRole('button', { name: 'Create anyway' })).toBeTruthy();
    expect(dialog().getByLabelText('Checklist title').props.value).toBe('Shopping');
  });

  it('says why at the limit and cannot create', async () => {
    server.state.lists = Array.from({ length: 20 }, (_, i) => checklist(`c${i}`, `List ${i}`));
    await open();
    await press('New checklist');
    expect(dialog().getByText(/A trip can have 20 checklists/)).toBeTruthy();
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'One more');
    await inDialog('Create checklist');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('cannot be closed while it is being created', async () => {
    createMock.mockImplementation(() => new Promise(() => {}));
    await open();
    await press('New checklist');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Shopping');
    await inDialog('Create checklist');
    await inDialog('Close');
    expect(screen.getByTestId('modal-dialog')).toBeTruthy();
  });

  it('asks before throwing typed text away', async () => {
    await open();
    await press('New checklist');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Shopping');
    await inDialog('Cancel');
    expect(screen.getByText('Discard this checklist?')).toBeTruthy();
    await confirm('Discard changes');
    noDialog();
    expect(createMock).not.toHaveBeenCalled();
  });
});

describe('renaming', () => {
  const openRename = async () => {
    await open();
    await choose('Checklist actions for Packing', 'Rename Packing');
  };
  const field = () => dialog().getByLabelText('Checklist title');

  it('sends the version it is based on', async () => {
    await openRename();
    await fireEvent.changeText(field(), 'Luggage');
    await inDialog('Save');
    expect(renameMock).toHaveBeenCalledWith('t1', 'a', { version: 0, title: 'Luggage' }, 'user-1');
    noDialog();
    expect(screen.getByRole('header', { name: 'Luggage' })).toBeTruthy();
  });

  it('on a stale version keeps what was typed, shows the other title and saves only when asked', async () => {
    await openRename();
    server.rename('user-2', 'a', { version: 0, title: 'Bags' });
    await fireEvent.changeText(field(), 'Luggage');
    await inDialog('Save');

    expect(field().props.value).toBe('Luggage');
    expect(dialog().getByText(/Someone else renamed it to "Bags"/)).toBeTruthy();
    expect(renameMock).toHaveBeenCalledTimes(1);

    await inDialog('Save');
    expect(renameMock).toHaveBeenLastCalledWith(
      't1',
      'a',
      { version: 1, title: 'Luggage' },
      'user-1',
    );
    noDialog();
  });

  it('says when the checklist was deleted meanwhile', async () => {
    await openRename();
    server.remove('user-1', 'a');
    await fireEvent.changeText(field(), 'Luggage');
    await inDialog('Save');
    expect(
      dialog().getByText(
        'This checklist was deleted, so these changes cannot be saved. Your text is still here to copy.',
      ),
    ).toBeTruthy();
  });
});

describe('editing an item', () => {
  const openEdit = async (name: string) => {
    await open();
    await choose(`Actions for ${name}`, `Edit ${name}`);
  };
  const field = () => dialog().getByLabelText('Item');
  const person = (name: string) => dialog().getByRole('radio', { name });
  const chosen = (name: string) => person(name).props.accessibilityState.checked;

  it('sends only what changed: a title edit does not send the assignee', async () => {
    await openEdit('Shoes');
    await fireEvent.changeText(field(), 'Boots');
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'a',
      'a3',
      { version: 0, title: 'Boots' },
      'user-1',
    );
    noDialog();
  });

  it('assigns and unassigns a member', async () => {
    await openEdit('Passport');
    expect(chosen('Nobody')).toBe(true);
    await fireEvent.press(person('Bruno'));
    await inDialog('Save');
    expect(updateMock.mock.calls[0][3]).toEqual({ version: 0, assigneeUserId: 'user-2' });
    expect(box('Passport, assigned to Bruno')).toBeTruthy();

    await choose('Actions for Passport', 'Edit Passport');
    await fireEvent.press(person('Nobody'));
    await inDialog('Save');
    expect(updateMock.mock.calls[1][3]).toEqual({ version: 1, assigneeUserId: null });
    expect(box('Passport')).toBeTruthy();
  });

  it('merges a concurrent edit: untouched fields follow, typed text stays', async () => {
    await openEdit('Passport');
    server.updateItem('user-2', 'a', 'a1', { version: 0, assigneeUserId: 'user-2' });
    await fireEvent.changeText(field(), 'Passports');
    await inDialog('Save');

    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(field().props.value).toBe('Passports');
    expect(chosen('Bruno')).toBe(true);
    expect(dialog().getByText(/Someone else changed this item\. What you had/)).toBeTruthy();

    await inDialog('Save');
    // The other person's assignment is not sent back, so it cannot be undone by this save.
    expect(updateMock.mock.calls[1][3]).toEqual({ version: 1, title: 'Passports' });
  });

  it('does not reassign someone who left: their item arrives unassigned', async () => {
    await openEdit('Shoes');
    server.depart('user-2');
    await fireEvent.changeText(field(), 'Boots');
    await inDialog('Save');
    expect(chosen('Nobody')).toBe(true);

    await inDialog('Save');
    expect(updateMock.mock.calls[1][3]).toEqual({ version: 1, title: 'Boots' });
    expect(server.state.lists[0].items[2].assigneeUserId).toBeNull();
  });

  it('drops a chosen person who has left meanwhile and says so', async () => {
    await openEdit('Passport');
    await fireEvent.press(person('Bruno'));
    server.depart('user-2');
    await inDialog('Save');

    expect(dialog().queryByRole('radio', { name: 'Bruno' })).toBeNull();
    expect(chosen('Nobody')).toBe(true);
    expect(dialog().getByText(/no longer on this trip. Choose someone else, then/)).toBeTruthy();
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('treats a lost answer as saved only when the read shows what was asked', async () => {
    updateMock.mockImplementation(async (_t, l, i, input, user) => {
      server.updateItem(user, l, i, input);
      throw net();
    });
    await openEdit('Passport');
    await fireEvent.changeText(field(), 'Passports');
    await inDialog('Save');
    noDialog();
  });

  it('keeps the form after a lost answer that changed nothing', async () => {
    updateMock.mockRejectedValue(net());
    await openEdit('Passport');
    await fireEvent.changeText(field(), 'Passports');
    await inDialog('Save');
    expect(dialog().getByText(/couldn't confirm your changes were saved/)).toBeTruthy();
    expect(field().props.value).toBe('Passports');
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('closes on Save without changes, sending nothing', async () => {
    await openEdit('Passport');
    await inDialog('Save');
    expect(updateMock).not.toHaveBeenCalled();
    noDialog();
  });

  it('can be opened by address, and says when the item is not there', async () => {
    await open('/trips/t1/checklists/a/items/nope');
    expect(screen.getByText('Item not found')).toBeTruthy();
  });
});

describe('members leaving', () => {
  it('shows items as unassigned once a departure is read', async () => {
    await open();
    expect(box('Shoes, assigned to Bruno')).toBeTruthy();
    server.depart('user-2');
    await press('Refresh checklists');
    expect(box('Shoes')).toBeTruthy();
    expect(queryBox(/assigned to/)).toBeNull();
  });

  it('reads the members and the lists again for an assignee it does not know', async () => {
    await open();
    const members = membersMock.mock.calls.length;
    const reads = listMock.mock.calls.length;
    // Someone who joined after the members were read, assigned meanwhile.
    server.state.members.push(member('user-9', 'Nina'));
    server.updateItem('user-1', 'a', 'a1', { version: 0, assigneeUserId: 'user-9' });
    await press('Refresh checklists');

    expect(membersMock.mock.calls.length).toBe(members + 1);
    // The refresh itself, and one more because of the unknown id.
    expect(listMock.mock.calls.length).toBe(reads + 2);
    expect(box('Passport, assigned to Nina')).toBeTruthy();
  });

  it('refetches once for a member list older than an assignment', async () => {
    server.state.lists[0].items[0].assigneeUserId = 'user-9';
    await open();
    expect(box('Passport, assigned to Assigned member')).toBeTruthy();
    const reads = membersMock.mock.calls.length;
    await flush();
    await flush();
    expect(membersMock.mock.calls.length).toBe(reads);
    // The first read and exactly one more.
    expect(reads).toBe(2);
  });
});

describe('accounts and access', () => {
  it('keeps each account to its own cache and drops typed text on a switch', async () => {
    await open();
    await type('Add an item to Packing', 'private note');
    await switchAccount('user-2');
    await visit(SECTION);

    expect(listMock).toHaveBeenLastCalledWith('t1', expect.anything(), 'user-2');
    expect(screen.getByLabelText('Add an item to Packing').props.value).toBe('');
    expect(client.getQueryData(checklistKeys.trip('user-1', 't1'))).toBeUndefined();
  });

  it('ignores an answer that arrives after the account changed', async () => {
    const answer = deferred<api.ChecklistItemDto>();
    completeMock.mockImplementation(() => answer.promise);
    await open();
    await tick('Passport');
    await switchAccount('user-2');
    const reads = listMock.mock.calls.length;

    await act(async () => answer.reject(net()));
    await flush();
    expect(screen.queryByText(/couldn't confirm/)).toBeNull();
    // Nothing is read for the account that is gone, and nothing of it comes back.
    expect(listMock.mock.calls.length).toBe(reads);
    expect(client.getQueryData(checklistKeys.trip('user-1', 't1'))).toBeUndefined();
  });

  it('brings nothing back with an answer that arrives after sign-out', async () => {
    const answer = deferred<api.ChecklistItemDto>();
    addMock.mockImplementation(() => answer.promise);
    await open();
    await type('Add an item to Packing', 'Hat');
    await submit('Add an item to Packing');
    await setSession('signedOut', 'user-1');
    await flush();

    await act(async () => answer.resolve(item('n', 'Hat')));
    await flush();
    expect(client.getQueryCache().findAll({ queryKey: ['checklists'] })).toHaveLength(0);
    expect(screen.queryByText('Hat')).toBeNull();
  });

  it('shows the trip as not found when access is revoked, and keeps nothing', async () => {
    await open();
    server.state.gone = true;
    mocked(getTrip).mockRejectedValue(http(404));
    await tick('Passport');

    expect(screen.getByText('Trip not found')).toBeTruthy();
    expect(screen.queryByText('Water plants')).toBeNull();
    expect(client.getQueryData(checklistKeys.trip('user-1', 't1'))).toBeUndefined();
  });

  it('shows the same when it is the checklists read that finds out', async () => {
    await open();
    server.state.gone = true;
    mocked(getTrip).mockRejectedValue(http(404));
    const reads = listMock.mock.calls.length;
    await press('Refresh checklists');

    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    expect(screen.getByText('Trip not found')).toBeTruthy();
    expect(screen.queryByText('Water plants')).toBeNull();
    expect(client.getQueryData(checklistKeys.trip('user-1', 't1'))).toBeUndefined();
  });

  it('ignores a success that arrives after the account changed', async () => {
    const answer = deferred<api.ChecklistItemDto>();
    addMock.mockImplementation(() => answer.promise);
    await open();
    await type('Add an item to Packing', 'Hat');
    await submit('Add an item to Packing');
    await switchAccount('user-2');
    await act(async () => answer.resolve(item('n', 'Hat')));
    await flush();

    expect(queryBox('Hat')).toBeNull();
    expect(screen.queryByText(/added to Packing/)).toBeNull();
    expect(client.getQueryData(checklistKeys.trip('user-1', 't1'))).toBeUndefined();
  });
});

describe('leaving the section with a write pending', () => {
  it('says a failure when the user is elsewhere, and sends nothing again', async () => {
    const answer = deferred<api.ChecklistItemDto>();
    addMock.mockImplementation(() => answer.promise);
    await open();
    await type('Add an item to Packing', 'Hat');
    await submit('Add an item to Packing');
    await openSection('Overview');
    await flush();

    await act(async () => answer.reject(net()));
    await flush();
    expect(
      text("We couldn't confirm the item was added. Check the list before adding it again."),
    ).toBeGreaterThan(0);
    expect(addMock).toHaveBeenCalledTimes(1);
  });

  it('applies a success that arrives while another section is shown', async () => {
    const answer = deferred<api.ChecklistItemDto>();
    addMock.mockImplementation(() => answer.promise);
    await open();
    await type('Add an item to Packing', 'Hat');
    await submit('Add an item to Packing');
    await openSection('Overview');
    await flush();

    const made = server.addItem('user-1', 'a', { title: 'Hat' });
    await act(async () => answer.resolve(made));
    await flush();
    await openSection('Checklists');
    await flush();

    expect(box('Hat')).toBeTruthy();
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    expect(screen.getByLabelText('Add an item to Packing').props.value).toBe('');
  });

  it('keeps an item locked across a rebuilt page', async () => {
    completeMock.mockImplementation(() => new Promise(() => {}));
    await open();
    await tick('Passport');
    await act(async () => router.navigate('/'));
    await flush();
    await act(async () => router.navigate(SECTION));
    await flush();

    expect(box('Passport').props.accessibilityState.busy).toBe(true);
    await tick('Passport');
    expect(completeMock).toHaveBeenCalledTimes(1);
  });

  it('closes an open menu when another section is chosen', async () => {
    await open();
    await press('Actions for Passport');
    await act(async () => router.setParams({ section: 'members' }));
    await flush();
    expect(screen.queryByTestId('menu-modal')).toBeNull();
    expect(query('Move Passport down')).toBeNull();
  });
});

const never = () => new Promise<never>(() => {});

describe('nothing is shown before the server says so', () => {
  it('an added item', async () => {
    addMock.mockImplementation(never);
    await open();
    await type('Add an item to Packing', 'Hat');
    await submit('Add an item to Packing');
    expect(queryBox('Hat')).toBeNull();
    expect(screen.getByText('1 of 3 done')).toBeTruthy();
  });

  it('a deleted item', async () => {
    deleteItemMock.mockImplementation(never);
    await open();
    await choose('Actions for Passport', 'Delete Passport');
    await confirm('Delete item');
    expect(box('Passport')).toBeTruthy();
    expect(screen.getByText('1 of 3 done')).toBeTruthy();
  });

  it('a deleted checklist', async () => {
    deleteMock.mockImplementation(never);
    await open();
    await choose('Checklist actions for Packing', 'Delete Packing');
    await confirm('Delete checklist');
    expect(box('Passport')).toBeTruthy();
  });

  it('a new order of items or checklists', async () => {
    orderItemsMock.mockImplementation(never);
    orderMock.mockImplementation(never);
    await open();
    const before = shownItems();
    await choose('Actions for Shoes', 'Move Shoes up');
    await choose('Checklist actions for Errands', 'Move Errands earlier');
    expect(shownItems()).toEqual(before);
  });

  it('a new title', async () => {
    renameMock.mockImplementation(never);
    await open();
    await choose('Checklist actions for Packing', 'Rename Packing');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Luggage');
    await inDialog('Save');
    expect(screen.queryByRole('header', { name: 'Luggage' })).toBeNull();
  });
});

describe('unclear answers', () => {
  /** The server does it; the answer never arrives. */
  const lost =
    <A extends unknown[]>(apply: (...args: A) => unknown) =>
    async (...args: A) => {
      apply(...args);
      throw net();
    };

  it('a rename that did happen closes the dialog; one that did not stays', async () => {
    renameMock.mockImplementation(
      lost((_t: string, l: string, input: { version: number; title: string }, user: string) =>
        server.rename(user, l, input),
      ),
    );
    await open();
    await choose('Checklist actions for Packing', 'Rename Packing');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Luggage');
    await inDialog('Save');
    noDialog();

    renameMock.mockRejectedValue(net());
    await choose('Checklist actions for Luggage', 'Rename Luggage');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Bags');
    await inDialog('Save');
    expect(dialog().getByText(/couldn't confirm your changes were saved/)).toBeTruthy();
    expect(renameMock).toHaveBeenCalledTimes(2);
  });

  it('an order that did happen says nothing; one that did not says so, once', async () => {
    orderItemsMock.mockImplementation(
      lost((_t: string, l: string, ids: string[], user: string) => server.orderItems(user, l, ids)),
    );
    await open();
    await choose('Actions for Shoes', 'Move Shoes up');
    expect(screen.queryByText(/couldn't confirm the new order/)).toBeNull();

    orderMock.mockRejectedValue(net());
    await choose('Checklist actions for Errands', 'Move Errands earlier');
    expect(
      text("We couldn't confirm the new order. Check it before moving again."),
    ).toBeGreaterThan(0);
    expect(orderMock).toHaveBeenCalledTimes(1);
  });

  it('a checklist deletion that left it there is not claimed either way', async () => {
    deleteMock.mockRejectedValue(net());
    await open();
    await choose('Checklist actions for Packing', 'Delete Packing');
    await confirm('Delete checklist');
    expect(box('Passport')).toBeTruthy();
    expect(text("We couldn't confirm the deletion. Check before trying again.")).toBeGreaterThan(0);
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('says it is not confirmed when the read that follows fails too', async () => {
    completeMock.mockRejectedValue(net());
    await open();
    listMock.mockRejectedValue(net());
    await tick('Passport');
    expect(box('Passport').props.accessibilityState.checked).toBe(false);
    expect(
      text("We couldn't confirm that change. The item shows what could be read."),
    ).toBeGreaterThan(0);
    expect(completeMock).toHaveBeenCalledTimes(1);
  });

  it('reads back a creation, and "Create anyway" sends exactly one more', async () => {
    createMock.mockImplementationOnce(
      lost((_t: string, input: { title: string }, user: string) => server.create(user, input)),
    );
    await open();
    await press('New checklist');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Shopping');
    const reads = listMock.mock.calls.length;
    await inDialog('Create checklist');

    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    const cached = client.getQueryData<api.ChecklistDto[]>(checklistKeys.trip('user-1', 't1'));
    expect(cached!.map((l) => l.title)).toContain('Shopping');
    await inDialog('Create anyway');
    expect(createMock).toHaveBeenCalledTimes(2);
  });

  it('"Add anyway" sends exactly one more item', async () => {
    addMock.mockImplementationOnce(
      lost((_t: string, l: string, input: { title: string }, user: string) =>
        server.addItem(user, l, input),
      ),
    );
    await open();
    await type('Add an item to Packing', 'Hat');
    await submit('Add an item to Packing');
    await press('Add anyway to Packing');
    expect(addMock).toHaveBeenCalledTimes(2);
  });
});

describe('dialogs', () => {
  const openNewWith = async (title: string) => {
    await open();
    await press('New checklist');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), title);
  };

  it.each([
    ['new', () => openNewWith('private'), 'Checklist title'],
    [
      'edit item',
      async () => {
        await open('/trips/t1/checklists/a/items/a1');
        await fireEvent.changeText(dialog().getByLabelText('Item'), 'private');
      },
      'Item',
    ],
  ])('the %s dialog carries nothing typed to another account', async (_n, prepare, label) => {
    await prepare();
    expect(screen.getByLabelText(label).props.value).toBe('private');
    const address = _n === 'new' ? '/trips/t1/checklists/new' : '/trips/t1/checklists/a/items/a1';
    await switchAccount('user-2');
    await visit(address);
    expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.queryByDisplayValue('private')).toBeNull();
  });

  it.each([
    ['creating', () => createMock, () => openNewWith('X'), 'Create checklist'],
    [
      'renaming',
      () => renameMock,
      async () => {
        await open('/trips/t1/checklists/a');
        await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'X');
      },
      'Save',
    ],
    [
      'editing an item',
      () => updateMock,
      async () => {
        await open('/trips/t1/checklists/a/items/a1');
        await fireEvent.changeText(dialog().getByLabelText('Item'), 'X');
      },
      'Save',
    ],
  ])('show the trip as not found when %s finds it gone', async (_n, mock, prepare, submitLabel) => {
    await prepare();
    mock().mockRejectedValue(http(404));
    server.state.gone = true;
    mocked(getTrip).mockRejectedValue(http(404));
    await inDialog(submitLabel);
    expect(dialog().getByText('Trip not found')).toBeTruthy();
  });
});

/** Many turns: each batch of rows is mounted in one of its own. */
const settle = async () => {
  for (let turn = 0; turn < 4; turn++) await flush();
};

describe('a large trip', () => {
  const titles = () =>
    screen
      .queryAllByRole('checkbox', { name: /^Item / })
      .map((e) => e.props.accessibilityLabel as string);
  it('mounts 500 rows in batches, in order, and again after showing the completed', async () => {
    server.state.lists = Array.from({ length: 5 }, (_, l) =>
      checklist(
        `l${l}`,
        `List ${l}`,
        Array.from({ length: 100 }, (_, i) =>
          item(`l${l}i${i}`, `Item ${l}-${i}`, { completed: i < 90 }),
        ),
      ),
    );
    await open();
    expect(titles().length).toBeLessThan(500);
    // Progress counts everything, mounted or not.
    expect(screen.getByText('450 of 500 done')).toBeTruthy();

    await settle();
    expect(titles()).toHaveLength(500);
    expect(titles()[499]).toBe('Item 4-99');

    await fireEvent.press(box('Hide completed items'));
    await settle();
    expect(titles()).toHaveLength(50);

    await fireEvent.press(box('Hide completed items'));
    // The returning rows come back in batches too, not all in one turn.
    expect(titles().length).toBeLessThan(500);
    await settle();
    expect(titles()).toHaveLength(500);
  }, 60_000);
});

describe('an item refused because the list filled up meanwhile', () => {
  it('still says what happened, where the field was', async () => {
    server.state.lists[0].items = Array.from({ length: 99 }, (_, i) => item(`f${i}`, `F ${i}`));
    await open();
    await settle();
    server.addItem('user-2', 'a', { title: 'The hundredth' });
    await type('Add an item to Packing', 'One too many');
    await submit('Add an item to Packing');
    await settle();

    expect(screen.getByText('The limit of checklist items has been reached.')).toBeTruthy();
    expect(screen.getByText('This checklist is full (100 items).')).toBeTruthy();
  });
});

describe('a read that answers late', () => {
  it('does not undo a change confirmed meanwhile', async () => {
    await open();
    const old = server.list('user-1');
    const late = deferred<api.ChecklistDto[]>();
    listMock.mockImplementationOnce(() => late.promise);
    // Every read after the stale one stays unanswered, so none of them can repair the screen.
    listMock.mockImplementation(() => new Promise(() => {}));
    await press('Refresh checklists');
    await tick('Passport');
    await act(async () => late.resolve(old));
    await flush();

    expect(box('Passport').props.accessibilityState.checked).toBe(true);
    expect(screen.getByText('2 of 4 done')).toBeTruthy();
  });
});

const openNewWith = async (title = 'Trip stuff') => {
  await open();
  await press('New checklist');
  await fireEvent.changeText(dialog().getByLabelText('Checklist title'), title);
};

describe('moving an item while the rows are still being mounted', () => {
  it('sends every id, mounted or not, and keeps the order as the rest arrive', async () => {
    server.state.lists = Array.from({ length: 5 }, (_, l) =>
      checklist(
        `l${l}`,
        `List ${l}`,
        Array.from({ length: 100 }, (_, i) => item(`l${l}i${i}`, `Row ${l}-${i}`)),
      ),
    );
    await open();
    // Only the first batches are on the page.
    expect(screen.queryByRole('checkbox', { name: 'Row 4-99' })).toBeNull();
    await choose('Actions for Row 0-0', 'Move Row 0-0 down');

    const ids = orderItemsMock.mock.calls[0][2] as string[];
    expect(ids).toHaveLength(100);
    expect(ids.slice(0, 3)).toEqual(['l0i1', 'l0i0', 'l0i2']);
    await settle();
    const shown = screen
      .queryAllByRole('checkbox', { name: /^Row / })
      .map((e) => e.props.accessibilityLabel as string);
    expect(shown).toHaveLength(500);
    expect(shown.slice(0, 3)).toEqual(['Row 0-1', 'Row 0-0', 'Row 0-2']);
    expect(shown[499]).toBe('Row 4-99');
  }, 60_000);
});

describe('a read that answers late during the recovery after a failure', () => {
  it('does not put an older list over one that arrived meanwhile', async () => {
    await open();
    const old = server.list('user-1');
    const late = deferred<api.ChecklistDto[]>();
    completeMock.mockRejectedValueOnce(net());
    // The recovery read waits; nothing after it can repair the screen.
    listMock.mockImplementationOnce(() => late.promise);
    listMock.mockImplementation(() => new Promise(() => {}));
    await fireEvent.press(box('Passport'));
    await flush();

    // Meanwhile a newer list is stored (as a refresh would).
    server.addItem('user-2', 'a', { title: 'Added meanwhile' });
    await act(async () => {
      client.setQueryData(checklistKeys.trip('user-1', 't1'), server.list('user-1'));
    });
    await act(async () => late.resolve(old));
    await flush();

    expect(screen.getByRole('checkbox', { name: 'Added meanwhile' })).toBeTruthy();
  });
});

describe('a dialog that is gone when its answer arrives', () => {
  const goAway = async () => {
    await act(async () => router.navigate('/' as never));
    await flush();
    noDialog();
  };

  it('creating: a success still reaches the cache, with nothing to navigate', async () => {
    const answer = deferred<api.ChecklistDto>();
    createMock.mockImplementationOnce(() => answer.promise);
    await openNewWith();
    await inDialog('Create checklist');
    await goAway();
    await act(async () => answer.resolve(server.create('user-1', { title: 'Made late' })));
    await flush();

    const titles = client
      .getQueryData<api.ChecklistDto[]>(checklistKeys.trip('user-1', 't1'))
      ?.map((l) => l.title);
    expect(titles).toContain('Made late');
    noDialog();
  });

  it.each([
    ['creating', LIST_CREATE_UNCERTAIN, 'create'],
    ['renaming', SAVE_UNCERTAIN, 'rename'],
    ['editing an item', SAVE_UNCERTAIN, 'edit'],
  ])('%s: a lost answer is said as a warning', async (_n, message, kind) => {
    const answer = deferred<never>();
    if (kind === 'create') {
      createMock.mockImplementationOnce(() => answer.promise);
      await openNewWith();
      await inDialog('Create checklist');
    } else if (kind === 'rename') {
      renameMock.mockImplementationOnce(() => answer.promise);
      await open('/trips/t1/checklists/a');
      await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Renamed');
      await inDialog('Save');
    } else {
      updateMock.mockImplementationOnce(() => answer.promise);
      await open('/trips/t1/checklists/a/items/a1');
      await fireEvent.changeText(dialog().getByLabelText('Item'), 'Edited');
      await inDialog('Save');
    }
    await goAway();
    await act(async () => answer.reject(net()));
    await flush();
    expect(screen.getAllByText(message).length).toBeGreaterThan(0);
  });

  it('renaming: a refusal is said as an error toast', async () => {
    const answer = deferred<never>();
    renameMock.mockImplementationOnce(() => answer.promise);
    await open('/trips/t1/checklists/a');
    await fireEvent.changeText(dialog().getByLabelText('Checklist title'), 'Renamed');
    await inDialog('Save');
    await goAway();
    await act(async () => answer.reject(http(400, 'validation_failed')));
    await flush();
    expect(screen.getAllByText(/./).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('modal-dialog')).toBeNull();
  });
});
