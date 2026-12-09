import { QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
  within,
} from 'expo-router/testing-library';
import { router } from 'expo-router';
import { act } from 'react';
import { Text } from 'react-native';

import { ApiError } from '@/api/client';
import {
  createInvitation,
  listInvitations,
  listMembers,
  resendInvitation,
  revokeInvitation,
  type InvitationDto,
  type MemberDto,
} from '@/api/collaboration';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import TripInvite from '@/app/(tabs)/trips/[id]/invite';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { supabase } from '@/lib/supabase';

import { tripKeys } from '@/features/trips/useTrips';

import { memberKeys } from './memberKeys';
import {
  CHECK_AGAIN_ACCESSIBILITY_LABEL,
  CHECK_AGAIN_LABEL,
  inviteCreatedMessage,
  INVITE_HELP_TEXT,
  INVITEE_HINT,
  INVITE_RESEND_RECORDED_MESSAGE,
  INVITE_USERNAME_NOT_FOUND_MESSAGE,
  PERMISSION_CHANGED_MESSAGE,
  RESEND_FAILED_TITLE,
  resendLabel,
  revokeLabel,
  STILL_NO_ACCESS_MESSAGE,
} from './messages';

import { chooseAction, offersAction, openActionMenu } from '@/features/trips/menuActions.testkit';

/**
 * Real expo-router, root navigator, trip stack, details page and Invite dialog. Only the network
 * (api/trips, api/collaboration), the session and the tab navigator (a plain Slot) are stand-ins.
 */

let mockUserId = 'user-1';
const mockListeners = new Set<() => void>();
jest.mock('@/features/auth/AuthProvider', () => ({
  // Reactive like the real provider: a user change re-renders every consumer.
  useAuth: () => {
    const id = jest.requireActual('react').useSyncExternalStore(
      (listener: () => void) => {
        mockListeners.add(listener);
        return () => mockListeners.delete(listener);
      },
      () => mockUserId,
    );
    return { status: 'signedIn', user: { id } };
  },
}));
const switchUser = (id: string) =>
  act(async () => {
    mockUserId = id;
    mockListeners.forEach((l) => l());
  });
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
// Delivery is off in the product (Resend is hidden). The resend tests below switch it on, as the
// day a provider exists; the tests of the hidden state switch it off.
const mockDelivery = { on: true };
jest.mock('./delivery', () => ({
  get EMAIL_DELIVERY_AVAILABLE() {
    return mockDelivery.on;
  },
}));
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/trips', () => ({ listTrips: jest.fn(), getTrip: jest.fn() }));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(),
  listInvitations: jest.fn(),
  createInvitation: jest.fn(),
  revokeInvitation: jest.fn(),
  resendInvitation: jest.fn(),
}));

const getTripMock = getTrip as jest.Mock;
const membersMock = listMembers as jest.Mock;
const invitationsMock = listInvitations as jest.Mock;
const createMock = createInvitation as jest.Mock;
const revokeMock = revokeInvitation as jest.Mock;
const resendMock = resendInvitation as jest.Mock;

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
const owner: MemberDto = {
  userId: 'user-1',
  displayName: 'Ana',
  role: 'OWNER',
  joinedAt: '2026-01-01T00:00:00Z',
};
const guest: MemberDto = {
  userId: 'user-2',
  displayName: 'Bo',
  role: 'MEMBER',
  joinedAt: '2026-01-02T00:00:00Z',
};
const inv = (id: string, email: string, status: InvitationDto['status'], extra = {}) => ({
  id,
  tripId: 't1',
  inviteeType: 'EMAIL' as const,
  inviteeEmail: email,
  inviteeUsername: null,
  status,
  createdAt: '2026-11-20T10:00:00Z',
  lastSentAt: '2026-11-20T10:00:00Z',
  expiresAt: '2099-01-01T00:00:00Z',
  ...extra,
});
const userInv = (id: string, username: string | null, status: InvitationDto['status']) => ({
  id,
  tripId: 't1',
  inviteeType: 'USER' as const,
  inviteeEmail: null,
  inviteeUsername: username,
  status,
  createdAt: '2026-11-20T10:00:00Z',
  lastSentAt: '2026-11-20T10:00:00Z',
  expiresAt: '2099-01-01T00:00:00Z',
});

const http = (status: number, code?: string, retryAfterSeconds?: number) =>
  new ApiError('http', status, 'RAW SERVER TEXT', { code, retryAfterSeconds });
const net = () => new ApiError('network', 0, 'x');

let client = createQueryClient({ retryDelay: 0 });

seedCurrentUsers(client);
function Root() {
  return (
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RootNavigator />
      </FeedbackProvider>
    </QueryClientProvider>
  );
}
const routes = {
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': () => {
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(auth)/login': () => <Text>login</Text>,
  '(tabs)/_layout': () => {
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(tabs)/index': () => <Text>my trips</Text>,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/invite': TripInvite,
};

let invitations: InvitationDto[] = [];

beforeEach(() => {
  [getTripMock, membersMock, invitationsMock, createMock, revokeMock, resendMock].forEach((m) =>
    m.mockReset(),
  );
  (listTrips as jest.Mock).mockReset();
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  mockUserId = 'user-1';
  mockDelivery.on = true;
  invitations = [inv('i1', 'cy@example.com', 'PENDING')];
  getTripMock.mockImplementation(async () => trip);
  membersMock.mockImplementation(async () => [owner, guest]);
  invitationsMock.mockImplementation(async (_id: string, filter: string) =>
    filter === 'ALL' ? invitations : invitations.filter((i) => i.status === 'PENDING'),
  );
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

async function openDetails() {
  await renderRouter(routes, { initialUrl: '/trips/t1?section=members' });
  await screen.findByRole('header', { name: 'Spring in Lisbon' });
}
/** The overflow buttons of the invitation rows: one per row that can still be acted on. */
const rowMenus = () => screen.queryAllByRole('button', { name: /^Invitation actions for / });
const btn = (name: string) => screen.getByRole('button', { name });
const dialog = () => within(screen.getByTestId('alert-dialog'));
const behind = { includeHiddenElements: true };

describe('members', () => {
  it('lists display names, badges the owner only and marks the signed-in user', async () => {
    await openDetails();
    expect(await screen.findByText('Ana')).toBeTruthy();
    expect(screen.getByText('Bo')).toBeTruthy();
    expect(screen.getByText('Owner')).toBeTruthy();
    // A member is the default: only the owner is badged.
    expect(screen.queryByText('Member')).toBeNull();
    expect(screen.getByText('2 members')).toBeTruthy();
    expect(screen.getAllByText('You')).toHaveLength(1);
    expect(membersMock).toHaveBeenCalledWith('t1', expect.anything(), 'user-1');
  });

  it('says nothing extra to an owner who is the only member: Invite is the prompt', async () => {
    membersMock.mockImplementation(async () => [owner]);
    await openDetails();
    // The Invite button is the one prompt: no sentence repeats it, and no description either.
    expect(await screen.findByText('1 member')).toBeTruthy();
    expect(screen.queryByText(/It's just you so far/)).toBeNull();
    expect(screen.queryByText(/Invite someone by email or username/)).toBeNull();
    expect(btn('Invite')).toBeTruthy();
  });

  it('shows a loading state, then an error with Retry', async () => {
    membersMock.mockRejectedValueOnce(http(500));
    await openDetails();
    expect(await screen.findByText('Could not load members')).toBeTruthy();
    await fireEvent.press(
      within(screen.getByLabelText('Members and invitations')).getAllByRole('button', {
        name: 'Try again',
      })[0],
    );
    expect(await screen.findByText('Ana')).toBeTruthy();
    expect(membersMock).toHaveBeenCalledTimes(2);
  });
});

describe('owner and member', () => {
  it('the owner sees Invite and the invitations with Resend and Revoke', async () => {
    await openDetails();
    expect(await screen.findByText('cy@example.com')).toBeTruthy();
    expect(btn('Invite')).toBeTruthy();
    expect(await offersAction(resendLabel('cy@example.com'))).toBe(true);
    expect(await offersAction(revokeLabel('cy@example.com'))).toBe(true);
    // The filter tab and the row's status badge both say it, in words.
    expect(screen.getAllByText('Pending')).toHaveLength(2);
    expect(invitationsMock).toHaveBeenCalledWith('t1', 'PENDING', expect.anything(), 'user-1');
  });

  it('hides Resend while no email can be delivered, and keeps Revoke', async () => {
    mockDelivery.on = false;
    await openDetails();
    expect(await screen.findByText('cy@example.com')).toBeTruthy();
    expect(await offersAction(resendLabel('cy@example.com'))).toBe(false);
    expect(await offersAction(revokeLabel('cy@example.com'))).toBe(true);
    expect(resendMock).not.toHaveBeenCalled();
  });

  it('a member sees the members only and the invitations are never requested', async () => {
    getTripMock.mockImplementation(async () => ({ ...trip, role: 'MEMBER', ownerId: 'user-2' }));
    await openDetails();
    expect(await screen.findByText('Ana')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(screen.queryByText('Invitations')).toBeNull();
    expect(rowMenus()).toHaveLength(0);
    expect(await offersAction('Leave trip')).toBe(true);
    expect(await offersAction('Edit trip')).toBe(false);
    expect(invitationsMock).not.toHaveBeenCalled();
  });

  it('the reported role wins over ownerId', async () => {
    getTripMock.mockImplementation(async () => ({ ...trip, role: 'MEMBER' }));
    await openDetails();
    await screen.findByText('Ana');
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(invitationsMock).not.toHaveBeenCalled();
  });
});

describe('invitation filter', () => {
  beforeEach(() => {
    invitations = [
      inv('i1', 'cy@example.com', 'PENDING'),
      inv('i2', 'di@example.com', 'EXPIRED'),
      inv('i3', 'ed@example.com', 'REVOKED'),
      inv('i4', 'fa@example.com', 'ACCEPTED'),
      inv('i5', 'gu@example.com', 'PENDING', { expiresAt: '2020-01-01T00:00:00Z' }),
    ];
  });

  it('PENDING by default, ALL on request; only a pending row has actions', async () => {
    await openDetails();
    expect(await screen.findByText('cy@example.com')).toBeTruthy();
    expect(screen.queryByText('di@example.com')).toBeNull();

    await fireEvent.press(screen.getByRole('radio', { name: 'All' }));
    expect(await screen.findByText('di@example.com')).toBeTruthy();
    expect(invitationsMock).toHaveBeenCalledWith('t1', 'ALL', expect.anything(), 'user-1');
    for (const label of ['Expired', 'Revoked', 'Accepted']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    // The server's status decides: the two PENDING rows are open, EXPIRED, REVOKED, ACCEPTED are not.
    expect(rowMenus()).toHaveLength(2);
    expect(await offersAction(resendLabel('cy@example.com'))).toBe(true);
    expect(await offersAction(revokeLabel('cy@example.com'))).toBe(true);
    // Distinguishable by invitee, with the visible text unchanged.
    expect(await offersAction(resendLabel('gu@example.com'))).toBe(true);
    expect(await offersAction(revokeLabel('gu@example.com'))).toBe(true);
    await openActionMenu(resendLabel('gu@example.com'));
    expect(screen.getByText('Resend')).toBeTruthy();
    expect(screen.getByText('Revoke')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'All' }).props.accessibilityState.checked).toBe(true);
  });

  it('the device clock is not consulted: PENDING past its expiresAt keeps its actions', async () => {
    // The real clock is long past 2020; the server (whose clock decides) still says PENDING.
    invitations = [inv('i5', 'gu@example.com', 'PENDING', { expiresAt: '2020-01-01T00:00:00Z' })];
    await openDetails();
    await screen.findByText('gu@example.com');
    expect(await offersAction(resendLabel('gu@example.com'))).toBe(true);
    expect(await offersAction(revokeLabel('gu@example.com'))).toBe(true);
    expect(screen.queryByText('Expired')).toBeNull();
  });

  it('a server status of EXPIRED hides the actions', async () => {
    invitations = [inv('i2', 'di@example.com', 'EXPIRED', { expiresAt: '2099-01-01T00:00:00Z' })];
    await openDetails();
    await fireEvent.press(await screen.findByRole('radio', { name: 'All' }));
    await screen.findByText('di@example.com');
    expect(screen.getAllByText('Expired').length).toBeGreaterThan(0);
    expect(rowMenus()).toHaveLength(0);
  });

  it('the row buttons have one distinguishable name per invitee', async () => {
    invitations = [inv('i1', 'cy@example.com', 'PENDING'), inv('i2', 'di@example.com', 'PENDING')];
    await openDetails();
    await screen.findByText('di@example.com');
    const names = rowMenus().map((b) => b.props.accessibilityLabel);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    // Nothing is offered until a row's menu is opened, and then only that row's actions.
    expect(screen.queryByText('Revoke')).toBeNull();
    await openActionMenu(revokeLabel('di@example.com'));
    expect(screen.getByRole('menuitem' as never, { name: revokeLabel('di@example.com') }));
    expect(
      screen.queryByRole('menuitem' as never, { name: revokeLabel('cy@example.com') }),
    ).toBeNull();
  });

  it('shows dates, and the recorded send only when it differs from the creation', async () => {
    invitations = [
      inv('i1', 'cy@example.com', 'PENDING', { lastSentAt: '2026-11-21T10:00:00Z' }),
      inv('i2', 'di@example.com', 'PENDING'),
    ];
    await openDetails();
    await screen.findByText('cy@example.com');
    expect(screen.getAllByText(/^Created \d+ \w+ 2026, \d\d:\d\d$/)).toHaveLength(2);
    expect(screen.getAllByText(/^Expires 1 Jan 2099, /)).toHaveLength(2);
    expect(screen.getAllByText(/^Last send recorded /)).toHaveLength(1);
  });
});

describe('empty invitation lists', () => {
  it('PENDING and ALL have their own empty state', async () => {
    invitations = [];
    await openDetails();
    expect(await screen.findByText('No pending invitations')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'All' }));
    expect(await screen.findByText('No invitations yet')).toBeTruthy();
  });

  it('a failed list shows a Retry that loads it', async () => {
    invitationsMock.mockRejectedValueOnce(http(500));
    await openDetails();
    expect(await screen.findByText('Could not load invitations')).toBeTruthy();
    await fireEvent.press(
      within(screen.getByLabelText('Members and invitations')).getAllByRole('button', {
        name: 'Try again',
      })[0],
    );
    expect(await screen.findByText('cy@example.com')).toBeTruthy();
  });
});

describe('revoke', () => {
  it('asks first; Keep invitation sends nothing', async () => {
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(revokeLabel('cy@example.com'));
    expect(await screen.findByText('Revoke this invitation?')).toBeTruthy();
    await fireEvent.press(dialog().getByRole('button', { name: 'Keep invitation' }));
    expect(revokeMock).not.toHaveBeenCalled();
  });

  it('confirming sends once, says so and refreshes the list', async () => {
    revokeMock.mockImplementation(async () => {
      invitations = [];
    });
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(revokeLabel('cy@example.com'));
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: 'Revoke invitation' }));
    expect(await screen.findByText('Invitation revoked')).toBeTruthy();
    expect(revokeMock).toHaveBeenCalledTimes(1);
    expect(revokeMock).toHaveBeenCalledWith('t1', 'i1', undefined, 'user-1');
    expect(await screen.findByText('No pending invitations')).toBeTruthy();
    expect(screen.queryByText('cy@example.com')).toBeNull();
  });

  it('409 invitation_not_pending says so in words and refreshes the list', async () => {
    revokeMock.mockImplementation(async () => {
      invitations = [];
      throw http(409, 'invitation_not_pending');
    });
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(revokeLabel('cy@example.com'));
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: 'Revoke invitation' }));
    expect(await screen.findByText('That invitation can no longer be changed.')).toBeTruthy();
    expect(await screen.findByText('No pending invitations')).toBeTruthy();
    expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
  });

  it('404 says the invitation is gone and reads the list and the trip again', async () => {
    revokeMock.mockRejectedValue(http(404));
    await openDetails();
    await screen.findByText('cy@example.com');
    const tripReads = getTripMock.mock.calls.length;
    await chooseAction(revokeLabel('cy@example.com'));
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: 'Revoke invitation' }));
    expect(await screen.findByText(/That invitation could not be found/)).toBeTruthy();
    await waitFor(() => expect(getTripMock.mock.calls.length).toBeGreaterThan(tripReads));
  });

  it('an unclear result is not reported as success and the list is read again', async () => {
    revokeMock.mockRejectedValue(net());
    await openDetails();
    await screen.findByText('cy@example.com');
    const reads = invitationsMock.mock.calls.length;
    await chooseAction(revokeLabel('cy@example.com'));
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: 'Revoke invitation' }));
    expect(await screen.findByText(/couldn't confirm the invitation was revoked/)).toBeTruthy();
    expect(revokeMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(invitationsMock.mock.calls.length).toBeGreaterThan(reads));
  });
});

describe('resend', () => {
  it('records a send, says delivery is not available and shows the new time', async () => {
    resendMock.mockImplementation(async () => {
      invitations = [
        inv('i1', 'cy@example.com', 'PENDING', { lastSentAt: '2026-11-21T11:00:00Z' }),
      ];
      return invitations[0];
    });
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(resendLabel('cy@example.com'));
    expect(await screen.findByText(INVITE_RESEND_RECORDED_MESSAGE)).toBeTruthy();
    expect(resendMock).toHaveBeenCalledTimes(1);
    expect(resendMock).toHaveBeenCalledWith('t1', 'i1', undefined, 'user-1');
    expect(await screen.findByText(/^Last send recorded /)).toBeTruthy();
  });

  it('a 429 resend_cooldown shows the server Retry-After and sends no second request', async () => {
    resendMock.mockRejectedValue(http(429, 'resend_cooldown', 42));
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(resendLabel('cy@example.com'));
    expect(
      await screen.findByText(
        'Please wait before resending this invitation. Try again in 42 seconds.',
      ),
    ).toBeTruthy();
    expect(await screen.findByText(RESEND_FAILED_TITLE)).toBeTruthy();
    expect(resendMock).toHaveBeenCalledTimes(1);
    // The server stays the authority: the button is usable again straight away.
    await chooseAction(resendLabel('cy@example.com'));
    await waitFor(() => expect(resendMock).toHaveBeenCalledTimes(2));
  });

  it('a 429 hourly_limit_reached shows the wait in minutes', async () => {
    resendMock.mockRejectedValue(http(429, 'hourly_limit_reached', 1500));
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(resendLabel('cy@example.com'));
    expect(await screen.findByText(/Try again in 25 minutes\./)).toBeTruthy();
  });

  it('409 invitation_not_pending refreshes the list', async () => {
    resendMock.mockImplementation(async () => {
      invitations = [];
      throw http(409, 'invitation_not_pending');
    });
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(resendLabel('cy@example.com'));
    expect(await screen.findByText('That invitation can no longer be changed.')).toBeTruthy();
    expect(await screen.findByText('No pending invitations')).toBeTruthy();
  });

  it('an unclear result says it could not be confirmed (no retry on its own)', async () => {
    resendMock.mockRejectedValue(new ApiError('timeout', 0, 'x'));
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(resendLabel('cy@example.com'));
    expect(await screen.findByText(/couldn't confirm the send was recorded/)).toBeTruthy();
    expect(resendMock).toHaveBeenCalledTimes(1);
  });
});

describe('user-bound invitations', () => {
  /** Which of the rows' menus offer Resend. */
  async function resendable() {
    const offered: string[] = [];
    for (const row of rowMenus()) {
      const invitee = String(row.props.accessibilityLabel).replace('Invitation actions for ', '');
      if (await offersAction(resendLabel(invitee))) offered.push(invitee);
    }
    return offered;
  }
  /** Nothing on screen or spoken may be a placeholder for a missing identity. */
  const expectNoPlaceholders = () => {
    expect(screen.queryByText(/\bnull\b|\bundefined\b|^@?$/)).toBeNull();
    expect(screen.queryByLabelText(/\bnull\b|\bundefined\b|@$/)).toBeNull();
  };

  it('shows @username, with Revoke and no Resend', async () => {
    invitations = [userInv('u1', 'dee.d', 'PENDING')];
    await openDetails();
    expect(await screen.findByText('@dee.d')).toBeTruthy();
    expect(await offersAction(revokeLabel('@dee.d'))).toBe(true);
    expect(await resendable()).toEqual([]);
    await openActionMenu(revokeLabel('@dee.d'));
    expect(screen.queryByText('Resend')).toBeNull();
    expect(screen.queryByText(/@example\.com/)).toBeNull();
    expectNoPlaceholders();
  });

  it('without a username shows a neutral label', async () => {
    invitations = [userInv('u1', null, 'PENDING')];
    await openDetails();
    expect(await screen.findByText('TripSync user')).toBeTruthy();
    expect(await offersAction(revokeLabel('TripSync user'))).toBe(true);
    expect(await resendable()).toEqual([]);
    expectNoPlaceholders();
  });

  it('PENDING and ALL list both identities; only the email row can be resent', async () => {
    invitations = [
      inv('i1', 'cy@example.com', 'PENDING'),
      userInv('u1', 'dee.d', 'PENDING'),
      userInv('u2', 'eli', 'DECLINED'),
    ];
    await openDetails();
    expect(await screen.findByText('@dee.d')).toBeTruthy();
    expect(screen.getByText('cy@example.com')).toBeTruthy();
    expect(screen.queryByText('@eli')).toBeNull();

    await fireEvent.press(screen.getByRole('radio', { name: 'All' }));
    expect(await screen.findByText('@eli')).toBeTruthy();
    expect(screen.getByText('@dee.d')).toBeTruthy();
    expect(screen.getByText('cy@example.com')).toBeTruthy();
    expect(rowMenus()).toHaveLength(2);
    expect(await resendable()).toEqual(['cy@example.com']);
    expect(await offersAction(revokeLabel('@dee.d'))).toBe(true);
    expectNoPlaceholders();
  });

  it('only reads what the list says: no request is made to look a user up', async () => {
    // With a usable session, any API call made here would get as far as fetch.
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({
      data: { session: { access_token: 'tok', user: { id: 'user-1' } } },
      error: null,
    });
    const fetchSpy = jest.fn();
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      invitations = [userInv('u1', 'dee.d', 'PENDING')];
      await openDetails();
      await screen.findByText('@dee.d');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('can be revoked, and the confirmation names the @username', async () => {
    invitations = [userInv('u1', 'dee.d', 'PENDING')];
    revokeMock.mockImplementation(async () => {
      invitations = [];
    });
    await openDetails();
    await screen.findByText('@dee.d');
    await chooseAction(revokeLabel('@dee.d'));
    await screen.findByTestId('alert-dialog');
    expect(
      dialog().getByText('@dee.d will no longer be able to join with this invitation.'),
    ).toBeTruthy();
    await fireEvent.press(dialog().getByRole('button', { name: 'Revoke invitation' }));
    expect(await screen.findByText('Invitation revoked')).toBeTruthy();
    expect(revokeMock).toHaveBeenCalledWith('t1', 'u1', undefined, 'user-1');
  });

  it('a stale 409 invitation_not_resendable says so and refreshes the row', async () => {
    resendMock.mockImplementation(async () => {
      invitations = [userInv('i1', 'dee.d', 'PENDING')];
      throw http(409, 'invitation_not_resendable');
    });
    await openDetails();
    await screen.findByText('cy@example.com');
    await chooseAction(resendLabel('cy@example.com'));
    expect(await screen.findByText("Resend isn't available for this invitation.")).toBeTruthy();
    expect(await screen.findByText('@dee.d')).toBeTruthy();
    expect(await offersAction(revokeLabel('@dee.d'))).toBe(true);
    expect(await resendable()).toEqual([]);
    expect(resendMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
  });
});

describe('losing access while the page is open', () => {
  it('a 403 on a resend hides the owner controls at once and reads the trip again', async () => {
    resendMock.mockRejectedValue(http(403));
    await openDetails();
    await screen.findByText('cy@example.com');
    const tripReads = getTripMock.mock.calls.length;
    getTripMock.mockImplementation(async () => ({ ...trip, role: 'MEMBER' }));
    await chooseAction(resendLabel('cy@example.com'));
    expect(await screen.findByText('Permissions changed')).toBeTruthy();
    expect(screen.getAllByText(/Your role on this trip has changed/).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull());
    expect(rowMenus()).toHaveLength(0);
    await waitFor(() => expect(getTripMock.mock.calls.length).toBeGreaterThan(tripReads));
    // The members stay visible, read-only.
    expect(screen.getByText('Ana')).toBeTruthy();
  });

  it('a 403 on the invitation list hides the controls even if the trip still says owner', async () => {
    invitationsMock.mockRejectedValue(http(403));
    await openDetails();
    expect(await screen.findByText('Permissions changed')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull());
    expect(screen.queryByRole('radio', { name: 'All' })).toBeNull();
    expect(screen.getByText('Ana')).toBeTruthy();
  });

  it('a 403 on the list is asked once: no new request or toast when the page is focused again', async () => {
    invitationsMock.mockRejectedValue(http(403));
    await openDetails();
    expect(await screen.findByText('Permissions changed')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull());
    const reads = invitationsMock.mock.calls.length;
    expect(reads).toBeGreaterThan(0);

    // Away to the Invite dialog (the details lose focus) and back.
    await act(async () => router.push('/trips/t1/invite'));
    await screen.findByTestId('modal-dialog');
    await act(async () => router.back());
    await screen.findByRole('header', { name: 'Spring in Lisbon' });
    for (let i = 0; i < 10; i++) await act(async () => {});
    expect(invitationsMock.mock.calls.length).toBe(reads);
    expect(screen.getAllByText('Permissions changed')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
  });

  describe('Check again after a refused invitation list', () => {
    const checkAgain = () => btn(CHECK_AGAIN_ACCESSIBILITY_LABEL);
    async function openDenied() {
      invitationsMock.mockRejectedValueOnce(http(403));
      await openDetails();
      expect(await screen.findByText('Permissions changed')).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull());
      expect(screen.queryByRole('radio', { name: 'All' })).toBeNull();
      expect(screen.getByText(CHECK_AGAIN_LABEL)).toBeTruthy();
      // Let the trip read triggered by the refusal settle.
      for (let i = 0; i < 5; i++) await act(async () => {});
      return invitationsMock.mock.calls.length;
    }

    it('one more request; a success shows the owner controls and the list again', async () => {
      const reads = await openDenied();
      await fireEvent.press(checkAgain());
      expect(await screen.findByText('cy@example.com')).toBeTruthy();
      expect(invitationsMock.mock.calls.length).toBe(reads + 1);
      expect(btn('Invite')).toBeTruthy();
      expect(screen.queryByText(CHECK_AGAIN_LABEL)).toBeNull();
      // Only the toast (not the banner) still carries the sentence.
      expect(screen.getAllByText(PERMISSION_CHANGED_MESSAGE)).toHaveLength(1);
      for (let i = 0; i < 5; i++) await act(async () => {});
      expect(invitationsMock.mock.calls.length).toBe(reads + 1);
    });

    it('refused again: still hidden, one request, inline note, no second toast, no loop', async () => {
      invitationsMock.mockRejectedValue(http(403));
      await openDetails();
      expect(await screen.findByText('Permissions changed')).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull());
      for (let i = 0; i < 5; i++) await act(async () => {});
      const reads = invitationsMock.mock.calls.length;

      await fireEvent.press(checkAgain());
      expect(await screen.findByText(STILL_NO_ACCESS_MESSAGE)).toBeTruthy();
      await waitFor(() => expect(checkAgain().props.accessibilityState.disabled).toBe(false));
      expect(checkAgain().props.accessibilityState.busy).toBe(false);
      expect(invitationsMock.mock.calls.length).toBe(reads + 1);
      expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
      expect(screen.queryByRole('radio', { name: 'All' })).toBeNull();
      expect(screen.getAllByText('Permissions changed')).toHaveLength(1);

      // Waiting and focusing the page again ask nothing more.
      await act(async () => router.push('/trips/t1/invite'));
      await screen.findByTestId('modal-dialog');
      await act(async () => router.back());
      await screen.findByRole('header', { name: 'Spring in Lisbon' });
      for (let i = 0; i < 10; i++) await act(async () => {});
      expect(invitationsMock.mock.calls.length).toBe(reads + 1);
      expect(screen.getAllByText('Permissions changed')).toHaveLength(1);
      expect(screen.getByText(STILL_NO_ACCESS_MESSAGE)).toBeTruthy();
    });

    it('a second press while the check is in flight sends nothing more', async () => {
      const reads = await openDenied();
      let finish!: (items: InvitationDto[]) => void;
      invitationsMock.mockImplementation(
        () => new Promise<InvitationDto[]>((resolve) => (finish = resolve)),
      );
      await fireEvent.press(checkAgain());
      await waitFor(() => expect(checkAgain().props.accessibilityState.busy).toBe(true));
      expect(checkAgain().props.accessibilityState.disabled).toBe(true);
      await fireEvent.press(checkAgain());
      for (let i = 0; i < 3; i++) await act(async () => {});
      expect(invitationsMock.mock.calls.length).toBe(reads + 1);

      await act(async () => finish(invitations));
      expect(await screen.findByText('cy@example.com')).toBeTruthy();
      expect(invitationsMock.mock.calls.length).toBe(reads + 1);
    });

    it('a network error during the check is not a denial: load error with Retry', async () => {
      await openDenied();
      invitationsMock.mockRejectedValue(net());
      await fireEvent.press(checkAgain());
      expect(await screen.findByText('Could not load invitations')).toBeTruthy();
      expect(screen.queryByText(CHECK_AGAIN_LABEL)).toBeNull();
      expect(screen.queryByText(STILL_NO_ACCESS_MESSAGE)).toBeNull();
      expect(screen.getAllByText('Permissions changed')).toHaveLength(1);
      expect(btn('Invite')).toBeTruthy();

      invitationsMock.mockImplementation(async () => invitations);
      await fireEvent.press(
        within(screen.getByLabelText('Members and invitations')).getAllByRole('button', {
          name: 'Try again',
        })[0],
      );
      expect(await screen.findByText('cy@example.com')).toBeTruthy();
    });

    it('a member never sees Check again and never asks for the list', async () => {
      getTripMock.mockImplementation(async () => ({ ...trip, role: 'MEMBER', ownerId: 'user-2' }));
      await openDetails();
      expect(await screen.findByText('Ana')).toBeTruthy();
      expect(screen.queryByText(CHECK_AGAIN_LABEL)).toBeNull();
      expect(invitationsMock).not.toHaveBeenCalled();
    });
  });

  it('a network error on the list is not a denial: controls stay and Retry loads it', async () => {
    invitationsMock.mockRejectedValue(net());
    await openDetails();
    expect(await screen.findByText('Could not load invitations')).toBeTruthy();
    expect(screen.queryByText('Permissions changed')).toBeNull();
    expect(btn('Invite')).toBeTruthy();
    invitationsMock.mockImplementation(async () => invitations);
    await fireEvent.press(
      within(screen.getByLabelText('Members and invitations')).getAllByRole('button', {
        name: 'Try again',
      })[0],
    );
    expect(await screen.findByText('cy@example.com')).toBeTruthy();
    expect(screen.queryByText('Permissions changed')).toBeNull();
  });

  it('a role that leaves OWNER and comes back after a denial asks for the list again', async () => {
    invitationsMock.mockRejectedValueOnce(http(403));
    getTripMock.mockReset();
    getTripMock.mockImplementationOnce(async () => trip);
    getTripMock.mockImplementation(async () => ({ ...trip, role: 'MEMBER' }));
    await openDetails();
    expect(await screen.findByText('Permissions changed')).toBeTruthy();
    // The refusal made the trip be read again: it now says MEMBER.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull());
    await waitFor(() => expect(screen.queryByText('Invitations')).toBeNull());
    const reads = invitationsMock.mock.calls.length;

    getTripMock.mockImplementation(async () => trip);
    await act(async () => {
      await client.invalidateQueries({ queryKey: tripKeys.detail('user-1', 't1') });
    });
    expect(await screen.findByText('cy@example.com')).toBeTruthy();
    expect(invitationsMock.mock.calls.length).toBeGreaterThan(reads);
    expect(btn('Invite')).toBeTruthy();
  });

  it('a 404 on the members takes the trip out of reach through the existing path', async () => {
    membersMock.mockRejectedValue(http(404));
    // The trip loads once; it is then read again (dropUnavailableTrip) and its own 404 decides.
    let rejectTrip!: (e: unknown) => void;
    getTripMock
      .mockResolvedValueOnce(trip)
      .mockImplementation(() => new Promise((_, reject) => (rejectTrip = reject)));
    await openDetails();
    expect(await screen.findByText('Trip no longer accessible')).toBeTruthy();
    await waitFor(() => expect(getTripMock).toHaveBeenCalledTimes(2));
    rejectTrip(http(404));
    expect(await screen.findByText('Trip not found')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
  });
});

describe('Invite dialog', () => {
  async function openInvite() {
    await openDetails();
    await screen.findByText('cy@example.com');
    await fireEvent.press(btn('Invite'));
    await screen.findByLabelText('Email or username');
    expect(screen).toHavePathname('/trips/t1/invite');
  }
  const field = () => screen.getByLabelText('Email or username');
  const submit = () => btn('Create invitation');
  async function type(text: string) {
    await fireEvent.changeText(field(), text);
  }
  async function openWith(text: string) {
    await openInvite();
    await type(text);
  }

  it('is a dialog over the details with one labelled field and truthful help', async () => {
    await openInvite();
    expect(screen.getByTestId('modal-dialog')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Invite' })).toBeTruthy();
    expect(screen.getByText(INVITEE_HINT)).toBeTruthy();
    expect(INVITEE_HINT).toContain(INVITE_HELP_TEXT);
    expect(field().props).toMatchObject({
      placeholder: 'name@example.com or @username',
      keyboardType: 'email-address',
      autoCapitalize: 'none',
      autoComplete: 'off',
      autoCorrect: false,
      spellCheck: false,
    });
    expect(screen.getAllByText('Spring in Lisbon', behind).length).toBeGreaterThan(0);
  });

  it('has no Email or Username selector and no second field', async () => {
    await openInvite();
    for (const name of ['Email', 'Username']) {
      expect(screen.queryByRole('tab', { name })).toBeNull();
    }
    expect(screen.queryByLabelText('Email address')).toBeNull();
    expect(screen.queryByLabelText('Username')).toBeNull();
    expect(screen.getAllByLabelText('Email or username')).toHaveLength(1);
  });

  it.each([
    '',
    '   ',
    '@',
    'person@',
    'a@b',
    'person@example',
    'person@@example.com',
    'a b',
    `${'a'.repeat(250)}@example.com`,
  ])('refuses %p without a request', async (text) => {
    await openWith(text);
    await fireEvent.press(submit());
    expect(await screen.findByText('Enter a valid email address or username.')).toBeTruthy();
    expect(createMock).not.toHaveBeenCalled();
  });

  it.each([
    ['guerra22', { username: 'guerra22' }],
    ['@guerra22', { username: '@guerra22' }],
    ['guerra.22', { username: 'guerra.22' }],
    ['  @Guerra22  ', { username: '@Guerra22' }],
    ['  person@example.com ', { email: 'person@example.com' }],
  ])('%p is submitted as %j and nothing else', async (text, body) => {
    createMock.mockRejectedValue(http(409, 'trip_full'));
    await openWith(text);
    await fireEvent.press(submit());
    await screen.findByText('This trip has reached its member limit.');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][1]).toStrictEqual(body);
  });

  it('trims whitespace, sends one request, then closes with an honest toast', async () => {
    let finish!: (i: InvitationDto) => void;
    createMock.mockImplementation(
      () => new Promise<InvitationDto>((resolve) => (finish = resolve)),
    );
    await openInvite();
    await type('  New.Person@Example.com  ');
    await fireEvent.press(submit());
    // Busy: a second press and a second Enter send nothing more.
    await fireEvent.press(submit());
    await fireEvent(field(), 'submitEditing');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock).toHaveBeenCalledWith(
      't1',
      { email: 'New.Person@Example.com' },
      undefined,
      'user-1',
    );
    expect(submit().props.accessibilityState.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Close' }).props.accessibilityState.disabled).toBe(
      true,
    );

    invitations = [inv('i9', 'new.person@example.com', 'PENDING'), ...invitations];
    await finish(invitations[0]);
    expect(await screen.findByText(inviteCreatedMessage('email'))).toBeTruthy();
    expect(screen).toHavePathname('/trips/t1');
    expect(await screen.findByText('new.person@example.com')).toBeTruthy();
  });

  it.each([
    [409, 'already_member', 'That person is already a member of this trip.'],
    [
      409,
      'already_pending',
      'An invitation to that email is already pending. You can resend it from the list.',
    ],
    [400, undefined, 'Enter a valid email address.'],
    [409, 'trip_full', 'This trip has reached its member limit.'],
    [
      429,
      'pending_limit_reached',
      'Too many pending invitations. Revoke one or wait for some to expire.',
    ],
    [
      429,
      'hourly_limit_reached',
      "You've reached the hourly invitation limit for this trip. Try again in 3 minutes.",
    ],
  ] as const)(
    '%i %s is explained in words, never with the server text',
    async (status, code, text) => {
      createMock.mockRejectedValue(http(status, code, status === 429 ? 170 : undefined));
      await openInvite();
      await type('bo@example.com');
      await fireEvent.press(submit());
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
      expect(screen).toHavePathname('/trips/t1/invite');
      // After a definite refusal the form can be submitted again.
      expect(submit().props.accessibilityState.disabled).toBe(false);
    },
  );

  it('editing the field clears its error', async () => {
    createMock.mockRejectedValue(http(409, 'already_member'));
    await openInvite();
    await type('bo@example.com');
    await fireEvent.press(submit());
    await screen.findByText('That person is already a member of this trip.');
    await type('other@example.com');
    expect(screen.queryByText('That person is already a member of this trip.')).toBeNull();
  });

  it('a 403 replaces the form with a neutral explanation', async () => {
    createMock.mockRejectedValue(http(403));
    await openInvite();
    await type('bo@example.com');
    await fireEvent.press(submit());
    expect(await screen.findByText('Only the owner can invite people')).toBeTruthy();
    expect(screen.queryByLabelText('Email or username')).toBeNull();
  });

  describe('by username', () => {
    const created = () => userInv('u9', 'dee.d', 'PENDING');

    it('sends only the username, once, and shows the answer as @username', async () => {
      let finish!: (i: InvitationDto) => void;
      createMock.mockImplementation(
        () => new Promise<InvitationDto>((resolve) => (finish = resolve)),
      );
      await openWith('  @Dee.D  ');
      await fireEvent.press(submit());
      await fireEvent.press(submit());
      await fireEvent(field(), 'submitEditing');
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(createMock.mock.calls[0][1]).toStrictEqual({ username: '@Dee.D' });
      expect(field().props.editable).toBe(false);

      invitations = [created(), ...invitations];
      await act(async () => finish(created()));
      expect(await screen.findByText(inviteCreatedMessage('username'))).toBeTruthy();
      expect(screen).toHavePathname('/trips/t1');
      expect(await screen.findByText('@dee.d')).toBeTruthy();
      expect(await offersAction(revokeLabel('@dee.d'))).toBe(true);
      expect(await offersAction(resendLabel('@dee.d'))).toBe(false);
    });

    it('typing looks nothing up and the username is never logged', async () => {
      const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
        jest.spyOn(console, level),
      );
      (supabase.auth.getSession as jest.Mock).mockResolvedValue({
        data: { session: { access_token: 'tok', user: { id: 'user-1' } } },
        error: null,
      });
      const realFetch = globalThis.fetch;
      const fetchSpy = jest.fn();
      globalThis.fetch = fetchSpy;
      try {
        createMock.mockRejectedValue(http(404, 'user_not_found'));
        await openInvite();
        const reads = [membersMock, invitationsMock, getTripMock].map((m) => m.mock.calls.length);
        for (const text of ['s', 'se', 'secretname@', 'secretname']) {
          await type(text);
        }
        expect(createMock).not.toHaveBeenCalled();
        await fireEvent.press(submit());
        await screen.findByText(INVITE_USERNAME_NOT_FOUND_MESSAGE);
        expect(fetchSpy).not.toHaveBeenCalled();
        expect([membersMock, invitationsMock, getTripMock].map((m) => m.mock.calls.length)).toEqual(
          reads,
        );
        // Serialised, so that an object holding the username would be caught too.
        const logged = logs
          .flatMap((spy) => spy.mock.calls.flat())
          .map((a) => (a instanceof Error ? a.message : JSON.stringify(a)));
        expect(logged.join('\n')).not.toContain('secretname');
      } finally {
        globalThis.fetch = realFetch;
        logs.forEach((spy) => spy.mockRestore());
      }
    });

    it('an unknown username stays on the form: the trip is not treated as lost', async () => {
      createMock.mockRejectedValue(http(404, 'user_not_found'));
      await openWith('nobody');
      const tripReads = getTripMock.mock.calls.length;
      await fireEvent.press(submit());
      expect(await screen.findByText(INVITE_USERNAME_NOT_FOUND_MESSAGE)).toBeTruthy();
      expect(screen).toHavePathname('/trips/t1/invite');
      expect(screen.queryByText('Trip not found')).toBeNull();
      expect(field().props.value).toBe('nobody');
      expect(client.getQueryData(tripKeys.detail('user-1', 't1'))).toBeTruthy();
      expect(getTripMock.mock.calls.length).toBe(tripReads);
      expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
    });

    it('a 404 about the trip is still a lost trip', async () => {
      createMock.mockRejectedValue(http(404));
      await openWith('dee.d');
      await fireEvent.press(submit());
      expect(await screen.findByText('Trip not found')).toBeTruthy();
    });

    it.each([
      [400, undefined, 'Enter a valid username.'],
      [409, 'already_pending', 'An invitation to that user is already pending.'],
      [409, 'already_member', 'That person is already a member of this trip.'],
      [429, 'username_throttled', 'Too many username attempts. Try again in 3 minutes.'],
      [
        429,
        'hourly_limit_reached',
        "You've reached the hourly invitation limit for this trip. Try again in 3 minutes.",
      ],
      [500, undefined, 'The invitation was not created. You can try again.'],
    ] as const)('%i %s is explained and can be retried', async (status, code, message) => {
      createMock.mockRejectedValue(http(status, code, status === 429 ? 170 : undefined));
      await openWith('dee.d');
      await fireEvent.press(submit());
      expect(await screen.findByText(message)).toBeTruthy();
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(screen).toHavePathname('/trips/t1/invite');
      await waitFor(() => expect(submit().props.accessibilityState.disabled).toBe(false));
    });

    it('a lost answer is settled by finding the @username in the list (one POST)', async () => {
      createMock.mockImplementation(async () => {
        invitations = [created(), ...invitations];
        throw net();
      });
      await openWith(' @Dee.D');
      await fireEvent.press(submit());
      expect(await screen.findByText(inviteCreatedMessage('username'))).toBeTruthy();
      expect(createMock).toHaveBeenCalledTimes(1);
    });

    it('a lost answer with only other people in the list was not created', async () => {
      createMock.mockImplementation(async () => {
        invitations = [userInv('u1', 'dee', 'PENDING'), userInv('u2', null, 'PENDING')];
        throw net();
      });
      await openWith('dee.d');
      await fireEvent.press(submit());
      expect(
        await screen.findByText('The invitation was not created. You can try again.'),
      ).toBeTruthy();
    });

    it('when the list cannot be read either, Check again settles it without a second POST', async () => {
      createMock.mockRejectedValue(net());
      await openWith('@Dee.D');
      invitationsMock.mockRejectedValue(net());
      await fireEvent.press(submit());
      expect(
        await screen.findByText(/couldn't confirm whether the invitation was created/),
      ).toBeTruthy();
      expect(submit().props.accessibilityState.disabled).toBe(true);
      expect(field().props.editable).toBe(false);

      invitationsMock.mockImplementation(async () => [created()]);
      await fireEvent.press(btn('Check again'));
      expect(await screen.findByText(inviteCreatedMessage('username'))).toBeTruthy();
      expect(createMock).toHaveBeenCalledTimes(1);
    });

    it('a later submit of the other kind replaces what is checked and clears old errors', async () => {
      createMock.mockRejectedValueOnce(http(429, 'username_throttled'));
      await openWith('dee.d');
      await fireEvent.press(submit());
      const banner = 'Too many username attempts. Try again later.';
      await screen.findByText(banner);
      await type('a b');
      await fireEvent.press(submit());
      expect(screen.getByText('Enter a valid email address or username.')).toBeTruthy();
      expect(screen.queryByText(banner)).toBeNull();

      createMock.mockRejectedValue(net());
      await type('bo@example.com');
      invitationsMock.mockRejectedValue(net());
      await fireEvent.press(submit());
      await screen.findByText(/couldn't confirm whether the invitation was created/);
      // Only the email counts now: the username of the first submit must not.
      invitationsMock.mockImplementation(async () => [
        created(),
        inv('i9', 'bo@example.com', 'PENDING'),
      ]);
      await fireEvent.press(btn('Check again'));
      expect(await screen.findByText(inviteCreatedMessage('email'))).toBeTruthy();
      expect(createMock).toHaveBeenCalledTimes(2);
    });

    it('a half-typed username is guarded like a half-typed email', async () => {
      await openWith('dee');
      await fireEvent.press(btn('Close'));
      expect(await screen.findByText('What you typed will be lost.')).toBeTruthy();
    });

    it('another account starts with an empty form, and a late answer changes nothing for it', async () => {
      let finish!: (i: InvitationDto) => void;
      createMock.mockImplementation(
        () => new Promise<InvitationDto>((resolve) => (finish = resolve)),
      );
      await openWith('dee.d');
      await fireEvent.press(submit());
      client.setQueryData(tripKeys.detail('user-2', 't1'), trip);
      client.setQueryData(memberKeys.invitations('user-2', 't1', 'PENDING'), []);
      await switchUser('user-2');

      expect(field().props.value).toBe('');
      await act(async () => finish(created()));
      expect(screen.queryByText(inviteCreatedMessage('username'))).toBeNull();
      expect(screen).toHavePathname('/trips/t1/invite');
      expect(client.getQueryData(memberKeys.invitations('user-2', 't1', 'PENDING'))).toEqual([]);
    });
  });

  describe('a create whose outcome is unknown', () => {
    it('is never retried; the list is read once and a found email counts as created', async () => {
      createMock.mockImplementation(async () => {
        invitations = [inv('i9', 'bo@example.com', 'PENDING'), ...invitations];
        throw net();
      });
      await openInvite();
      await type('Bo@example.com');
      await fireEvent.press(submit());
      expect(await screen.findByText(inviteCreatedMessage('email'))).toBeTruthy();
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(screen).toHavePathname('/trips/t1');
    });

    it('user-bound rows in the list are skipped when looking for the email', async () => {
      createMock.mockImplementation(async () => {
        invitations = [
          userInv('u1', 'dee.d', 'PENDING'),
          userInv('u2', null, 'PENDING'),
          inv('i9', 'bo@example.com', 'PENDING'),
        ];
        throw net();
      });
      await openInvite();
      await type('bo@example.com');
      await fireEvent.press(submit());
      expect(await screen.findByText(inviteCreatedMessage('email'))).toBeTruthy();
      expect(createMock).toHaveBeenCalledTimes(1);
    });

    it('a list with only user-bound rows means the email was not created', async () => {
      createMock.mockImplementation(async () => {
        invitations = [userInv('u1', 'bo', 'PENDING')];
        throw net();
      });
      await openInvite();
      await type('bo@example.com');
      await fireEvent.press(submit());
      expect(
        await screen.findByText('The invitation was not created. You can try again.'),
      ).toBeTruthy();
    });

    it('an email that is not in the list was not created: try again is possible', async () => {
      createMock.mockRejectedValue(new ApiError('timeout', 0, 'x'));
      await openInvite();
      await type('bo@example.com');
      await fireEvent.press(submit());
      expect(
        await screen.findByText('The invitation was not created. You can try again.'),
      ).toBeTruthy();
      expect(createMock).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(submit().props.accessibilityState.disabled).toBe(false));
    });

    it('when the list cannot be read either, submit stays off until Check again settles it', async () => {
      createMock.mockRejectedValue(net());
      await openInvite();
      await type('bo@example.com');
      const reads = invitationsMock.mock.calls.length;
      invitationsMock.mockRejectedValue(net());
      await fireEvent.press(submit());
      expect(
        await screen.findByText(/couldn't confirm whether the invitation was created/),
      ).toBeTruthy();
      expect(submit().props.accessibilityState.disabled).toBe(true);
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(invitationsMock.mock.calls.length).toBeGreaterThan(reads);

      invitationsMock.mockImplementation(async () => [inv('i9', 'bo@example.com', 'PENDING')]);
      await fireEvent.press(btn('Check again'));
      expect(await screen.findByText(inviteCreatedMessage('email'))).toBeTruthy();
      expect(createMock).toHaveBeenCalledTimes(1);
    });

    it('when the list cannot be read either, the invitation lists are marked stale (one POST only)', async () => {
      createMock.mockRejectedValue(net());
      await openInvite();
      const key = memberKeys.invitations('user-1', 't1', 'PENDING');
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
      await type('bo@example.com');
      invitationsMock.mockRejectedValue(net());
      await fireEvent.press(submit());
      await screen.findByText(/couldn't confirm whether the invitation was created/);
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(createMock).toHaveBeenCalledTimes(1);
    });

    it('closing the dialog while unconfirmed marks the lists stale again', async () => {
      createMock.mockRejectedValue(net());
      await openInvite();
      await type('bo@example.com');
      invitationsMock.mockRejectedValue(net());
      await fireEvent.press(submit());
      await screen.findByText(/couldn't confirm whether the invitation was created/);
      const key = memberKeys.invitations('user-1', 't1', 'PENDING');
      client.setQueryData(key, client.getQueryData(key));
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);

      await fireEvent.press(btn('Close'));
      await fireEvent.press(
        await within(await screen.findByTestId('alert-dialog')).findByRole('button', {
          name: 'Discard changes',
        }),
      );
      await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(createMock).toHaveBeenCalledTimes(1);
    });

    it('a user change while the create runs gives a usable new form and writes nothing for the new user', async () => {
      let finish!: (i: InvitationDto) => void;
      createMock.mockImplementation(
        () => new Promise<InvitationDto>((resolve) => (finish = resolve)),
      );
      await openInvite();
      await type('bo@example.com');
      await fireEvent.press(submit());
      expect(submit().props.accessibilityState.disabled).toBe(true);

      // The other account already has this trip cached, so the dialog stays up after the switch.
      client.setQueryData(tripKeys.detail('user-2', 't1'), trip);
      await switchUser('user-2');
      await act(async () => finish(inv('i9', 'bo@example.com', 'PENDING')));

      await waitFor(() => expect(submit().props.accessibilityState.disabled).toBe(false));
      expect(screen).toHavePathname('/trips/t1/invite');
      expect(screen.queryByText(inviteCreatedMessage('email'))).toBeNull();
      expect(
        client.getQueryData(memberKeys.invitations('user-2', 't1', 'PENDING')),
      ).toBeUndefined();
      expect(client.getQueryData(memberKeys.invitations('user-2', 't1', 'ALL'))).toBeUndefined();
    });
  });

  it('closing returns to the details', async () => {
    await openInvite();
    await fireEvent.press(btn('Close'));
    expect(screen).toHavePathname('/trips/t1');
    expect(screen.queryByLabelText('Email or username')).toBeNull();
  });

  it('a member who opens the dialog directly gets no form and no request', async () => {
    getTripMock.mockImplementation(async () => ({ ...trip, role: 'MEMBER' }));
    await renderRouter(routes, { initialUrl: '/trips/t1/invite' });
    expect(await screen.findByText('Only the owner can invite people')).toBeTruthy();
    expect(screen.queryByLabelText('Email or username')).toBeNull();
    expect(createMock).not.toHaveBeenCalled();
    expect(invitationsMock).not.toHaveBeenCalled();
  });
});
