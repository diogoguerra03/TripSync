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
import { Text, Dimensions } from 'react-native';

import { listActivities } from '@/api/activities';
import { ApiError } from '@/api/client';
import {
  listInvitations,
  listMembers,
  removeMember,
  resendInvitation,
  transferOwnership,
  type MemberDto,
} from '@/api/collaboration';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { deleteTrip, getTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripEdit from '@/app/(tabs)/trips/[id]/edit';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import TripInvite from '@/app/(tabs)/trips/[id]/invite';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { itineraryKeys } from '@/features/itinerary/itineraryCache';
import { memberKeys } from '@/features/members/memberKeys';
import { INVITE_RESEND_RECORDED_MESSAGE } from '@/features/members/messages';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { chooseAction, offersAction, openActionMenu } from './menuActions.testkit';
import { tripKeys } from './useTrips';
import { currentSection, openSection } from '@/features/trips/sectionNav.testkit';

/**
 * The trip's workspace: its three sections, the Overview, and that moving between sections loses
 * nothing that is under way. Real router, page and caches; only the network and session are faked.
 */

let mockUserId = 'user-1';
const mockSubscribers = new Set<() => void>();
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
// Resend is hidden in the product while no email can be delivered; this test uses it.
jest.mock('@/features/members/delivery', () => ({ EMAIL_DELIVERY_AVAILABLE: true }));
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/invitations', () => ({ listMyInvitations: async () => [] }));
jest.mock('@/api/activities', () => ({ listActivities: jest.fn() }));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(),
  listInvitations: jest.fn(),
  removeMember: jest.fn(),
  transferOwnership: jest.fn(),
  resendInvitation: jest.fn(),
}));
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));

const membersMock = listMembers as jest.Mock;
const invitationsMock = listInvitations as jest.Mock;
const activitiesMock = listActivities as jest.Mock;
const removeMock = removeMember as jest.Mock;
const transferMock = transferOwnership as jest.Mock;
const getMock = getTrip as jest.Mock;

const owned: TripDto = {
  id: 't1',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2099-03-12',
  endDate: '2099-03-18',
  description: 'Tiles and trams.',
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  role: 'OWNER',
  memberCount: 3,
};
const member = (userId: string, displayName: string, role: MemberDto['role']): MemberDto => ({
  userId,
  displayName,
  role,
  joinedAt: '2026-01-01T00:00:00Z',
});

let server: TripDto = owned;
let members: MemberDto[] = [];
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
  '(tabs)/trips/[id]/edit': TripEdit,
  '(tabs)/trips/[id]/invite': TripInvite,
};

beforeEach(() => {
  [membersMock, invitationsMock, activitiesMock, removeMock, transferMock, getMock].forEach((m) =>
    m.mockReset(),
  );
  (listTrips as jest.Mock).mockReset();
  (deleteTrip as jest.Mock).mockReset();
  (resendInvitation as jest.Mock).mockReset();
  mockUserId = 'user-1';
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  server = owned;
  members = [
    member('user-1', 'Ana Costa', 'OWNER'),
    member('user-2', 'Bo', 'MEMBER'),
    member('user-3', '   ', 'MEMBER'),
  ];
  (listTrips as jest.Mock).mockImplementation(async () => [server]);
  getMock.mockImplementation(async () => server);
  membersMock.mockImplementation(async () => members);
  invitationsMock.mockImplementation(async () => [
    {
      id: 'i1',
      tripId: 't1',
      inviteeType: 'EMAIL',
      inviteeEmail: 'cy@example.com',
      inviteeUsername: null,
      status: 'PENDING',
      createdAt: '2026-11-20T10:00:00Z',
      lastSentAt: '2026-11-20T10:00:00Z',
      expiresAt: '2099-01-01T00:00:00Z',
    },
  ]);
  activitiesMock.mockImplementation(async () => []);
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

async function open(query = '') {
  await renderRouter(routes, { initialUrl: `/trips/t1${query}` });
  await screen.findByRole('header', { name: 'Spring in Lisbon' });
}
const tab = (name: string) => openSection(name);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const noButton = (name: string | RegExp) => screen.queryByRole('button', { name });
const dialog = () => within(screen.getByTestId('alert-dialog'));
const menus = () => screen.queryAllByTestId('menu-modal');
const confirm = (name: string) => fireEvent.press(dialog().getByRole('button', { name }));
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => (resolve = res));
  return { promise, resolve };
}
/** What the server holds once Bo owns the trip. */
function handOver() {
  server = { ...owned, role: 'MEMBER', ownerId: 'user-2' };
  members = [member('user-2', 'Bo', 'OWNER'), member('user-1', 'Ana Costa', 'MEMBER')];
}

describe('sections', () => {
  it('ties each opened section tab to its panel, and no tab to a panel not yet there (wide)', async () => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width: 1280 } });
    try {
      await tiesTabsToPanels();
    } finally {
      Dimensions.set({ window });
    }
  });

  it('names each opened section as a region on phones, where the bar has no tabs', async () => {
    await open();
    const region = (name: string) =>
      screen.container.queryAll(
        (node) => node.props.role === 'region' && node.props['aria-label'] === name,
      ).length > 0;
    expect(screen.queryByRole('tab', { name: 'Overview' })).toBeNull();
    expect(region('Overview')).toBe(true);
    expect(region('Members')).toBe(false);
    await tab('Members');
    expect(region('Members')).toBe(true);
    expect(currentSection()).toBe('Members');
  });

  async function tiesTabsToPanels() {
    await open();
    const named = (name: string) => screen.getByRole('tab', { name });
    const panelOf = (name: string) =>
      screen.container.queryAll((node) => node.props.id === named(name).props['aria-controls']);

    expect(named('Members').props['aria-controls']).toBeUndefined();
    expect(named('Overview').props['aria-controls']).toEqual(expect.any(String));
    expect(panelOf('Overview')[0].props).toMatchObject({
      role: 'tabpanel',
      'aria-labelledby': named('Overview').props.id,
    });

    for (const name of ['Members', 'Itinerary']) {
      await tab(name);
      expect(panelOf(name)).toHaveLength(1);
      expect(panelOf(name)[0].props).toMatchObject({
        role: 'tabpanel',
        'aria-labelledby': named(name).props.id,
      });
    }
  }

  it('opens Members directly (and so after a refresh)', async () => {
    await open('?section=members');
    expect(currentSection()).toBe('Members');
    expect(await screen.findByText('Ana Costa')).toBeTruthy();
    expect(screen).toHavePathnameWithParams('/trips/t1?section=members');
    expect(activitiesMock).not.toHaveBeenCalled();
  });

  it('shows the Overview for an address naming no section it has', async () => {
    await open('?section=photos');
    expect(currentSection()).toBe('Overview');
    expect(screen.getByLabelText('Trip summary')).toBeTruthy();
  });

  it('switches in place, with a day only in the itinerary address, which is remembered', async () => {
    await open('?section=itinerary&day=2099-03-14');
    await tab('Members');
    expect(screen).toHavePathnameWithParams('/trips/t1?section=members');
    await tab('Overview');
    expect(screen).toHavePathnameWithParams('/trips/t1');
    await tab('Itinerary');
    expect(screen).toHavePathnameWithParams('/trips/t1?section=itinerary&day=2099-03-14');
    expect(router.canGoBack()).toBe(false);
  });

  it.each([
    ['Invite', 'invite', () => fireEvent.press(button('Invite'))],
    ['Edit trip', 'edit', () => chooseAction('Edit trip')],
  ])('closing the %s dialog returns to Members', async (_, route, openDialog) => {
    await open();
    await tab('Members');
    await screen.findByText('Ana Costa');
    await openDialog();
    expect(screen).toHavePathname(`/trips/t1/${route}`);
    await fireEvent.press(button('Close'));
    expect(screen).toHavePathnameWithParams('/trips/t1?section=members');
    expect(currentSection()).toBe('Members');
  });
});

describe('a directly opened Invite dialog', () => {
  it('closes to Members', async () => {
    await renderRouter(routes, { initialUrl: '/trips/t1/invite' });
    await screen.findByLabelText('Email or username');
    await fireEvent.press(button('Close'));
    expect(screen).toHavePathnameWithParams('/trips/t1?section=members');
    expect(await screen.findByText('Ana Costa')).toBeTruthy();
    expect(router.canGoBack()).toBe(false);
  });
});

describe('overview', () => {
  it('summarises the trip once and asks for no members, invitations or activities', async () => {
    await open();
    const summary = within(screen.getByLabelText('Trip summary'));
    expect(summary.getByText(/^12 Mar - 18 Mar 2099/)).toBeTruthy();
    expect(summary.getByText(/7 days · 6 nights$/)).toBeTruthy();
    // An upcoming trip is the default: no chip says so.
    expect(summary.queryByText('Upcoming')).toBeNull();
    expect(summary.getByText('3 travellers')).toBeTruthy();
    // The destination is the page's subtitle: the summary does not say it again.
    expect(screen.getAllByText('Lisbon, Portugal')).toHaveLength(1);
    expect(summary.queryByText('Lisbon, Portugal')).toBeNull();
    // Enabled, the links carry their address (held ones must not: see the transfer test).
    expect(screen.getByRole('link', { name: 'Edit description' }).props.href).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My Trips' }).props.href).toBeTruthy();
    expect(membersMock).not.toHaveBeenCalled();
    expect(invitationsMock).not.toHaveBeenCalled();
    expect(activitiesMock).not.toHaveBeenCalled();
  });

  it('says nothing about travellers when the trip has none to count or does not say', async () => {
    server = { ...owned, memberCount: undefined };
    await open();
    expect(screen.queryByText(/travellers?$/)).toBeNull();
    expect(screen.queryByText(/members?$/)).toBeNull();
  });

  it('says nothing about travellers on a trip of one', async () => {
    server = { ...owned, memberCount: 1 };
    await open();
    expect(screen.queryByText(/travellers?$/)).toBeNull();
  });

  it('offers a way into every other section, asking the server nothing for it', async () => {
    await open();
    const links = within(screen.getByTestId('trip-section-links'));
    expect(links.getByRole('header', { name: 'Sections' })).toBeTruthy();
    expect(links.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
      'Go to Itinerary',
      'Go to Bookings',
      'Go to Expenses',
      'Go to Checklists',
      'Go to Members',
    ]);
    // No counts, nothing read for them.
    expect(activitiesMock).not.toHaveBeenCalled();
    expect(membersMock).not.toHaveBeenCalled();
  });

  it.each([
    ['Itinerary', '/trips/t1?section=itinerary'],
    ['Checklists', '/trips/t1?section=checklists'],
    ['Members', '/trips/t1?section=members'],
  ])(
    'a shortcut opens %s the way the tabs do (the address changes in place)',
    async (name, url) => {
      await open();
      await fireEvent.press(button(`Go to ${name}`));
      expect(screen).toHavePathnameWithParams(url);
      expect(currentSection()).toBe(name);
      // Back on the Overview, the shortcuts are there again.
      await tab('Overview');
      expect(screen).toHavePathnameWithParams('/trips/t1');
      expect(button(`Go to ${name}`)).toBeTruthy();
    },
  );

  it('wide screens: the shortcuts are there too, beside the tabs', async () => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width: 1280 } });
    try {
      await open();
      expect(within(screen.getByTestId('trip-section-links')).getAllByRole('button')).toHaveLength(
        5,
      );
      await fireEvent.press(button('Go to Bookings'));
      expect(screen).toHavePathnameWithParams('/trips/t1?section=bookings');
      expect(screen.getByRole('tab', { name: 'Bookings', selected: true })).toBeTruthy();
    } finally {
      Dimensions.set({ window });
    }
  });

  it('shows no count of activities, whether or not the itinerary was read', async () => {
    activitiesMock.mockImplementation(async () => [{ id: 'a' }, { id: 'b' }]);
    await open();
    const key = itineraryKeys.trip('user-1', 't1');
    expect(client.getQueryState(key)).toBeUndefined();
    expect(screen.queryByText(/activit/)).toBeNull();

    // An itinerary read later (and any value, 0 included) never turns into a number here.
    await act(async () => void client.setQueryData(key, [{ id: 'a' }, { id: 'b' }]));
    expect(screen.queryByText(/activit/)).toBeNull();
    await act(async () => void client.setQueryData(key, []));
    expect(screen.queryByText(/^0 /)).toBeNull();
    expect(activitiesMock).not.toHaveBeenCalled();
  });

  it('keeps editing in reach: the owner edits a description', async () => {
    await open();
    expect(screen.getByText('Tiles and trams.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit description' })).toBeTruthy();
  });

  it('the owner adds a description when there is none', async () => {
    server = { ...owned, description: null };
    await open();
    expect(screen.getByRole('link', { name: 'Add a description' })).toBeTruthy();
  });

  it('a member sees only the text, and nothing at all when there is none', async () => {
    server = { ...owned, description: null, role: 'MEMBER', ownerId: 'someone-else' };
    await open();
    await screen.findByLabelText('Trip summary');
    expect(screen.queryByRole('link', { name: 'Add a description' })).toBeNull();
    expect(screen.queryByText('No description yet')).toBeNull();
    expect(screen.queryByText('About this trip')).toBeNull();
  });
});

describe('members section', () => {
  it('draws initials, with a fallback, and menus only for the others', async () => {
    await open('?section=members');
    await screen.findByText('Ana Costa');
    for (const initials of ['AC', 'B', '?']) {
      expect(screen.getByText(initials, { includeHiddenElements: true })).toBeTruthy();
    }
    expect(screen.getByText('Unnamed member')).toBeTruthy();
    expect(button('Member actions for Bo')).toBeTruthy();
    expect(button('Member actions for Unnamed member')).toBeTruthy();
    expect(noButton('Member actions for Ana Costa')).toBeNull();
  });

  it('counts pending invitations only while the pending list is shown', async () => {
    await open('?section=members');
    expect(await screen.findByText('1 pending')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'All' }));
    await screen.findByText('cy@example.com');
    expect(screen.queryByText('1 pending')).toBeNull();
  });
});

describe('menus', () => {
  it.each([
    ['member', 'Remove Bo from the trip'],
    ['invitation', 'Revoke invitation for cy@example.com'],
    ['trip', 'Delete trip'],
  ])('the %s menu closes when the section changes, and stays closed', async (_, action) => {
    await open('?section=members');
    await screen.findByText('cy@example.com');
    await screen.findByText('Bo');
    await openActionMenu(action);
    expect(menus()).toHaveLength(1);
    await act(async () => router.setParams({ section: 'itinerary' }));
    expect(menus()).toHaveLength(0);
    await act(async () => router.setParams({ section: 'members' }));
    expect(menus()).toHaveLength(0);
  });

  it.each([
    ['member', 'Remove Bo from the trip'],
    ['invitation', 'Revoke invitation for cy@example.com'],
    ['trip', 'Delete trip'],
  ])('the %s menu closes when the role is lost under it', async (_, action) => {
    await open('?section=members');
    await screen.findByText('cy@example.com');
    await screen.findByText('Bo');
    await openActionMenu(action);
    server = { ...owned, role: 'MEMBER', ownerId: 'user-2' };
    await act(async () => client.refetchQueries({ queryKey: tripKeys.detail('user-1', 't1') }));
    await waitFor(() => expect(menus()).toHaveLength(0));
    expect(noButton(/^(Member|Invitation) actions for /)).toBeNull();
    expect(await offersAction('Delete trip')).toBe(false);

    // The role comes back: the menu does not come back with it.
    server = owned;
    await act(async () => client.refetchQueries({ queryKey: tripKeys.detail('user-1', 't1') }));
    await screen.findByRole('button', { name: 'Member actions for Bo' });
    expect(menus()).toHaveLength(0);
  });

  it('a member menu closes when its member is gone', async () => {
    await open('?section=members');
    await screen.findByText('Bo');
    await openActionMenu('Remove Bo from the trip');
    const all = members;
    const read = () =>
      act(async () =>
        client.refetchQueries({ queryKey: memberKeys.list('user-1', 't1'), exact: true }),
      );
    members = all.filter((m) => m.userId !== 'user-2');
    await read();
    await waitFor(() => expect(menus()).toHaveLength(0));
    members = all;
    await read();
    await screen.findByRole('button', { name: 'Member actions for Bo' });
    expect(menus()).toHaveLength(0);
  });
});

describe('requests under way while another section is shown', () => {
  async function startTransfer() {
    const answer = deferred();
    transferMock.mockReturnValue(answer.promise);
    await open('?section=members');
    await screen.findByText('Bo');
    await screen.findByText('cy@example.com');
    await chooseAction('Transfer ownership to Bo');
    await confirm('Transfer ownership');
    return answer;
  }

  it('a transfer keeps every owner action held, wherever the user goes', async () => {
    const answer = await startTransfer();
    for (const section of ['Overview', 'Itinerary', 'Members']) {
      await tab(section);
      expect(button('Trip actions').props.accessibilityState.disabled).toBe(true);
    }
    // The Overview's edit link is held too, and has nowhere to go (no `href` to follow).
    await tab('Overview');
    const edit = screen.getByRole('link', { name: 'Edit description' });
    expect(edit.props.accessibilityState.disabled).toBe(true);
    expect(edit.props.href).toBeUndefined();
    await fireEvent.press(edit);
    expect(screen).toHavePathname('/trips/t1');

    await tab('Members');
    expect(button('Invite').props.accessibilityState.disabled).toBe(true);
    const invitationRow = button('Invitation actions for cy@example.com');
    expect(invitationRow.props.accessibilityState.disabled).toBe(true);
    // Still the same request: shown as pending, and nothing can start a second one.
    expect(button('Member actions for Bo').props.accessibilityState.busy).toBe(true);
    await fireEvent.press(button('Member actions for Bo'));
    expect(menus()).toHaveLength(0);
    expect(transferMock).toHaveBeenCalledTimes(1);

    await act(async () => answer.resolve());
  });

  it('a transfer answered on the Overview takes the owner controls and invitations away', async () => {
    const answer = await startTransfer();
    await tab('Overview');
    expect(screen.getByRole('link', { name: 'Edit description' })).toBeTruthy();
    const asked = invitationsMock.mock.calls.length;
    handOver();
    await act(async () => answer.resolve());

    expect(await screen.findByText('Ownership transferred')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit description' })).toBeNull();
    expect(await offersAction('Delete trip')).toBe(false);
    expect(await offersAction('Leave trip')).toBe(true);
    expect(client.getQueryData(memberKeys.invitations('user-1', 't1', 'PENDING'))).toBeUndefined();

    await tab('Members');
    expect(noButton(/^Member actions for /)).toBeNull();
    expect(noButton('Invite')).toBeNull();
    expect(screen.queryByText('cy@example.com')).toBeNull();
    expect(invitationsMock.mock.calls.length).toBe(asked);
  });

  it('a role lost elsewhere forgets the invitations even from another section', async () => {
    await open('?section=members');
    await screen.findByText('cy@example.com');
    await tab('Overview');
    server = { ...owned, role: 'MEMBER', ownerId: 'user-2' };
    await act(async () => client.refetchQueries({ queryKey: tripKeys.detail('user-1', 't1') }));
    await waitFor(() =>
      expect(
        client.getQueryData(memberKeys.invitations('user-1', 't1', 'PENDING')),
      ).toBeUndefined(),
    );
  });

  it('a removal answered on another section is reported and not sent twice', async () => {
    const answer = deferred();
    removeMock.mockReturnValue(answer.promise);
    await open('?section=members');
    await screen.findByText('Bo');
    await chooseAction('Remove Bo from the trip');
    await confirm('Remove member');
    await tab('Overview');
    await tab('Members');
    expect(button('Member actions for Bo').props.accessibilityState.busy).toBe(true);
    for (const name of ['Member actions for Bo', 'Member actions for Unnamed member']) {
      await fireEvent.press(button(name));
      expect(menus()).toHaveLength(0);
    }
    expect(screen.queryByTestId('alert-dialog')).toBeNull();
    await tab('Itinerary');
    members = members.filter((m) => m.userId !== 'user-2');
    await act(async () => answer.resolve());
    expect(await screen.findByText('Member removed')).toBeTruthy();
    expect(removeMock).toHaveBeenCalledTimes(1);
    await tab('Members');
    expect(screen.queryByText('Bo')).toBeNull();
  });

  it('a resend stays one request across sections, and the filter is kept', async () => {
    const answer = deferred();
    (resendInvitation as jest.Mock).mockReturnValue(answer.promise);
    await open('?section=members');
    await screen.findByText('cy@example.com');
    await fireEvent.press(screen.getByRole('radio', { name: 'All' }));
    await screen.findByText('cy@example.com');
    await chooseAction('Resend invitation to cy@example.com');
    await tab('Overview');
    await tab('Members');
    expect(screen.getByRole('radio', { name: 'All', checked: true })).toBeTruthy();
    const row = button('Invitation actions for cy@example.com');
    expect(row.props.accessibilityState.busy).toBe(true);
    await fireEvent.press(row);
    expect(menus()).toHaveLength(0);
    await tab('Overview');
    await act(async () => answer.resolve());
    expect(await screen.findByText(INVITE_RESEND_RECORDED_MESSAGE)).toBeTruthy();
    expect(resendInvitation).toHaveBeenCalledTimes(1);
  });

  it('while the trip is being deleted the breadcrumb has no address to follow', async () => {
    (deleteTrip as jest.Mock).mockReturnValue(new Promise(() => {}));
    await open();
    await chooseAction('Delete trip');
    await confirm('Delete trip');
    await screen.findByText('Deleting this trip...');
    const crumb = screen.getByRole('link', { name: 'My Trips' });
    expect(crumb.props.accessibilityState.disabled).toBe(true);
    expect(crumb.props.href).toBeUndefined();
  });

  it('an unconfirmed delete is said above whichever section is shown', async () => {
    (deleteTrip as jest.Mock).mockRejectedValue(new ApiError('timeout', 0, 'x'));
    await open('?section=members');
    await chooseAction('Delete trip');
    await confirm('Delete trip');
    expect(await screen.findByText(/This trip is still accessible right now/)).toBeTruthy();
    await tab('Itinerary');
    expect(screen.getByText(/This trip is still accessible right now/)).toBeTruthy();
    expect(await offersAction('Delete trip')).toBe(false);
    expect(await offersAction('Edit trip')).toBe(true);
  });
});

describe('another account', () => {
  it.each(['Remove Bo from the trip', 'Revoke invitation for cy@example.com', 'Delete trip'])(
    'gets no menu left open ("%s") and nothing of the previous one',
    async (action) => {
      await open('?section=members');
      await screen.findByText('cy@example.com');
      await screen.findByText('Bo');
      await openActionMenu(action);

      // The same trip, as an ordinary member sees it; its member list never answers.
      server = { ...owned, role: 'MEMBER', ownerId: 'user-9' };
      membersMock.mockImplementation(() => new Promise(() => {}));
      client.setQueryData(tripKeys.detail('user-2', 't1'), server);
      await act(async () => {
        mockUserId = 'user-2';
        mockSubscribers.forEach((changed) => changed());
      });

      expect(menus()).toHaveLength(0);
      expect(screen.queryByText('Bo')).toBeNull();
      expect(screen.queryByText('cy@example.com')).toBeNull();
      expect(noButton(/^(Member|Invitation) actions for /)).toBeNull();
      expect(screen.queryByTestId('alert-dialog')).toBeNull();
      expect(removeMock).not.toHaveBeenCalled();
    },
  );
});
