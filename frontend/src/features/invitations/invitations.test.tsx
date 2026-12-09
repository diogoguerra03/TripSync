import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
  within,
} from 'expo-router/testing-library';
import { router, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';

import { ApiError } from '@/api/client';
import {
  acceptInvitation,
  declineInvitation,
  getInvitation,
  listMyInvitations,
  type InviteeInvitationDto,
} from '@/api/invitations';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { listTrips, type TripDto } from '@/api/trips';
import NotFound from '@/app/+not-found';
import AuthGroupLayout from '@/app/(auth)/_layout';
import { unstable_settings } from '@/app/_layout';
import InvitationRoute from '@/app/invitations/[id]';
import MyTrips from '@/app/(tabs)/index';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { memberKeys } from '@/features/members/memberKeys';
import { tripKeys } from '@/features/trips/useTrips';
import { EMPTY_WAITS_FOR_INBOX_MS } from '@/features/trips/MyTripsScreen';

import { tripHref } from './hrefs';
import { invitationKeys } from './invitationKeys';
import * as msg from './messages';

/**
 * Real expo-router, root navigator, My Trips, the preview dialog and the alert/toast providers.
 * Only the network (api/trips, api/invitations), the session and the tab navigator (a plain Slot)
 * are stand-ins.
 */

type Session = { status: 'signedIn' | 'signedOut'; id: string | null };
let mockSession: Session = { status: 'signedIn', id: 'user-1' };
const mockListeners = new Set<() => void>();
jest.mock('@/features/auth/AuthProvider', () => ({
  // Reactive like the real provider: a change re-renders every consumer.
  useAuth: () => {
    const session = jest.requireActual('react').useSyncExternalStore(
      (listener: () => void) => {
        mockListeners.add(listener);
        return () => mockListeners.delete(listener);
      },
      () => mockSession,
    );
    return {
      status: session.status,
      user: session.id ? { id: session.id } : null,
      retrySession: jest.fn(),
    };
  },
}));
const setSession = (next: Session) =>
  act(async () => {
    mockSession = next;
    mockListeners.forEach((l) => l());
  });
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/trips', () => ({ listTrips: jest.fn(), getTrip: jest.fn() }));
jest.mock('@/api/invitations', () => ({
  ...jest.requireActual('@/api/invitations'),
  listMyInvitations: jest.fn(),
  getInvitation: jest.fn(),
  acceptInvitation: jest.fn(),
  declineInvitation: jest.fn(),
}));

const listTripsMock = listTrips as jest.Mock;
const listMock = listMyInvitations as jest.Mock;
const getMock = getInvitation as jest.Mock;
const acceptMock = acceptInvitation as jest.Mock;
const declineMock = declineInvitation as jest.Mock;

const ID = '3f2c1b4a-8d7e-4f6a-9b1c-2d3e4f5a6b7c';
const ID2 = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const TRIP = '11111111-2222-4333-8444-555555555555';

const invite = (over: Partial<InviteeInvitationDto> = {}): InviteeInvitationDto => ({
  id: ID,
  status: 'PENDING',
  createdAt: '2026-11-20T10:00:00Z',
  expiresAt: '2099-01-01T12:00:00Z',
  trip: {
    name: 'Spring in Lisbon',
    destinationCity: 'Lisbon',
    destinationCountry: 'PT',
    startDate: '2099-03-12',
    endDate: '2099-03-18',
  },
  invitedBy: { displayName: 'Ana' },
  ...over,
});
const revokedInvite = (): InviteeInvitationDto => ({
  id: ID,
  status: 'REVOKED',
  createdAt: '2026-11-20T10:00:00Z',
  expiresAt: '2099-01-01T12:00:00Z',
});

const trip: TripDto = {
  id: 'trip-1',
  name: 'Old souks',
  destinationCity: 'Marrakech',
  destinationCountry: 'MA',
  startDate: '2099-05-20',
  endDate: '2099-05-27',
  description: null,
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const http = (status: number, code?: string, retryAfterSeconds?: number, detail?: string) =>
  new ApiError('http', status, 'RAW SERVER TEXT', { code, retryAfterSeconds, detail });
const net = () => new ApiError('network', 0, 'x');
/** The backend's own verification-failure problem bodies (EmailVerificationException): definite. */
const verification = (status: 502 | 503) =>
  new ApiError('http', status, 'RAW SERVER TEXT', {
    title: status === 502 ? 'Bad Gateway' : 'Service Unavailable',
    detail:
      status === 502
        ? 'Email verification could not be completed.'
        : 'Email verification is temporarily unavailable.',
  });
/** What a proxy or gateway in front of the backend sends: not the backend's bodies, so uncertain. */
const GATEWAYS: [string, ApiError][] = [
  ['502 empty body', new ApiError('http', 502, 'x')],
  ['503 html or plain text', new ApiError('http', 503, 'x')],
  ['504', new ApiError('http', 504, 'x')],
  ['503 json, other detail', new ApiError('http', 503, 'x', { detail: 'upstream timed out' })],
  [
    '502 problem+json, unknown detail',
    new ApiError('http', 502, 'x', { title: 'Bad Gateway', detail: 'Something else broke.' }),
  ],
];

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
function TripStub() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Text>{`trip page ${id}`}</Text>;
}
const routes = {
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': AuthGroupLayout,
  '+not-found': NotFound,
  '(auth)/login': () => <Text>login</Text>,
  '(tabs)/_layout': () => {
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(tabs)/index': MyTrips,
  '(tabs)/trips/[id]/index': TripStub,
  'invitations/[id]': InvitationRoute,
  'trips/new': () => <Text>new trip</Text>,
};

// What the server holds.
let inbox: InviteeInvitationDto[] = [];
let detail: InviteeInvitationDto = invite();
let trips: TripDto[] = [];

beforeEach(() => {
  [listTripsMock, listMock, getMock, acceptMock, declineMock].forEach((m) => m.mockReset());
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  mockSession = { status: 'signedIn', id: 'user-1' };
  inbox = [];
  detail = invite();
  trips = [];
  listTripsMock.mockImplementation(async () => trips);
  listMock.mockImplementation(async () => inbox);
  getMock.mockImplementation(async () => detail);
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

const btn = (name: string) => screen.getByRole('button', { name });
const maybeBtn = (name: string) => screen.queryByRole('button', { name });
const isDisabled = (name: string) => Boolean(btn(name).props.accessibilityState.disabled);
const dialog = () => within(screen.getByTestId('alert-dialog'));

async function openMyTrips() {
  await renderRouter(routes, { initialUrl: '/' });
}
async function openPreview(id = ID) {
  await renderRouter(routes, { initialUrl: `/invitations/${id}` });
}
async function openLoadedPreview() {
  await openPreview();
  await screen.findByText('Spring in Lisbon');
}
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('inbox on My Trips', () => {
  it('shows an inline, non-blocking loading line while the trips are listed', async () => {
    listMock.mockReturnValue(new Promise(() => {}));
    trips = [trip];
    await openMyTrips();
    expect(await screen.findByText(msg.INBOX_LOADING_MESSAGE)).toBeTruthy();
    expect(await screen.findByText('Old souks')).toBeTruthy();
  });

  it('renders nothing when there is nothing pending', async () => {
    trips = [trip];
    await openMyTrips();
    await screen.findByText('Old souks');
    await waitFor(() => expect(listMock).toHaveBeenCalled());
    expect(screen.queryByText(/Pending invitations/)).toBeNull();
    expect(screen.queryByText(msg.INBOX_LOADING_MESSAGE)).toBeNull();
    expect(screen.queryByText(/No pending invitations/)).toBeNull();
  });

  it('lists each invitation with trip, place, dates, inviter and expiry, as a labelled button', async () => {
    inbox = [invite()];
    trips = [trip];
    await openMyTrips();
    expect(await screen.findByText('Pending invitations (1)')).toBeTruthy();
    const row = btn('Open invitation to Spring in Lisbon');
    expect(row.props.accessibilityHint).toBe(msg.INBOX_ROW_HINT);
    expect(within(row).getByText('Lisbon, Portugal')).toBeTruthy();
    expect(within(row).getByText('12 Mar - 18 Mar 2099')).toBeTruthy();
    expect(within(row).getByText('Invited by Ana')).toBeTruthy();
    expect(within(row).getByText(/^Expires 1 Jan 2099/)).toBeTruthy();
    expect(listMock).toHaveBeenCalledWith(expect.anything(), 'user-1');
    // The trips are still there.
    expect(screen.getByText('Old souks')).toBeTruthy();
  });

  it('a user with no trips and one invitation sees the card and "No trips yet"', async () => {
    inbox = [invite()];
    await openMyTrips();
    expect(await screen.findByText('Pending invitations (1)')).toBeTruthy();
    expect(await screen.findByText('No trips yet')).toBeTruthy();
  });

  it('with no trips, "No trips yet" waits for the invitations, so the card never pushes it down', async () => {
    let answer!: (items: InviteeInvitationDto[]) => void;
    listMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await openMyTrips();
    await waitFor(() => expect(listTripsMock).toHaveBeenCalled());
    await waitFor(() => expect(listMock).toHaveBeenCalled());
    expect(screen.queryByText('No trips yet')).toBeNull();
    expect(screen.getByText('Loading your trips')).toBeTruthy();
    await act(async () => answer([invite()]));
    expect(await screen.findByText('Pending invitations (1)')).toBeTruthy();
    expect(screen.getByText('No trips yet')).toBeTruthy();
  });

  it('with no trips, "No trips yet" waits for slow invitations for a moment only', async () => {
    listMock.mockImplementation(() => new Promise(() => {}));
    jest.useFakeTimers();
    try {
      await openMyTrips();
      await waitFor(() => expect(listMock).toHaveBeenCalled());
      await act(async () => jest.advanceTimersByTime(EMPTY_WAITS_FOR_INBOX_MS - 1));
      expect(screen.queryByText('No trips yet')).toBeNull();
      await act(async () => jest.advanceTimersByTime(1));
      expect(screen.getByText('No trips yet')).toBeTruthy();
      expect(screen.getByText(msg.INBOX_LOADING_MESSAGE)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('never holds trips back for the invitations', async () => {
    trips = [trip];
    listMock.mockImplementation(() => new Promise(() => {}));
    await openMyTrips();
    expect(await screen.findByText('Old souks')).toBeTruthy();
  });

  it('omits fields the server did not send', async () => {
    inbox = [invite({ invitedBy: undefined })];
    await openMyTrips();
    await screen.findByText('Pending invitations (1)');
    expect(screen.queryByText(/Invited by/)).toBeNull();
  });

  it('keeps the card short and expands in place to every invitation', async () => {
    inbox = ['A', 'B', 'C', 'D', 'E'].map((n, i) =>
      invite({
        id: `00000000-0000-4000-8000-00000000000${i}`,
        trip: { ...invite().trip!, name: `Trip ${n}` },
      }),
    );
    await openMyTrips();
    expect(await screen.findByText('Pending invitations (5)')).toBeTruthy();
    expect(screen.getAllByText(/^Trip [A-E]$/)).toHaveLength(3);
    await fireEvent.press(btn('Show all (5)'));
    expect(screen.getAllByText(/^Trip [A-E]$/)).toHaveLength(5);
    await fireEvent.press(btn('Show fewer'));
    expect(screen.getAllByText(/^Trip [A-E]$/)).toHaveLength(3);
  });

  it('a failed inbox shows an inline error with Retry and never hides the trips', async () => {
    trips = [trip];
    listMock.mockRejectedValueOnce(http(500));
    await openMyTrips();
    expect(await screen.findByText(/We couldn't load your invitations\./)).toBeTruthy();
    expect(screen.getByText('Old souks')).toBeTruthy();
    expect(screen.queryByText(/Pending invitations \(/)).toBeNull();
    inbox = [invite()];
    await fireEvent.press(btn(msg.INBOX_RETRY_ACCESSIBILITY_LABEL));
    expect(await screen.findByText('Pending invitations (1)')).toBeTruthy();
    expect(screen.queryByText(/We couldn't load your invitations/)).toBeNull();
    expect(screen.getByText('Old souks')).toBeTruthy();
  });

  it('a failed trips list does not hide the invitations', async () => {
    inbox = [invite()];
    listTripsMock.mockRejectedValue(http(500));
    await openMyTrips();
    expect(await screen.findByText('Pending invitations (1)')).toBeTruthy();
    expect(await screen.findByText('Could not load your trips')).toBeTruthy();
  });

  it('opens the preview over My Trips when a row is pressed', async () => {
    inbox = [invite()];
    await openMyTrips();
    await fireEvent.press(await screen.findByRole('button', { name: /Open invitation to/ }));
    await waitFor(() => expect(screen).toHavePathname(`/invitations/${ID}`));
    expect(await screen.findByTestId('modal-dialog')).toBeTruthy();
  });
});

describe('inbox error treatment', () => {
  const NOT_VERIFIED = http(403, undefined, undefined, 'A verified email address is required.');
  const retryLabel = msg.INBOX_RETRY_ACCESSIBILITY_LABEL;
  const retryButton = () => screen.queryByRole('button', { name: retryLabel });

  it('403 for an unverified email: a calm note, no error banner, no Retry, the trips stay, one request', async () => {
    trips = [trip];
    listMock.mockRejectedValue(NOT_VERIFIED);
    await openMyTrips();
    expect(await screen.findByText(msg.INBOX_NOT_VERIFIED_MESSAGE)).toBeTruthy();
    expect(screen.getByText('Old souks')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(retryButton()).toBeNull();
    expect(screen.queryByText(/We couldn't load your invitations/)).toBeNull();
    expect(listMock).toHaveBeenCalledTimes(1); // a 403 is not retried
  });

  it('any other 403: the generic note, no Retry, no error banner', async () => {
    trips = [trip];
    listMock.mockRejectedValue(http(403));
    await openMyTrips();
    expect(await screen.findByText(msg.INBOX_UNAVAILABLE_MESSAGE)).toBeTruthy();
    expect(screen.getByText('Old souks')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(retryButton()).toBeNull();
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it('no trips and a 403: the note and "No trips yet" together', async () => {
    listMock.mockRejectedValue(NOT_VERIFIED);
    await openMyTrips();
    expect(await screen.findByText(msg.INBOX_NOT_VERIFIED_MESSAGE)).toBeTruthy();
    expect(await screen.findByText('No trips yet')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([502, 503] as const)(
    'the %i verification outage: an informational note and one request per Retry press',
    async (status) => {
      trips = [trip];
      listMock.mockRejectedValueOnce(verification(status));
      await openMyTrips();
      expect(await screen.findByText(msg.INBOX_CANT_CHECK_MESSAGE)).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('Old souks')).toBeTruthy();
      expect(listMock).toHaveBeenCalledTimes(1); // not retried by the query

      const again = deferred<InviteeInvitationDto[]>();
      listMock.mockReturnValue(again.promise);
      await fireEvent.press(btn(retryLabel));
      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
      // While the read runs the card shows its loading line instead: nothing to press twice.
      expect(await screen.findByText(msg.INBOX_LOADING_MESSAGE)).toBeTruthy();
      expect(retryButton()).toBeNull();
      expect(listMock).toHaveBeenCalledTimes(2);
      await act(async () => again.resolve([invite()]));
      expect(await screen.findByText('Pending invitations (1)')).toBeTruthy();
      expect(screen.queryByText(msg.INBOX_CANT_CHECK_MESSAGE)).toBeNull();
    },
  );

  it('a gateway 503 (not the backend body) keeps the ordinary error banner and Retry', async () => {
    listMock.mockRejectedValueOnce(new ApiError('http', 503, 'x'));
    await openMyTrips();
    expect(await screen.findByText(/We couldn't load your invitations\./)).toBeTruthy();
    expect(screen.queryByText(msg.INBOX_CANT_CHECK_MESSAGE)).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(btn(retryLabel)).toBeTruthy();
  });

  it('429: the note says how long to wait and Retry stays off for that long (a hint)', async () => {
    trips = [trip];
    listMock.mockRejectedValueOnce(http(429, 'verification_throttled', 1));
    await openMyTrips();
    expect(
      await screen.findByText("We can't check invitations right now. Try again in 1 second."),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(isDisabled(retryLabel)).toBe(true);
    await fireEvent.press(btn(retryLabel));
    expect(listMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(isDisabled(retryLabel)).toBe(false), { timeout: 3000 });
    expect(listMock).toHaveBeenCalledTimes(1); // no retry loop
    inbox = [invite()];
    listMock.mockImplementation(async () => inbox);
    await fireEvent.press(btn(retryLabel));
    expect(await screen.findByText('Pending invitations (1)')).toBeTruthy();
    expect(listMock).toHaveBeenCalledTimes(2);
  });

  it('a network failure keeps the error banner and Retry', async () => {
    trips = [trip];
    listMock.mockRejectedValue(net());
    await openMyTrips();
    expect(await screen.findByText(/We couldn't load your invitations\./)).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(btn(retryLabel)).toBeTruthy();
    expect(screen.getByText('Old souks')).toBeTruthy();
  });

  it("A's refusal is not shown to B", async () => {
    listMock.mockImplementation(async (_s: unknown, user: string) => {
      if (user === 'user-1') throw NOT_VERIFIED;
      return [invite({ id: ID2, trip: { ...invite().trip!, name: 'Trip of B' } })];
    });
    await openMyTrips();
    await screen.findByText(msg.INBOX_NOT_VERIFIED_MESSAGE);
    await setSession({ status: 'signedIn', id: 'user-2' });
    expect(await screen.findByText('Trip of B')).toBeTruthy();
    expect(screen.queryByText(msg.INBOX_NOT_VERIFIED_MESSAGE)).toBeNull();
  });
});

describe('an uncertain response after the screen was left', () => {
  const OTHER_USER_KEYS = [invitationKeys.mine('user-2'), tripKeys.list('user-2')];
  const state = (key: readonly unknown[]) => client.getQueryState(key);

  async function openFromInbox() {
    inbox = [invite()];
    trips = [trip];
    await openMyTrips();
    await fireEvent.press(await screen.findByRole('button', { name: /Open invitation to/ }));
    await screen.findByText(msg.PENDING_INTRO);
    OTHER_USER_KEYS.forEach((key) => client.setQueryData(key, []));
  }
  /** Android / browser back while the request is still running. */
  async function leaveByBack() {
    await act(async () => router.back());
    await waitFor(() => expect(screen.queryByTestId('modal-dialog')).toBeNull());
    await waitFor(() => expect(screen).toHavePathname('/'));
  }
  /**
   * The unmount safety net marks the lists when the screen is left, but My Trips can read them again
   * (focus) before the answer arrives, which clears that mark: the outcome itself must mark them.
   */
  async function readListsAgain() {
    await act(async () => {
      await client.refetchQueries({ queryKey: invitationKeys.all('user-1') });
      await client.refetchQueries({ queryKey: tripKeys.list('user-1') });
    });
    expect(state(invitationKeys.mine('user-1'))?.isInvalidated).toBe(false);
    expect(state(tripKeys.list('user-1'))?.isInvalidated).toBe(false);
    expect(state(invitationKeys.detail('user-1', ID))?.isInvalidated).toBe(false);
  }
  async function reopenAndClose() {
    await fireEvent.press(await screen.findByRole('button', { name: /Open invitation to/ }));
    await screen.findByTestId('modal-dialog');
    await fireEvent.press(btn('Close'));
    await waitFor(() => expect(screen).toHavePathname('/'));
  }

  it.each([
    ['network', net()],
    ['timeout', new ApiError('timeout', 0, 'x')],
    ['gateway 503', new ApiError('http', 503, 'x')],
    ['gateway 502', new ApiError('http', 502, 'x', { detail: 'other' })],
  ] as const)(
    'accept, %s after leaving: marked stale for this user, no second POST, no navigation; My Trips reads again',
    async (_, error) => {
      const pending = deferred<{ tripId: string; role: string }>();
      acceptMock.mockReturnValue(pending.promise);
      await openFromInbox();
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      await waitFor(() => expect(acceptMock).toHaveBeenCalledTimes(1));
      const dismiss = jest.spyOn(router, 'dismissTo');
      const replace = jest.spyOn(router, 'replace');
      try {
        await leaveByBack();
        await readListsAgain();
        const inboxReads = listMock.mock.calls.length;
        const tripReads = listTripsMock.mock.calls.length;

        await act(async () => pending.reject(error));
        await waitFor(() => expect(state(invitationKeys.mine('user-1'))?.isInvalidated).toBe(true));
        expect(state(tripKeys.list('user-1'))?.isInvalidated).toBe(true);
        expect(state(invitationKeys.detail('user-1', ID))?.isInvalidated).toBe(true);
        // Another account's entries are untouched.
        OTHER_USER_KEYS.forEach((key) => expect(state(key)?.isInvalidated).toBe(false));
        // Only marked: nothing is read now, nothing is posted again, nowhere is navigated to.
        expect(listMock.mock.calls.length).toBe(inboxReads);
        expect(listTripsMock.mock.calls.length).toBe(tripReads);
        expect(acceptMock).toHaveBeenCalledTimes(1);
        expect(dismiss).not.toHaveBeenCalled();
        expect(replace).not.toHaveBeenCalled();
        expect(screen).toHavePathname('/');

        // My Trips regains focus: both lists are read from the server.
        await reopenAndClose();
        await waitFor(() => expect(listMock.mock.calls.length).toBeGreaterThan(inboxReads));
        await waitFor(() => expect(listTripsMock.mock.calls.length).toBeGreaterThan(tripReads));
        expect(acceptMock).toHaveBeenCalledTimes(1);
      } finally {
        dismiss.mockRestore();
        replace.mockRestore();
      }
    },
  );

  it('decline, uncertain after leaving: the same', async () => {
    const pending = deferred<void>();
    declineMock.mockReturnValue(pending.promise);
    await openFromInbox();
    await fireEvent.press(btn(msg.DECLINE_ACCESSIBILITY_LABEL));
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: msg.DECLINE_CONFIRM_LABEL }));
    await waitFor(() => expect(declineMock).toHaveBeenCalledTimes(1));
    const replace = jest.spyOn(router, 'replace');
    try {
      await leaveByBack();
      await readListsAgain();
      const inboxReads = listMock.mock.calls.length;
      const tripReads = listTripsMock.mock.calls.length;
      await act(async () => pending.reject(new ApiError('http', 504, 'x')));
      await waitFor(() => expect(state(invitationKeys.mine('user-1'))?.isInvalidated).toBe(true));
      expect(state(tripKeys.list('user-1'))?.isInvalidated).toBe(true);
      expect(state(invitationKeys.detail('user-1', ID))?.isInvalidated).toBe(true);
      OTHER_USER_KEYS.forEach((key) => expect(state(key)?.isInvalidated).toBe(false));
      expect(listMock.mock.calls.length).toBe(inboxReads);
      expect(declineMock).toHaveBeenCalledTimes(1);
      expect(replace).not.toHaveBeenCalled();
      expect(screen).toHavePathname('/');

      await reopenAndClose();
      await waitFor(() => expect(listMock.mock.calls.length).toBeGreaterThan(inboxReads));
      await waitFor(() => expect(listTripsMock.mock.calls.length).toBeGreaterThan(tripReads));
      expect(declineMock).toHaveBeenCalledTimes(1);
    } finally {
      replace.mockRestore();
    }
  });
});

describe('a confirmed response then leaving', () => {
  const state = (key: readonly unknown[]) => client.getQueryState(key);

  async function openFromInbox() {
    inbox = [invite()];
    trips = [trip];
    await openMyTrips();
    await fireEvent.press(await screen.findByRole('button', { name: /Open invitation to/ }));
    await screen.findByText(msg.PENDING_INTRO);
  }
  async function pressDecline() {
    await fireEvent.press(btn(msg.DECLINE_ACCESSIBILITY_LABEL));
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: msg.DECLINE_CONFIRM_LABEL }));
  }
  async function settleOnMyTrips() {
    await waitFor(() => expect(screen).toHavePathname('/'));
    await waitFor(() => expect(screen.queryByTestId('modal-dialog')).toBeNull());
  }

  it('confirmed Decline (204): only invitation queries change; the trips list is left alone', async () => {
    declineMock.mockImplementation(async () => {
      inbox = [];
    });
    await openFromInbox();
    await waitFor(() => expect(state(tripKeys.list('user-1'))?.status).toBe('success'));
    const tripReads = listTripsMock.mock.calls.length;
    await pressDecline();
    await settleOnMyTrips();
    await waitFor(() => expect(client.getQueryData(invitationKeys.mine('user-1'))).toEqual([]));
    expect(state(invitationKeys.detail('user-1', ID))?.isInvalidated).toBe(true);
    // The unmount safety net did not mark the trips list, and nothing read it.
    expect(state(tripKeys.list('user-1'))?.isInvalidated).toBe(false);
    expect(listTripsMock.mock.calls.length).toBe(tripReads);
    expect(declineMock).toHaveBeenCalledTimes(1);
  });

  it('confirmed Accept (200): the trips list is read again, the inbox entry is gone, one POST, the trip opens', async () => {
    acceptMock.mockResolvedValue({ tripId: TRIP, role: 'MEMBER' });
    await openFromInbox();
    client.setQueryData(tripKeys.detail('user-1', TRIP), { id: TRIP });
    client.setQueryData(memberKeys.list('user-1', TRIP), []);
    await waitFor(() => expect(state(tripKeys.list('user-1'))?.status).toBe('success'));
    const tripReads = listTripsMock.mock.calls.length;
    const dismiss = jest.spyOn(router, 'dismissTo');
    try {
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      await waitFor(() => expect(screen).toHavePathname(`/trips/${TRIP}`));
      await waitFor(() => expect(screen.queryByTestId('modal-dialog')).toBeNull());
      await waitFor(() => expect(listTripsMock.mock.calls.length).toBe(tripReads + 1));
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(dismiss).toHaveBeenCalledWith(tripHref(TRIP));
    } finally {
      dismiss.mockRestore();
    }
    expect(acceptMock).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(invitationKeys.mine('user-1'))).toEqual([]);
    expect(state(invitationKeys.detail('user-1', ID))?.isInvalidated).toBe(true);
    expect(state(tripKeys.detail('user-1', TRIP))?.isInvalidated).toBe(true);
    expect(state(memberKeys.list('user-1', TRIP))?.isInvalidated).toBe(true);
    expect(listTripsMock.mock.calls.length).toBe(tripReads + 1);
  });

  it('reconcile finds DECLINED, then leaving: nothing is marked after the read-back', async () => {
    declineMock.mockImplementation(async () => {
      detail = invite({ status: 'DECLINED' });
      inbox = [];
      throw net();
    });
    await openFromInbox();
    await waitFor(() => expect(state(tripKeys.list('user-1'))?.status).toBe('success'));
    await pressDecline();
    await settleOnMyTrips();
    await waitFor(() => expect(client.getQueryData(invitationKeys.mine('user-1'))).toEqual([]));
    // The read-back refreshed the lists once; leaving did not mark them again.
    await waitFor(() => expect(state(tripKeys.list('user-1'))?.fetchStatus).toBe('idle'));
    expect(state(tripKeys.list('user-1'))?.isInvalidated).toBe(false);
    expect(declineMock).toHaveBeenCalledTimes(1);
  });

  it('reconcile finds ACCEPTED, then Go to My Trips: the trips list is read again, one POST', async () => {
    acceptMock.mockImplementation(async () => {
      detail = invite({ status: 'ACCEPTED' });
      throw net();
    });
    await openFromInbox();
    await waitFor(() => expect(state(tripKeys.list('user-1'))?.status).toBe('success'));
    const tripReads = listTripsMock.mock.calls.length;
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    expect(await screen.findByText(msg.JOINED_MESSAGE)).toBeTruthy();
    await waitFor(() => expect(listTripsMock.mock.calls.length).toBeGreaterThan(tripReads));
    const afterJoin = listTripsMock.mock.calls.length;
    await fireEvent.press(btn(msg.GO_TO_MY_TRIPS_LABEL));
    await settleOnMyTrips();
    await waitFor(() => expect(listTripsMock.mock.calls.length).toBeGreaterThan(afterJoin));
    await waitFor(() => expect(state(tripKeys.list('user-1'))?.fetchStatus).toBe('idle'));
    expect(state(tripKeys.list('user-1'))?.isInvalidated).toBe(false);
    expect(acceptMock).toHaveBeenCalledTimes(1);
  });

  it('a late 200 after leaving mid-flight still updates the caches for that user and navigates nowhere', async () => {
    const pending = deferred<{ tripId: string; role: string }>();
    acceptMock.mockReturnValue(pending.promise);
    await openFromInbox();
    client.setQueryData(tripKeys.detail('user-1', TRIP), { id: TRIP });
    client.setQueryData(memberKeys.list('user-1', TRIP), []);
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    await waitFor(() => expect(acceptMock).toHaveBeenCalledTimes(1));
    const dismiss = jest.spyOn(router, 'dismissTo');
    const replace = jest.spyOn(router, 'replace');
    try {
      await act(async () => router.back());
      await settleOnMyTrips();
      // (The safety net marked the lists on leaving; My Trips may have read them again since.)
      inbox = []; // what the server holds once the accept went through
      await act(async () => pending.resolve({ tripId: TRIP, role: 'MEMBER' }));
      await waitFor(() => expect(state(tripKeys.detail('user-1', TRIP))?.isInvalidated).toBe(true));
      expect(state(memberKeys.list('user-1', TRIP))?.isInvalidated).toBe(true);
      await waitFor(() => expect(client.getQueryData(invitationKeys.mine('user-1'))).toEqual([]));
      expect(dismiss).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      expect(screen).toHavePathname('/');
      expect(acceptMock).toHaveBeenCalledTimes(1);
    } finally {
      dismiss.mockRestore();
      replace.mockRestore();
    }
  });
});

describe('no automatic read when the app comes back to the front', () => {
  /** The same signal the app sends (AppState on devices, visibilitychange in the browser). */
  async function switchAwayAndBack() {
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
  }
  afterEach(() => focusManager.setFocused(undefined));

  it('a refused inbox (403) is not read again on focus', async () => {
    listMock.mockRejectedValue(http(403));
    await openMyTrips();
    expect(await screen.findByText(msg.INBOX_UNAVAILABLE_MESSAGE)).toBeTruthy();
    expect(listMock).toHaveBeenCalledTimes(1);
    await switchAwayAndBack();
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it('an inbox that cannot be checked (503 outage) is not read on focus; Retry reads exactly once', async () => {
    listMock.mockRejectedValueOnce(verification(503));
    await openMyTrips();
    expect(await screen.findByText(msg.INBOX_CANT_CHECK_MESSAGE)).toBeTruthy();
    await switchAwayAndBack();
    expect(listMock).toHaveBeenCalledTimes(1);
    await fireEvent.press(btn(msg.INBOX_RETRY_ACCESSIBILITY_LABEL));
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
    await switchAwayAndBack();
    expect(listMock).toHaveBeenCalledTimes(2);
  });

  it('a failed preview read is not repeated on focus; Try again still reads', async () => {
    getMock.mockRejectedValue(http(403));
    await openPreview();
    expect(await screen.findByText(msg.LOAD_FAILED_TITLE)).toBeTruthy();
    expect(getMock).toHaveBeenCalledTimes(1);
    await switchAwayAndBack();
    expect(getMock).toHaveBeenCalledTimes(1);
    await fireEvent.press(btn(msg.TRY_AGAIN_LABEL));
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
  });
});

describe('inbox and account isolation', () => {
  it("never shows A's invitations to B, and ignores A's late answer after the switch", async () => {
    const late = deferred<InviteeInvitationDto[]>();
    listMock.mockImplementation((_s: unknown, user: string) =>
      user === 'user-1' ? late.promise : Promise.resolve([]),
    );
    await openMyTrips();
    await waitFor(() => expect(listMock).toHaveBeenCalledWith(expect.anything(), 'user-1'));
    await setSession({ status: 'signedIn', id: 'user-2' });
    await waitFor(() => expect(listMock).toHaveBeenCalledWith(expect.anything(), 'user-2'));
    await act(async () => late.resolve([invite()]));
    expect(screen.queryByText(/Pending invitations \(/)).toBeNull();
    expect(screen.queryByText('Spring in Lisbon')).toBeNull();
    // A's answer only ever went to A's own key.
    expect(client.getQueryData(invitationKeys.mine('user-2'))).toEqual([]);
  });

  it("B's list is requested for B and shown without A's rows", async () => {
    inbox = [invite()];
    await openMyTrips();
    await screen.findByText('Pending invitations (1)');
    listMock.mockImplementation(async (_s: unknown, user: string) =>
      user === 'user-2'
        ? [invite({ id: ID2, trip: { ...invite().trip!, name: 'Trip of B' } })]
        : inbox,
    );
    await setSession({ status: 'signedIn', id: 'user-2' });
    expect(await screen.findByText('Trip of B')).toBeTruthy();
    expect(screen.queryByText('Spring in Lisbon')).toBeNull();
  });

  it('keys are scoped by user id', () => {
    expect(invitationKeys.mine('u1')).toEqual(['invitations', 'u1', 'mine']);
    expect(invitationKeys.detail('u1', ID)).toEqual(['invitations', 'u1', 'detail', ID]);
    expect(invitationKeys.mine('u1')).not.toEqual(invitationKeys.mine('u2'));
  });
});

describe('preview', () => {
  it('shows the trip, the inviter, the expiry and both actions for a pending invitation', async () => {
    await openLoadedPreview();
    expect(screen.getByText('Lisbon, Portugal')).toBeTruthy();
    expect(screen.getByText('12 Mar - 18 Mar 2099')).toBeTruthy();
    expect(screen.getByText('Invited by Ana')).toBeTruthy();
    expect(screen.getByText(/^Expires 1 Jan 2099/)).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(screen.getByText(msg.PENDING_INTRO)).toBeTruthy();
    expect(btn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeTruthy();
    expect(btn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeTruthy();
    expect(getMock).toHaveBeenCalledWith(ID, expect.anything(), 'user-1');
    // Opened directly: My Trips is the screen underneath (anchor).
    expect(screen).toHavePathname(`/invitations/${ID}`);
  });

  it('a revoked invitation (no trip, no inviter) is a status-only view without actions', async () => {
    detail = revokedInvite();
    await openPreview();
    expect(await screen.findByText(msg.REVOKED_MESSAGE)).toBeTruthy();
    expect(screen.getByText('Revoked')).toBeTruthy();
    expect(screen.queryByText('Spring in Lisbon')).toBeNull();
    expect(screen.queryByText(/Invited by/)).toBeNull();
    expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
    expect(maybeBtn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
    expect(maybeBtn(msg.GO_TO_MY_TRIPS_LABEL)).toBeNull();
  });

  it('a pending invitation without an inviter still renders', async () => {
    detail = invite({ invitedBy: undefined });
    await openLoadedPreview();
    expect(screen.queryByText(/Invited by/)).toBeNull();
    expect(btn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeTruthy();
  });

  it('a malformed id is "not found" and sends no request', async () => {
    await openPreview('not-a-uuid');
    expect(await screen.findByText(msg.NOT_FOUND_TITLE)).toBeTruthy();
    expect(screen.getByText(msg.NOT_FOUND_MESSAGE)).toBeTruthy();
    expect(getMock).not.toHaveBeenCalled();
  });

  it('a 404 says the same thing whatever the reason', async () => {
    getMock.mockRejectedValue(http(404));
    await openPreview();
    expect(await screen.findByText(msg.NOT_FOUND_TITLE)).toBeTruthy();
    expect(screen.getByText(msg.NOT_FOUND_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
  });

  it.each([
    ['EXPIRED', msg.EXPIRED_MESSAGE, 'Expired'],
    ['DECLINED', msg.DECLINED_VIEW_MESSAGE, 'Declined'],
    ['ACCEPTED', msg.ACCEPTED_VIEW_MESSAGE, 'Accepted'],
  ] as const)(
    '%s shows its message, the trip, and no Accept or Decline',
    async (status, text, badge) => {
      detail = invite({ status });
      await openLoadedPreview();
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.getByText(badge)).toBeTruthy();
      expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
      expect(maybeBtn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
    },
  );

  it('ACCEPTED offers only Go to My Trips (the preview has no trip id to open)', async () => {
    detail = invite({ status: 'ACCEPTED' });
    await openLoadedPreview();
    await fireEvent.press(btn(msg.GO_TO_MY_TRIPS_LABEL));
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(acceptMock).not.toHaveBeenCalled();
  });

  it('does not use the device clock: a past expiry on a PENDING answer still offers the actions', async () => {
    detail = invite({ expiresAt: '2001-01-01T00:00:00Z' });
    await openLoadedPreview();
    expect(btn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeTruthy();
  });

  it.each([
    [
      http(403, undefined, undefined, 'A verified email address is required.'),
      msg.EMAIL_NOT_VERIFIED_MESSAGE,
    ],
    [http(403), msg.EMAIL_NOT_CONFIRMED_MESSAGE],
    [http(429, 'verification_throttled', 30), 'Too many attempts. Try again in 30 seconds.'],
    [verification(503), msg.CANT_VERIFY_MESSAGE],
    [verification(502), msg.CANT_VERIFY_MESSAGE],
    [http(503), 'Something went wrong on our side. Try again later.'],
    [net(), 'Could not reach the server. Check your connection.'],
  ])('a failed read (%#) says why and offers Try again', async (error, text) => {
    // Rejected every time: a network error is retried by the query, so a single failure is not enough.
    getMock.mockRejectedValue(error);
    await openPreview();
    expect(await screen.findByText(msg.LOAD_FAILED_TITLE)).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
    getMock.mockImplementation(async () => detail);
    await fireEvent.press(btn(msg.TRY_AGAIN_LABEL));
    expect(await screen.findByText('Spring in Lisbon')).toBeTruthy();
  });

  it('Close returns to My Trips', async () => {
    await openLoadedPreview();
    await fireEvent.press(btn('Close'));
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('Close from an inbox row goes back to My Trips', async () => {
    inbox = [invite()];
    await openMyTrips();
    await fireEvent.press(await screen.findByRole('button', { name: /Open invitation to/ }));
    await screen.findByTestId('modal-dialog');
    await fireEvent.press(btn('Close'));
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(await screen.findByText('Pending invitations (1)')).toBeTruthy();
  });

  it('a link opened while signed out goes to sign in and requests nothing', async () => {
    mockSession = { status: 'signedOut', id: null };
    await openPreview();
    expect(await screen.findByText('login')).toBeTruthy();
    expect(getMock).not.toHaveBeenCalled();
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe('accept', () => {
  it('sends one POST, trusts the returned role, refreshes the caches and opens the trip', async () => {
    inbox = [invite()];
    trips = [trip];
    acceptMock.mockResolvedValue({ tripId: TRIP, role: 'OWNER' });
    await openLoadedPreview();
    client.setQueryData(tripKeys.detail('user-1', TRIP), { id: TRIP });
    client.setQueryData(memberKeys.list('user-1', TRIP), []);
    // My Trips is underneath and not focused, so it has not loaded the inbox yet: seed it.
    client.setQueryData(invitationKeys.mine('user-1'), [invite()]);
    const listCalls = listTripsMock.mock.calls.length;
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));

    await waitFor(() => expect(screen).toHavePathname(`/trips/${TRIP}`));
    expect(await screen.findByText(`trip page ${TRIP}`)).toBeTruthy();
    expect(acceptMock).toHaveBeenCalledTimes(1);
    expect(acceptMock).toHaveBeenCalledWith(ID, undefined, 'user-1');
    expect(await screen.findByText(msg.ACCEPTED_TOAST_TITLE)).toBeTruthy();
    // The role is the server's (OWNER here), not an assumed MEMBER.
    expect(screen.getByText('Your role: Owner.')).toBeTruthy();
    // No membership is made up: the trip list is read again from the server.
    await waitFor(() => expect(listTripsMock.mock.calls.length).toBeGreaterThan(listCalls));
    expect(client.getQueryData(invitationKeys.mine('user-1'))).toEqual([]);
    expect(client.getQueryState(invitationKeys.mine('user-1'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(invitationKeys.detail('user-1', ID))?.isInvalidated).toBe(true);
    expect(client.getQueryState(tripKeys.detail('user-1', TRIP))?.isInvalidated).toBe(true);
    expect(client.getQueryState(memberKeys.list('user-1', TRIP))?.isInvalidated).toBe(true);
    // The preview dialog is gone.
    expect(screen.queryByTestId('modal-dialog')).toBeNull();
  });

  const hidden = (name: string) =>
    screen.queryByRole('button', { name, includeHiddenElements: true });

  it('a 200 while the sheet is mounted but not focused shows only the joined state, never Accept or Decline again', async () => {
    const pending = deferred<{ tripId: string; role: string }>();
    acceptMock.mockReturnValue(pending.promise);
    await openLoadedPreview();
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    await waitFor(() => expect(acceptMock).toHaveBeenCalledTimes(1));
    // Another screen on top: the sheet stays mounted but is no longer focused.
    await act(async () => router.push('/trips/new'));
    await screen.findByText('new trip');
    const dismiss = jest.spyOn(router, 'dismissTo');
    const replace = jest.spyOn(router, 'replace');
    try {
      await act(async () => pending.resolve({ tripId: TRIP, role: 'MEMBER' }));
      expect(
        await screen.findByText(msg.JOINED_MESSAGE, { includeHiddenElements: true }),
      ).toBeTruthy();
      expect(dismiss).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
    } finally {
      dismiss.mockRestore();
      replace.mockRestore();
    }
    expect(acceptMock).toHaveBeenCalledTimes(1);
    expect(hidden(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
    expect(hidden(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
    expect(screen.queryByText(msg.PENDING_INTRO, { includeHiddenElements: true })).toBeNull();
    expect(hidden(msg.GO_TO_MY_TRIPS_LABEL)).toBeTruthy();
    expect(screen.queryByText('Pending', { includeHiddenElements: true })).toBeNull();
  });

  async function declineWhileUnfocused(
    settle: (pending: ReturnType<typeof deferred<void>>) => void,
  ) {
    const pending = deferred<void>();
    declineMock.mockReturnValue(pending.promise);
    await openLoadedPreview();
    await fireEvent.press(btn(msg.DECLINE_ACCESSIBILITY_LABEL));
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: msg.DECLINE_CONFIRM_LABEL }));
    await waitFor(() => expect(declineMock).toHaveBeenCalledTimes(1));
    // Another screen on top: the sheet stays mounted but is no longer focused.
    await act(async () => router.push('/trips/new'));
    await screen.findByText('new trip');
    const dismiss = jest.spyOn(router, 'dismissTo');
    const replace = jest.spyOn(router, 'replace');
    const back = jest.spyOn(router, 'back');
    const before = {
      get: getMock.mock.calls.length,
      list: listMock.mock.calls.length,
      trips: listTripsMock.mock.calls.length,
    };
    try {
      await act(async () => settle(pending));
      expect(
        await screen.findByText(msg.DECLINED_VIEW_MESSAGE, { includeHiddenElements: true }),
      ).toBeTruthy();
      expect(dismiss).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      expect(back).not.toHaveBeenCalled();
    } finally {
      dismiss.mockRestore();
      replace.mockRestore();
      back.mockRestore();
    }
    expect(declineMock).toHaveBeenCalledTimes(1);
    expect(hidden(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
    // The (already answered) confirm dialog has a button with the same label: only the sheet's own
    // Decline button counts.
    const dialogs = screen.queryAllByTestId('alert-dialog', { includeHiddenElements: true });
    const inDialog = dialogs.flatMap((d) =>
      within(d).queryAllByRole('button', {
        name: msg.DECLINE_ACCESSIBILITY_LABEL,
        includeHiddenElements: true,
      }),
    );
    expect(
      screen.queryAllByRole('button', {
        name: msg.DECLINE_ACCESSIBILITY_LABEL,
        includeHiddenElements: true,
      }),
    ).toHaveLength(inDialog.length);
    expect(screen.queryByText(msg.PENDING_INTRO, { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByText('Pending', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('Declined', { includeHiddenElements: true })).toBeTruthy();
    // The header's X and the footer's Close action.
    expect(
      screen.queryAllByRole('button', { name: 'Close', includeHiddenElements: true }),
    ).toHaveLength(2);
    return before;
  }

  it('a 204 decline while the sheet is mounted but not focused shows only the declined state, never Accept or Decline again', async () => {
    const before = await declineWhileUnfocused((pending) => pending.resolve());
    // Nothing is read again and the trips list is left alone.
    expect(getMock).toHaveBeenCalledTimes(before.get);
    expect(listMock).toHaveBeenCalledTimes(before.list);
    expect(listTripsMock).toHaveBeenCalledTimes(before.trips);
    expect(
      screen.getAllByText(msg.DECLINED_TOAST_TITLE, { includeHiddenElements: true }),
    ).toHaveLength(1);
  });

  it('a decline confirmed by reading back while the sheet is not focused shows only the declined state', async () => {
    await declineWhileUnfocused((pending) => {
      detail = invite({ status: 'DECLINED' });
      pending.reject(net());
    });
    expect(declineMock).toHaveBeenCalledTimes(1);
  });

  it('says Member when the server says MEMBER', async () => {
    acceptMock.mockResolvedValue({ tripId: TRIP, role: 'MEMBER' });
    await openLoadedPreview();
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    expect(await screen.findByText('Your role: Member.')).toBeTruthy();
  });

  it('one press, one request: a second press, Decline and Close do nothing while it runs', async () => {
    const pending = deferred<{ tripId: string; role: string }>();
    acceptMock.mockReturnValue(pending.promise);
    await openLoadedPreview();
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    await fireEvent.press(btn(msg.DECLINE_ACCESSIBILITY_LABEL));
    expect(acceptMock).toHaveBeenCalledTimes(1);
    expect(declineMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('alert-dialog')).toBeNull();
    expect(isDisabled(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBe(true);
    expect(isDisabled(msg.DECLINE_ACCESSIBILITY_LABEL)).toBe(true);
    expect(isDisabled('Close')).toBe(true);
    await act(async () => pending.resolve({ tripId: TRIP, role: 'MEMBER' }));
    await waitFor(() => expect(screen).toHavePathname(`/trips/${TRIP}`));
    expect(acceptMock).toHaveBeenCalledTimes(1);
  });

  it('an invalid success body counts as unclear, never as a join', async () => {
    acceptMock.mockRejectedValue(new ApiError('invalid_response', 200, 'x'));
    detail = invite();
    await openLoadedPreview();
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    expect(await screen.findByText(msg.STILL_PENDING_ACCEPT_MESSAGE)).toBeTruthy();
    expect(screen).toHavePathname(`/invitations/${ID}`);
  });

  describe('refusals', () => {
    async function acceptWith(error: unknown) {
      acceptMock.mockRejectedValue(error);
      await openLoadedPreview();
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    }

    it('403 for an unverified email says so; any other 403 stays neutral', async () => {
      await acceptWith(http(403, undefined, undefined, 'A verified email address is required.'));
      expect(await screen.findByText(msg.EMAIL_NOT_VERIFIED_MESSAGE)).toBeTruthy();
      expect(acceptMock).toHaveBeenCalledTimes(1);
      expect(getMock).toHaveBeenCalledTimes(1); // nothing to read again
    });

    it('403 without the known detail is worded neutrally', async () => {
      await acceptWith(http(403));
      expect(await screen.findByText(msg.EMAIL_NOT_CONFIRMED_MESSAGE)).toBeTruthy();
    });

    it('404 is "not found" (same text) and the invitation leaves the inbox', async () => {
      inbox = [invite()];
      acceptMock.mockImplementation(async () => {
        getMock.mockRejectedValue(http(404));
        throw http(404);
      });
      await openLoadedPreview();
      client.setQueryData(invitationKeys.mine('user-1'), [invite()]);
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(msg.NOT_FOUND_TITLE)).toBeTruthy();
      expect(client.getQueryData(invitationKeys.mine('user-1'))).toEqual([]);
    });

    it('409 trip_full keeps the invitation pending and does not read it again', async () => {
      await acceptWith(http(409, 'trip_full'));
      expect(await screen.findByText(msg.TRIP_FULL_MESSAGE)).toBeTruthy();
      expect(btn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeTruthy();
      expect(isDisabled(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBe(false);
      expect(getMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Pending')).toBeTruthy();
    });

    it('409 invitation_state_changed refreshes the invitation and shows what it now is', async () => {
      acceptMock.mockImplementation(async () => {
        detail = invite({ status: 'REVOKED', trip: undefined, invitedBy: undefined });
        throw http(409, 'invitation_state_changed');
      });
      await openLoadedPreview();
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      expect(await screen.findByText('Revoked')).toBeTruthy();
      expect(getMock).toHaveBeenCalledTimes(2);
      expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
    });

    it.each([
      ['invitation_expired', 'EXPIRED', msg.GONE_EXPIRED_MESSAGE],
      ['invitation_revoked', 'REVOKED', msg.GONE_REVOKED_MESSAGE],
      ['invitation_declined', 'DECLINED', msg.DECLINED_VIEW_MESSAGE],
      ['invitation_already_used', 'ACCEPTED', msg.ACCEPTED_VIEW_MESSAGE],
    ] as const)(
      '410 %s reads the invitation again, hides the actions and leaves the inbox',
      async (code, status, text) => {
        inbox = [invite()];
        acceptMock.mockImplementation(async () => {
          detail = invite({ status });
          throw http(410, code);
        });
        await openLoadedPreview();
        client.setQueryData(invitationKeys.mine('user-1'), [invite()]);
        await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
        expect(await screen.findByText(text)).toBeTruthy();
        await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
        expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
        expect(maybeBtn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
        expect(client.getQueryData(invitationKeys.mine('user-1'))).toEqual([]);
      },
    );

    it('a 410 whose refresh fails still hides the actions', async () => {
      acceptMock.mockImplementation(async () => {
        getMock.mockRejectedValue(net());
        throw http(410, 'invitation_expired');
      });
      await openLoadedPreview();
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(msg.GONE_EXPIRED_MESSAGE)).toBeTruthy();
      expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
    });

    it('429 says how long to wait and switches the buttons off for that long (a hint only)', async () => {
      await acceptWith(http(429, 'verification_throttled', 1));
      expect(await screen.findByText('Too many attempts. Try again in 1 second.')).toBeTruthy();
      expect(isDisabled(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBe(true);
      expect(isDisabled(msg.DECLINE_ACCESSIBILITY_LABEL)).toBe(true);
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      expect(acceptMock).toHaveBeenCalledTimes(1); // no retry loop, no press through the hint
      await waitFor(() => expect(isDisabled(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBe(false), {
        timeout: 3000,
      });
      expect(acceptMock).toHaveBeenCalledTimes(1);
    });

    it.each([502, 503] as const)(
      '%i with the backend verification body says the email cannot be verified and allows a deliberate retry (no reconcile)',
      async (status) => {
        await acceptWith(verification(status));
        expect(await screen.findByText(msg.CANT_VERIFY_MESSAGE)).toBeTruthy();
        expect(isDisabled(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBe(false);
        expect(getMock).toHaveBeenCalledTimes(1);
        acceptMock.mockResolvedValue({ tripId: TRIP, role: 'MEMBER' });
        await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
        await waitFor(() => expect(screen).toHavePathname(`/trips/${TRIP}`));
        expect(acceptMock).toHaveBeenCalledTimes(2);
      },
    );

    it('never shows the server text', async () => {
      await acceptWith(http(409, 'whatever'));
      await screen.findByText(msg.STATE_CHANGED_MESSAGE);
      expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
    });
  });

  describe('unclear result', () => {
    it.each([
      ['network', net()],
      ['timeout', new ApiError('timeout', 0, 'x')],
      ['500', http(500)],
      ['504', http(504)],
    ])(
      '%s: reads the invitation once (a GET); accepted means joined, with no guessed trip',
      async (_, error) => {
        trips = [trip];
        acceptMock.mockImplementation(async () => {
          detail = invite({ status: 'ACCEPTED' });
          throw error;
        });
        await openLoadedPreview();
        const listCalls = listTripsMock.mock.calls.length;
        await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
        expect(await screen.findByText(msg.JOINED_MESSAGE)).toBeTruthy();
        expect(acceptMock).toHaveBeenCalledTimes(1); // never a second POST
        expect(getMock).toHaveBeenCalledTimes(2);
        expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
        expect(screen).toHavePathname(`/invitations/${ID}`); // no trip id to go to
        await waitFor(() => expect(listTripsMock.mock.calls.length).toBeGreaterThan(listCalls));
        await fireEvent.press(btn(msg.GO_TO_MY_TRIPS_LABEL));
        await waitFor(() => expect(screen).toHavePathname('/'));
        expect(acceptMock).toHaveBeenCalledTimes(1);
      },
    );

    it.each(GATEWAYS)(
      'gateway-style %s: one POST, one GET, no retry; the lists are marked stale; accepted means joined',
      async (_, error) => {
        trips = [trip];
        acceptMock.mockImplementation(async () => {
          detail = invite({ status: 'ACCEPTED' });
          throw error;
        });
        await openLoadedPreview();
        await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
        expect(await screen.findByText(msg.JOINED_MESSAGE)).toBeTruthy();
        expect(acceptMock).toHaveBeenCalledTimes(1);
        expect(getMock).toHaveBeenCalledTimes(2);
        expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
        expect(screen).toHavePathname(`/invitations/${ID}`);
        expect(screen.queryByText(msg.CANT_VERIFY_MESSAGE)).toBeNull();
      },
    );

    it.each(GATEWAYS)(
      'gateway-style %s: still pending offers a deliberate retry; no automatic POST',
      async (_, error) => {
        acceptMock.mockRejectedValueOnce(error);
        await openLoadedPreview();
        await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
        expect(await screen.findByText(msg.STILL_PENDING_ACCEPT_MESSAGE)).toBeTruthy();
        expect(acceptMock).toHaveBeenCalledTimes(1);
        expect(getMock).toHaveBeenCalledTimes(2);
        acceptMock.mockResolvedValue({ tripId: TRIP, role: 'MEMBER' });
        await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
        await waitFor(() => expect(screen).toHavePathname(`/trips/${TRIP}`));
        expect(acceptMock).toHaveBeenCalledTimes(2);
      },
    );

    it.each([502, 503] as const)(
      'gateway-style %i followed by a failed check: neutral copy, "Check again" is a GET only',
      async (status) => {
        acceptMock.mockRejectedValue(new ApiError('http', status, 'x'));
        await openLoadedPreview();
        getMock.mockRejectedValue(net());
        await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
        expect(await screen.findByText(msg.ACCEPT_UNCONFIRMED_MESSAGE)).toBeTruthy();
        expect(screen.queryByText(msg.CANT_VERIFY_MESSAGE)).toBeNull();
        expect(client.getQueryState(tripKeys.list('user-1'))?.isInvalidated).toBe(true);
        expect(client.getQueryState(invitationKeys.mine('user-1'))?.isInvalidated).toBe(true);
        expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
        const gets = getMock.mock.calls.length;
        await fireEvent.press(btn(msg.CHECK_AGAIN_ACCESSIBILITY_LABEL));
        await waitFor(() => expect(getMock.mock.calls.length).toBe(gets + 1));
        expect(acceptMock).toHaveBeenCalledTimes(1);
      },
    );

    it('still pending: says so and offers a deliberate retry (one more POST per press)', async () => {
      acceptMock.mockRejectedValueOnce(net());
      await openLoadedPreview();
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(msg.STILL_PENDING_ACCEPT_MESSAGE)).toBeTruthy();
      expect(acceptMock).toHaveBeenCalledTimes(1);
      acceptMock.mockResolvedValue({ tripId: TRIP, role: 'MEMBER' });
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      await waitFor(() => expect(screen).toHavePathname(`/trips/${TRIP}`));
      expect(acceptMock).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['EXPIRED', msg.EXPIRED_MESSAGE],
      ['REVOKED', msg.REVOKED_MESSAGE],
      ['DECLINED', msg.DECLINED_VIEW_MESSAGE],
    ] as const)('%s: shows the terminal message and no actions', async (status, text) => {
      acceptMock.mockImplementation(async () => {
        detail = invite({ status });
        throw net();
      });
      await openLoadedPreview();
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(text)).toBeTruthy();
      expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
      expect(maybeBtn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
      expect(acceptMock).toHaveBeenCalledTimes(1);
    });

    it('checking fails too: only "Check again" (a GET) is offered and the lists are marked stale', async () => {
      trips = [trip];
      acceptMock.mockRejectedValue(net());
      await openLoadedPreview();
      await waitFor(() => expect(screen.queryByText(msg.INBOX_LOADING_MESSAGE)).toBeNull());
      getMock.mockRejectedValue(net());
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(msg.ACCEPT_UNCONFIRMED_MESSAGE)).toBeTruthy();
      expect(maybeBtn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeNull();
      expect(maybeBtn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
      expect(client.getQueryState(tripKeys.list('user-1'))?.isInvalidated).toBe(true);
      expect(client.getQueryState(invitationKeys.mine('user-1'))?.isInvalidated).toBe(true);
      expect(acceptMock).toHaveBeenCalledTimes(1);

      // Still unreachable: still no POST.
      await fireEvent.press(btn(msg.CHECK_AGAIN_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(msg.ACCEPT_UNCONFIRMED_MESSAGE)).toBeTruthy();
      expect(acceptMock).toHaveBeenCalledTimes(1);

      // It answers: PENDING, so the buttons are back (and still nothing was posted).
      getMock.mockImplementation(async () => detail);
      await fireEvent.press(btn(msg.CHECK_AGAIN_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(msg.STILL_PENDING_ACCEPT_MESSAGE)).toBeTruthy();
      expect(btn(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBeTruthy();
      expect(acceptMock).toHaveBeenCalledTimes(1);
    });

    it('Check again that finds the invitation accepted shows the join', async () => {
      acceptMock.mockRejectedValue(net());
      await openLoadedPreview();
      getMock.mockRejectedValueOnce(net());
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      await screen.findByText(msg.ACCEPT_UNCONFIRMED_MESSAGE);
      detail = invite({ status: 'ACCEPTED' });
      await fireEvent.press(btn(msg.CHECK_AGAIN_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(msg.JOINED_MESSAGE)).toBeTruthy();
      expect(acceptMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('session', () => {
    it('another account signing in mid-request: no navigation, toast or cache write for them', async () => {
      const pending = deferred<{ tripId: string; role: string }>();
      acceptMock.mockReturnValue(pending.promise);
      await openLoadedPreview();
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      await setSession({ status: 'signedIn', id: 'user-2' });
      await act(async () => pending.resolve({ tripId: TRIP, role: 'MEMBER' }));
      await screen.findByText('Spring in Lisbon');
      expect(screen).toHavePathname(`/invitations/${ID}`);
      expect(screen.queryByText(msg.ACCEPTED_TOAST_TITLE)).toBeNull();
      // The screen is idle again for the new account (not stuck "accepting").
      await waitFor(() => expect(isDisabled(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBe(false));
      // Nothing was written into B's cache.
      const theirs = client
        .getQueryCache()
        .getAll()
        .filter((q) => q.queryKey[1] === 'user-2');
      expect(theirs.length).toBeGreaterThan(0);
      expect(theirs.every((q) => !q.state.isInvalidated)).toBe(true);
      expect(acceptMock).toHaveBeenCalledTimes(1);
    });

    it('signing out mid-request: nothing happens when the answer arrives', async () => {
      const pending = deferred<{ tripId: string; role: string }>();
      acceptMock.mockReturnValue(pending.promise);
      await openLoadedPreview();
      await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
      await setSession({ status: 'signedOut', id: null });
      expect(await screen.findByText('login')).toBeTruthy();
      await act(async () => pending.resolve({ tripId: TRIP, role: 'MEMBER' }));
      expect(screen).toHavePathname('/login');
      expect(screen.queryByText(msg.ACCEPTED_TOAST_TITLE)).toBeNull();
    });
  });
});

describe('decline', () => {
  async function pressDecline() {
    await fireEvent.press(btn(msg.DECLINE_ACCESSIBILITY_LABEL));
    await screen.findByTestId('alert-dialog');
  }
  const confirmDecline = () =>
    fireEvent.press(dialog().getByRole('button', { name: msg.DECLINE_CONFIRM_LABEL }));

  it('asks first, with the safe button focused by default; Keep sends nothing', async () => {
    await openLoadedPreview();
    await pressDecline();
    expect(dialog().getByText(msg.DECLINE_CONFIRM_TITLE)).toBeTruthy();
    expect(dialog().getByText(msg.DECLINE_CONFIRM_DESCRIPTION)).toBeTruthy();
    await fireEvent.press(dialog().getByRole('button', { name: msg.DECLINE_CANCEL_LABEL }));
    await waitFor(() => expect(screen.queryByTestId('alert-dialog')).toBeNull());
    expect(declineMock).not.toHaveBeenCalled();
    expect(screen).toHavePathname(`/invitations/${ID}`);
    expect(isDisabled(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBe(false);
  });

  it('on confirm sends one POST, removes it from the inbox, toasts and returns to My Trips', async () => {
    inbox = [invite()];
    declineMock.mockImplementation(async () => {
      inbox = [];
    });
    await openLoadedPreview();
    client.setQueryData(invitationKeys.mine('user-1'), [invite()]);
    await pressDecline();
    await confirmDecline();
    expect(await screen.findByText(msg.DECLINED_TOAST_TITLE)).toBeTruthy();
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(declineMock).toHaveBeenCalledTimes(1);
    expect(declineMock).toHaveBeenCalledWith(ID, undefined, 'user-1');
    expect(acceptMock).not.toHaveBeenCalled();
    expect(client.getQueryData(invitationKeys.mine('user-1'))).toEqual([]);
    expect(client.getQueryState(invitationKeys.detail('user-1', ID))?.isInvalidated).toBe(true);
  });

  it('while the POST runs: Accept and Close are off and a second confirm sends nothing', async () => {
    const pending = deferred<void>();
    declineMock.mockReturnValue(pending.promise);
    await openLoadedPreview();
    await pressDecline();
    await confirmDecline();
    await waitFor(() => expect(declineMock).toHaveBeenCalledTimes(1));
    expect(isDisabled(msg.ACCEPT_ACCESSIBILITY_LABEL)).toBe(true);
    expect(isDisabled(msg.DECLINE_ACCESSIBILITY_LABEL)).toBe(true);
    expect(isDisabled('Close')).toBe(true);
    await fireEvent.press(btn(msg.ACCEPT_ACCESSIBILITY_LABEL));
    await fireEvent.press(btn(msg.DECLINE_ACCESSIBILITY_LABEL));
    expect(acceptMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('alert-dialog')).toBeNull();
    await act(async () => pending.resolve());
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(declineMock).toHaveBeenCalledTimes(1);
  });

  describe('refusals', () => {
    async function declineWith(error: unknown) {
      declineMock.mockRejectedValue(error);
      await openLoadedPreview();
      await pressDecline();
      await confirmDecline();
    }

    it.each([
      ['invitation_expired', 'EXPIRED', msg.GONE_EXPIRED_MESSAGE],
      ['invitation_revoked', 'REVOKED', msg.GONE_REVOKED_MESSAGE],
      ['invitation_already_used', 'ACCEPTED', msg.ACCEPTED_VIEW_MESSAGE],
    ] as const)('410 %s: friendly message, refresh, no actions', async (code, status, text) => {
      declineMock.mockImplementation(async () => {
        detail = invite({ status });
        throw http(410, code);
      });
      await openLoadedPreview();
      await pressDecline();
      await confirmDecline();
      expect(await screen.findByText(text)).toBeTruthy();
      await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
      expect(maybeBtn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
    });

    it('404 shows "not found"', async () => {
      declineMock.mockImplementation(async () => {
        getMock.mockRejectedValue(http(404));
        throw http(404);
      });
      await openLoadedPreview();
      await pressDecline();
      await confirmDecline();
      expect(await screen.findByText(msg.NOT_FOUND_TITLE)).toBeTruthy();
    });

    it('409 invitation_state_changed reads the invitation again', async () => {
      declineMock.mockImplementation(async () => {
        detail = invite({ status: 'ACCEPTED' });
        throw http(409, 'invitation_state_changed');
      });
      await openLoadedPreview();
      await pressDecline();
      await confirmDecline();
      expect(await screen.findByText(msg.ACCEPTED_VIEW_MESSAGE)).toBeTruthy();
      expect(getMock).toHaveBeenCalledTimes(2);
    });

    it.each([
      [http(403), msg.EMAIL_NOT_CONFIRMED_MESSAGE],
      [http(429, 'verification_throttled', 5), 'Too many attempts. Try again in 5 seconds.'],
      [verification(503), msg.CANT_VERIFY_MESSAGE],
    ])('%# shows its message and keeps the invitation open', async (error, text) => {
      await declineWith(error);
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen).toHavePathname(`/invitations/${ID}`);
      expect(declineMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('unclear result', () => {
    it('declined after all: done, exactly as if the answer had arrived', async () => {
      declineMock.mockImplementation(async () => {
        detail = invite({ status: 'DECLINED' });
        throw net();
      });
      await openLoadedPreview();
      await pressDecline();
      await confirmDecline();
      expect(await screen.findByText(msg.DECLINED_TOAST_TITLE)).toBeTruthy();
      await waitFor(() => expect(screen).toHavePathname('/'));
      expect(declineMock).toHaveBeenCalledTimes(1);
    });

    it.each(GATEWAYS)(
      'gateway-style %s: one POST, one GET; declined after all is done',
      async (_, error) => {
        declineMock.mockImplementation(async () => {
          detail = invite({ status: 'DECLINED' });
          throw error;
        });
        await openLoadedPreview();
        await pressDecline();
        await confirmDecline();
        expect(await screen.findByText(msg.DECLINED_TOAST_TITLE)).toBeTruthy();
        await waitFor(() => expect(screen).toHavePathname('/'));
        expect(declineMock).toHaveBeenCalledTimes(1);
        expect(getMock).toHaveBeenCalledTimes(2);
      },
    );

    it.each(GATEWAYS)(
      'gateway-style %s: still pending offers a deliberate retry; no automatic POST',
      async (_, error) => {
        declineMock.mockRejectedValueOnce(error);
        await openLoadedPreview();
        await pressDecline();
        await confirmDecline();
        expect(await screen.findByText(msg.STILL_PENDING_DECLINE_MESSAGE)).toBeTruthy();
        expect(declineMock).toHaveBeenCalledTimes(1);
        expect(getMock).toHaveBeenCalledTimes(2);
      },
    );

    it('a gateway 503 followed by a failed check: "Check again" only reads', async () => {
      declineMock.mockRejectedValue(new ApiError('http', 503, 'x'));
      await openLoadedPreview();
      getMock.mockRejectedValue(net());
      await pressDecline();
      await confirmDecline();
      expect(await screen.findByText(msg.DECLINE_UNCONFIRMED_MESSAGE)).toBeTruthy();
      expect(screen.queryByText(msg.CANT_VERIFY_MESSAGE)).toBeNull();
      await fireEvent.press(btn(msg.CHECK_AGAIN_ACCESSIBILITY_LABEL));
      await screen.findByText(msg.DECLINE_UNCONFIRMED_MESSAGE);
      expect(declineMock).toHaveBeenCalledTimes(1);
    });

    it('still pending: offers a deliberate retry', async () => {
      declineMock.mockRejectedValueOnce(new ApiError('timeout', 0, 'x'));
      await openLoadedPreview();
      await pressDecline();
      await confirmDecline();
      expect(await screen.findByText(msg.STILL_PENDING_DECLINE_MESSAGE)).toBeTruthy();
      expect(declineMock).toHaveBeenCalledTimes(1);
      declineMock.mockResolvedValue(undefined);
      await pressDecline();
      await confirmDecline();
      await waitFor(() => expect(screen).toHavePathname('/'));
      expect(declineMock).toHaveBeenCalledTimes(2);
    });

    it('terminal status: shows the message', async () => {
      declineMock.mockImplementation(async () => {
        detail = invite({ status: 'EXPIRED' });
        throw http(500);
      });
      await openLoadedPreview();
      await pressDecline();
      await confirmDecline();
      expect(await screen.findByText(msg.EXPIRED_MESSAGE)).toBeTruthy();
      expect(maybeBtn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
    });

    it('checking fails: "Check again" only reads, never posts', async () => {
      declineMock.mockRejectedValue(net());
      await openLoadedPreview();
      getMock.mockRejectedValue(net());
      await pressDecline();
      await confirmDecline();
      expect(await screen.findByText(msg.DECLINE_UNCONFIRMED_MESSAGE)).toBeTruthy();
      expect(maybeBtn(msg.DECLINE_ACCESSIBILITY_LABEL)).toBeNull();
      await fireEvent.press(btn(msg.CHECK_AGAIN_ACCESSIBILITY_LABEL));
      await screen.findByText(msg.DECLINE_UNCONFIRMED_MESSAGE);
      detail = invite({ status: 'DECLINED' });
      getMock.mockImplementation(async () => detail);
      await fireEvent.press(btn(msg.CHECK_AGAIN_ACCESSIBILITY_LABEL));
      expect(await screen.findByText(msg.DECLINED_TOAST_TITLE)).toBeTruthy();
      expect(declineMock).toHaveBeenCalledTimes(1);
    });
  });

  it('another account signing in mid-request: nothing is navigated or shown for them', async () => {
    const pending = deferred<void>();
    declineMock.mockReturnValue(pending.promise);
    await openLoadedPreview();
    await pressDecline();
    await confirmDecline();
    await waitFor(() => expect(declineMock).toHaveBeenCalledTimes(1));
    await setSession({ status: 'signedIn', id: 'user-2' });
    await act(async () => pending.resolve());
    await screen.findByText('Spring in Lisbon');
    expect(screen).toHavePathname(`/invitations/${ID}`);
    expect(screen.queryByText(msg.DECLINED_TOAST_TITLE)).toBeNull();
  });
});
