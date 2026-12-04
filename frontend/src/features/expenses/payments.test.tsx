/**
 * Recording, listing and deleting payments, with the real router, trip page and caches. Only the
 * network (api/*), the session and the tab navigator (a plain Slot) are stand-ins.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Dimensions } from 'react-native';

import { ApiError } from '@/api/client';
import {
  cancelCreation,
  createSettlement,
  deleteSettlement,
  getExpenses,
  getFinance,
  getSettlements,
  prepareParticipants,
  type FinancePersonDto,
  type SettlementDto,
} from '@/api/finance';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import TripPaymentDetails from '@/app/(tabs)/trips/[id]/payments/[settlementId]';
import TripPaymentNew from '@/app/(tabs)/trips/[id]/payments/new';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import { unstable_settings } from '@/app/_layout';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { readPending, writePending } from './financeCache';
import { ANA, BRUNO, CARLA, expense, person, settlement, summaryOf } from './testFixtures';
import { markerStorage } from './markerStorage';
import { similarRecorded } from './payment';
import { CONFIRM_SECOND_LABEL, SETTLE_MS, SHORT_SCREEN_HINT } from './PaymentForm';
import { creationLedger, refusal } from './testServer';

let mockUserId = 'user-1';
const mockListeners = new Set<() => void>();
jest.mock('@/features/auth/AuthProvider', () => ({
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
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
let mockKeys = 0;
jest.mock('./clientKey', () => ({ newClientKey: () => `key-${++mockKeys}` }));
jest.mock('@/api/trips', () => ({ listTrips: jest.fn(), getTrip: jest.fn() }));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(async () => []),
  listInvitations: jest.fn(async () => []),
}));
jest.mock('@/api/finance', () => ({
  ...jest.requireActual('@/api/finance'),
  getFinance: jest.fn(),
  getExpenses: jest.fn(),
  getSettlements: jest.fn(),
  prepareParticipants: jest.fn(),
  createSettlement: jest.fn(),
  deleteSettlement: jest.fn(),
  cancelCreation: jest.fn(),
}));

let ledger = creationLedger();
const createMock = createSettlement as jest.Mock;
const deleteMock = deleteSettlement as jest.Mock;
const historyMock = getSettlements as jest.Mock;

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
  memberCount: 3,
};

const everybody = (): FinancePersonDto[] => [
  person(ANA, 'user-1', 'Ana'),
  person(BRUNO, 'user-2', 'Bruno'),
  person(CARLA, 'user-3', 'Carla'),
];

/** What the server holds: every read comes from here. Ana paid 90 for the three. */
let history: SettlementDto[] = [];
let people = everybody();
let gone = false;

const http = (status: number, code?: string) => new ApiError('http', status, 'x', { code });
const net = () => new ApiError('network', 0, 'x');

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
  '(auth)/login': () => null,
  '(tabs)/_layout': slot,
  '(tabs)/index': () => null,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/payments/new': TripPaymentNew,
  '(tabs)/trips/[id]/payments/[settlementId]': TripPaymentDetails,
};

const mineOf = (user: string) => people.find((p) => p.userId === user)?.participantId;

beforeEach(() => {
  jest.clearAllMocks();
  (listTrips as jest.Mock).mockResolvedValue([]);
  (getTrip as jest.Mock).mockResolvedValue(trip);
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  mockUserId = 'user-1';
  mockKeys = 0;
  history = [];
  people = everybody();
  gone = false;
  const check = () => {
    if (gone) throw new ApiError('http', 404, 'x', { detail: 'Trip not found.' });
  };
  (getFinance as jest.Mock).mockImplementation(async (_t, _s, user: string) => {
    check();
    return summaryOf([expense()], { me: user, people, settlements: history });
  });
  (getExpenses as jest.Mock).mockImplementation(async () => {
    check();
    return [expense()];
  });
  historyMock.mockReset().mockImplementation(async (_t, _s, user: string) => {
    check();
    // As the server: the owner, whoever recorded it, the sender and the recipient.
    return history.map((s) => ({
      ...s,
      canDelete:
        user === 'user-1' ||
        s.createdByUserId === user ||
        [s.fromParticipantId, s.toParticipantId].includes(mineOf(user)!),
    }));
  });
  (prepareParticipants as jest.Mock).mockImplementation(async () =>
    people
      .filter((p) => p.currentMember)
      .map((p) => ({
        participantId: p.participantId,
        userId: p.userId,
        displayName: p.displayName,
        role: p.userId === 'user-1' ? 'OWNER' : 'MEMBER',
      })),
  );
  ledger = creationLedger();
  createMock.mockReset().mockImplementation(async (_t, input, user: string) =>
    ledger.create(
      'settlement',
      input,
      (id) => history.find((s) => s.id === id),
      () => {
        const { clientKey: _key, confirmedSimilarIds = [], ...rest } = input;
        const unconfirmed = similarRecorded(
          history,
          rest.fromParticipantId,
          rest.toParticipantId,
          rest.amountMinor,
          rest.date,
        ).filter((s) => !confirmedSimilarIds.includes(s.id));
        if (unconfirmed.length) throw refusal(409, 'similar_settlement');
        const made = settlement({ ...rest, id: `s${history.length + 1}`, createdByUserId: user });
        history = [made, ...history];
        return made;
      },
    ),
  );
  (cancelCreation as jest.Mock)
    .mockReset()
    .mockImplementation(async (_t, kind, key: string) =>
      ledger.cancel(kind, key, (id) => history.some((s) => s.id === id)),
    );
  deleteMock.mockReset().mockImplementation(async (_t, id: string) => {
    ledger.remove(id);
    history = history.filter((s) => s.id !== id);
  });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

const BALANCES = '/trips/t1?section=expenses&tab=balances';
const flush = async () => {
  for (let turn = 0; turn < 5; turn++) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
  }
};
const open = async (url = BALANCES) => {
  await renderRouter(routes, { initialUrl: url });
  await flush();
};
const dialog = () => within(screen.getByTestId('modal-dialog'));
const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await flush();
};
const inDialog = (name: string | RegExp) => dialog().getByRole('button', { name });
const pressInDialog = async (name: string | RegExp) => {
  await fireEvent.press(inDialog(name));
  await flush();
};
const off = (name: string) => inDialog(name).props.accessibilityState.disabled === true;
const amount = () => screen.getByLabelText('Amount (EUR)');
const type = async (label: string, value: string) => {
  await fireEvent.changeText(screen.getByLabelText(label), value);
  await flush();
};
/** One of the people of the "Paid by" or "Paid to" choice. */
const choice = (group: string, name: RegExp) =>
  within(dialog().getByLabelText(group)).getByRole('radio', { name });
const queryChoice = (group: string, name: RegExp) =>
  within(dialog().getByLabelText(group)).queryByRole('radio', { name });
const choose = async (group: string, name: RegExp) => {
  await fireEvent.press(choice(group, name));
  await flush();
};
const checked = (group: string, name: RegExp) =>
  choice(group, name).props.accessibilityState.checked;
const today = () => {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};
const record = () => pressInDialog('Record payment');
const dialogGone = () => expect(screen.queryByTestId('modal-dialog')).toBeNull();
const fromSuggestion = /^Record payment: Bruno pays Ana/;

describe('recording from a suggestion', () => {
  it('prefills the two people and the amount, says no money moves and records once', async () => {
    await open();
    await press(fromSuggestion);

    expect(screen.getByText(/No money will be transferred/)).toBeTruthy();
    expect(checked('Paid by', /Bruno/)).toBe(true);
    expect(checked('Paid to', /Ana \(you\)/)).toBe(true);
    expect(amount().props.value).toBe('30.00');
    expect(dialog().getByText(/After this payment/)).toBeTruthy();
    expect(screen.getByLabelText('Payment date').props.value).toBe(today());
    expect(dialog().getByText('Bruno: Settled up')).toBeTruthy();
    expect(dialog().getByText('You’re owed €30.00')).toBeTruthy();
    expect(screen.queryByText(/more than/)).toBeNull();

    await record();

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][1]).toEqual({
      clientKey: 'key-1',
      currency: 'EUR',
      fromParticipantId: BRUNO,
      toParticipantId: ANA,
      amountMinor: 3000,
      date: today(),
      note: null,
    });
    dialogGone();
    expect(screen.getByText('Payment recorded')).toBeTruthy();
    expect(readPending(client, 'user-1', 't1', 'settlement')).toBeNull();
    expect(screen.getByText('Bruno paid Ana (you)')).toBeTruthy();
    expect(screen.getByText('Is owed €30.00')).toBeTruthy();
  });

  it('records a part of it, and the whole group ends settled with the history kept', async () => {
    // Bruno first: Carla's suggested payment follows.
    await open();
    await press(fromSuggestion);
    await type('Amount (EUR)', '10');
    expect(dialog().getByText('Bruno: Owes €20.00')).toBeTruthy();
    await record();
    expect(screen.getByText('Sent €10.00 · Received €0.00')).toBeTruthy();

    await press(fromSuggestion);
    expect(amount().props.value).toBe('20.00');
    await record();
    await press(/^Record payment: Carla pays Ana/);
    await record();

    expect(screen.getByText('Everyone is settled up.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Record payment:/ })).toBeNull();
    expect(screen.getAllByText(/ paid Ana \(you\)$/)).toHaveLength(3);
  });

  it('warns about more than suggested, shows the balances reversing and still records it', async () => {
    await open();
    await press(fromSuggestion);
    await type('Amount (EUR)', '40');

    expect(screen.getByText(/This is more than the €30\.00 suggested\./)).toBeTruthy();
    expect(dialog().getByText('Bruno: Is owed €10.00')).toBeTruthy();
    expect(off('Record payment')).toBe(false);
    await record();
    expect(createMock.mock.calls[0][1].amountMinor).toBe(4000);
  });
});

describe('the general form', () => {
  it('starts with you paying nobody in particular, and nobody can pay themselves', async () => {
    await open();
    await press('Record payment');

    expect(checked('Paid by', /Ana \(you\)/)).toBe(true);
    expect(amount().props.value).toBe('');
    expect(queryChoice('Paid to', /Ana/)).toBeNull();
    await choose('Paid to', /Carla/);
    await choose('Paid by', /Carla/);
    expect(queryChoice('Paid to', /Carla/)).toBeNull();

    await record();
    expect(screen.getByText('Choose who was paid.')).toBeTruthy();
    expect(screen.getByText('Enter an amount.')).toBeTruthy();
    expect(createMock).not.toHaveBeenCalled();

    await choose('Paid to', /Bruno/);
    await type('Amount (EUR)', '1.005');
    await record();
    expect(screen.getByText('Use at most 2 decimal places.')).toBeTruthy();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('warns about the same payment already there, without preventing it', async () => {
    history = [settlement({ date: today(), note: 'cash' })];
    await open();
    await press('Record payment');
    await choose('Paid by', /Bruno/);
    await choose('Paid to', /Ana/);
    await type('Amount (EUR)', '10');

    expect(screen.getByText(/already recorded on .+\. Record it again only if/)).toBeTruthy();
    await pressInDialog('Record anyway');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][1].confirmedSimilarIds).toEqual(['s1']);
    dialogGone();
  });

  it('offers a former member only while their balance is open', async () => {
    people = everybody();
    people[1] = { ...people[1], currentMember: false };
    people.push(person('d', 'user-4', 'Dora', { currentMember: false }));
    await open();

    expect(screen.getAllByText('Former member').length).toBeGreaterThan(0);
    await press('Record payment');
    expect(choice('Paid by', /Bruno \(former member\)/)).toBeTruthy();
    expect(queryChoice('Paid by', /Dora/)).toBeNull();
  });

  it('keeps what was typed after a refusal and uses a new key for the next attempt', async () => {
    createMock.mockRejectedValueOnce(http(409, 'participant_not_eligible'));
    await open();
    await press(fromSuggestion);
    await record();

    expect(screen.getByText(/can’t be part of this payment any more/)).toBeTruthy();
    expect(amount().props.value).toBe('30.00');
    await record();
    expect(createMock.mock.calls.map((call) => call[1].clientKey)).toEqual(['key-1', 'key-2']);
  });

  it('keeps the amount through a change of currency and asks before using the new one', async () => {
    let currency = 'EUR';
    (getFinance as jest.Mock).mockImplementation(async () =>
      summaryOf([expense()], {
        people,
        settlements: history,
        over: { currency: currency as 'EUR' },
      }),
    );
    createMock.mockImplementationOnce(async () => {
      currency = 'USD';
      throw http(409, 'currency_changed');
    });
    await open();
    await press(fromSuggestion);
    await record();

    expect(screen.getByText(/currency is now USD\. The amount here is in EUR/)).toBeTruthy();
    expect(off('Record payment')).toBe(true);
    await record();
    expect(createMock).toHaveBeenCalledTimes(1);

    await pressInDialog('Switch to USD and check the amount');
    expect(screen.getByLabelText('Amount (USD)').props.value).toBe('30.00');
    await record();
    expect(createMock.mock.calls[1][1]).toMatchObject({ currency: 'USD', clientKey: 'key-2' });
  });

  it('asks before discarding what was typed', async () => {
    await open();
    await press('Record payment');
    await type('Amount (EUR)', '7');
    await pressInDialog('Cancel');
    expect(screen.getByText('Discard this payment record?')).toBeTruthy();
    expect(amount().props.value).toBe('7');
  });

  it('says the trip is gone when the write finds it so', async () => {
    createMock.mockImplementationOnce(async () => {
      gone = true;
      throw new ApiError('http', 404, 'x', { detail: 'Trip not found.' });
    });
    await open();
    await press(fromSuggestion);
    await record();

    expect(dialog().getByText('Trip not found')).toBeTruthy();
    // Kept: it can be settled if access comes back.
    expect(readPending(client, 'user-1', 't1', 'settlement')?.state).toBe('unknown');
  });
});

describe('an ordinary member', () => {
  beforeEach(() => {
    mockUserId = 'user-2';
    (getTrip as jest.Mock).mockResolvedValue({ ...trip, role: 'MEMBER' });
    history = [
      settlement({
        id: 'other',
        fromParticipantId: CARLA,
        toParticipantId: ANA,
        createdByUserId: 'user-1',
      }),
    ];
  });

  it('may delete what they recorded, though they neither paid nor received it', async () => {
    history = [settlement({ id: 'mine', fromParticipantId: CARLA, toParticipantId: ANA })];
    await open();
    expect(screen.getByRole('button', { name: /^Actions for payment/ })).toBeTruthy();
  });

  it('records and deletes only what is theirs', async () => {
    await open();

    expect(screen.getByText('Carla pays Ana')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Record payment: Carla/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Record payment: Bruno/ })).toBeTruthy();
    expect(screen.getByText('Carla paid Ana')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Actions for payment/ })).toBeNull();

    await press('Record payment');
    await choose('Paid by', /Carla/);
    await choose('Paid to', /^Ana$/);
    await type('Amount (EUR)', '1');
    expect(screen.getByText('You can only record a payment you made or received.')).toBeTruthy();
    expect(off('Record payment')).toBe(true);
    await record();
    expect(createMock).not.toHaveBeenCalled();

    await choose('Paid to', /Bruno/);
    await record();
    expect(createMock).toHaveBeenCalledTimes(1);
  });
});

describe('an unclear answer', () => {
  it('keeps the exact submission, offers only to send it again and records once', async () => {
    createMock.mockRejectedValueOnce(net());
    await open();
    await press(fromSuggestion);
    await record();

    expect(screen.getByText(/couldn't confirm whether this payment was recorded/)).toBeTruthy();
    expect(amount().props.editable).toBe(false);
    const sent = createMock.mock.calls[0][1];
    expect(readPending(client, 'user-1', 't1', 'settlement')?.input).toEqual(sent);
    // Its own entry: no expense is waiting.
    expect(readPending(client, 'user-1', 't1')).toBeNull();
    expect(createMock).toHaveBeenCalledTimes(1);

    // The footer's, after the one at the top.
    await fireEvent.press(dialog().getAllByRole('button', { name: 'Close' }).at(-1)!);
    await flush();
    expect(screen.getByText('A payment you sent may not have been recorded.')).toBeTruthy();
    await press('Review payment');
    expect(amount().props.value).toBe('30.00');

    await pressInDialog('Send again');
    expect(createMock.mock.calls[1][1]).toEqual(sent);
    dialogGone();
    expect(screen.queryByText('A payment you sent may not have been recorded.')).toBeNull();
  });

  it('unlocks the form when sending again is clearly refused, and uses a new key', async () => {
    createMock
      .mockRejectedValueOnce(net())
      .mockRejectedValueOnce(http(409, 'participant_not_eligible'));
    await open();
    await press(fromSuggestion);
    await record();
    await pressInDialog('Send again');

    expect(readPending(client, 'user-1', 't1', 'settlement')).toBeNull();
    expect(amount().props.editable).toBe(true);
    expect(screen.getByText(/can’t be part of this payment/)).toBeTruthy();
    await record();
    expect(createMock.mock.calls.map((call) => call[1].clientKey)).toEqual([
      'key-1',
      'key-1',
      'key-2',
    ]);
  });

  it('does not take a similar record for proof, and says when it had been deleted', async () => {
    createMock.mockImplementationOnce(async (_t, input) => {
      history = [settlement({ amountMinor: input.amountMinor, date: input.date })];
      throw net();
    });
    await open();
    await press(fromSuggestion);
    await record();
    expect(inDialog('Send again')).toBeTruthy();
    expect(readPending(client, 'user-1', 't1', 'settlement')?.state).toBe('unknown');

    createMock.mockRejectedValueOnce(http(404, 'settlement_not_found'));
    await pressInDialog('Send again');
    dialogGone();
    expect(screen.getByText(/had been recorded and was then deleted/)).toBeTruthy();
    expect(readPending(client, 'user-1', 't1', 'settlement')).toBeNull();
    // The trip is still there.
    expect(screen.getByText('Payment history')).toBeTruthy();
  });

  it('is not shown to another account, and an expense waiting stays its own', async () => {
    const waiting = {
      input: {
        clientKey: 'e-key',
        currency: 'EUR' as const,
        description: 'Taxi',
        category: 'OTHER' as const,
        amountMinor: 1,
        date: '2099-03-12',
        payerParticipantId: ANA,
        splitMethod: 'EQUAL' as const,
        shares: [{ participantId: ANA }],
        notes: null,
      },
      state: 'unknown' as const,
    };
    writePending(client, 'user-1', 't1', waiting);
    createMock.mockRejectedValueOnce(net());
    await open();
    await press(fromSuggestion);
    await record();
    expect(readPending(client, 'user-1', 't1')).toEqual(waiting);
    expect(readPending(client, 'user-1', 't1', 'settlement')?.input.clientKey).toBe('key-1');

    await switchUser('user-2');
    await flush();
    expect(readPending(client, 'user-2', 't1', 'settlement')).toBeNull();
    expect(screen.queryByText(/couldn't confirm whether this payment/)).toBeNull();
  });
});

it('leaves spending and the budget as they were when a payment is recorded or deleted', async () => {
  (getFinance as jest.Mock).mockImplementation(async (_t, _s, user: string) =>
    summaryOf([expense()], {
      me: user,
      people,
      settlements: history,
      over: { budgetMinor: 10000 },
    }),
  );
  const spending = async () => {
    await fireEvent.press(screen.getByRole('radio', { name: 'Statistics' }));
    await flush();
    expect(screen.getByText('90% used · €10.00 left')).toBeTruthy();
    expect(screen.getByText('Everything the group spent: €90.00.')).toBeTruthy();
    const people = within(screen.getByLabelText('Spending by participant'));
    expect(people.getAllByText('€30.00')).toHaveLength(3);
    await fireEvent.press(screen.getByRole('radio', { name: 'Balances' }));
    await flush();
  };
  await open();
  await spending();
  await press(fromSuggestion);
  await record();
  expect(history).toHaveLength(1);
  await spending();

  await press(/^Actions for payment/);
  await fireEvent.press(screen.getByLabelText('Delete payment'));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  await flush();
  await fireEvent.press(
    within(screen.getByTestId('alert-dialog')).getByRole('button', { name: 'Delete payment' }),
  );
  await flush();
  expect(history).toHaveLength(0);
  await spending();
});

describe('history and deletion', () => {
  beforeEach(() => {
    history = [settlement({ id: 's1', amountMinor: 1000, note: 'cash at the door' })];
  });

  const menuDelete = async () => {
    await press(/^Actions for payment of €10\.00/);
    await fireEvent.press(screen.getByLabelText('Delete payment'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    await flush();
  };
  const answer = async (name: string) => {
    await fireEvent.press(within(screen.getByTestId('alert-dialog')).getByRole('button', { name }));
    await flush();
  };

  it('lists it apart from the expenses and shows its note in the details', async () => {
    await open();
    expect(screen.getByText('Bruno paid Ana (you)')).toBeTruthy();
    expect(screen.queryByText('Dinner')).toBeNull();
    await press(/^Bruno paid Ana \(you\), €10\.00, .*has a note$/);
    expect(dialog().getByText('cash at the door')).toBeTruthy();
    expect(dialog().queryByRole('button', { name: /Edit/ })).toBeNull();

    await pressInDialog('Done');
    await fireEvent.press(screen.getByRole('radio', { name: 'Expenses' }));
    expect(screen.getByText('Dinner')).toBeTruthy();
    expect(screen.queryByText(/paid Ana/)).toBeNull();
  });

  it('asks first, then deletes and reads the balances again', async () => {
    await open();
    expect(screen.getByText('Is owed €50.00')).toBeTruthy();
    await menuDelete();
    expect(screen.getByText(/Outstanding balances will be recalculated/)).toBeTruthy();
    await answer('Keep payment');
    expect(deleteMock).not.toHaveBeenCalled();

    await menuDelete();
    await answer('Delete payment');
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('No payments recorded yet.')).toBeTruthy();
    expect(screen.getByText('Is owed €60.00')).toBeTruthy();
  });

  it('settles an unclear deletion by reading, never by deleting again', async () => {
    deleteMock.mockRejectedValueOnce(net());
    await open();
    await menuDelete();
    await answer('Delete payment');
    expect(screen.getByText(/payment record is still there/)).toBeTruthy();

    deleteMock.mockImplementationOnce(async () => {
      history = [];
      throw net();
    });
    await menuDelete();
    await answer('Delete payment');
    expect(deleteMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText('No payments recorded yet.')).toBeTruthy();
    expect(screen.getByText('Payment record deleted')).toBeTruthy();
    expect(screen.queryByText(/payment record is still there/)).toBeNull();
    expect(screen.queryByText(/couldn't confirm whether the payment record/)).toBeNull();
  });

  it('says it cannot tell when the read afterwards fails too', async () => {
    deleteMock.mockImplementationOnce(async () => {
      historyMock.mockRejectedValue(net());
      throw net();
    });
    await open();
    await menuDelete();
    await answer('Delete payment');
    expect(screen.getByText(/couldn't confirm whether the payment record/)).toBeTruthy();
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('says a refusal is about deleting, also after the tab was left meanwhile', async () => {
    let refuse!: (error: unknown) => void;
    deleteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
    await open();
    await menuDelete();
    await answer('Delete payment');
    await fireEvent.press(screen.getByRole('radio', { name: 'Expenses' }));
    await act(async () => refuse(http(403)));
    await flush();
    expect(screen.getByText(/Only the trip owner, whoever recorded it/)).toBeTruthy();
    expect(screen.queryByText(/only record a payment/)).toBeNull();
  });

  it('is deleted from its details too, which then close', async () => {
    await open();
    await press(/^Bruno paid Ana/);
    await pressInDialog('Delete payment');
    await answer('Delete payment');
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(deleteMock.mock.calls[0][1]).toBe('s1');
    dialogGone();
    expect(screen.getByText('No payments recorded yet.')).toBeTruthy();
  });

  it('offers no deletion in the details of a record the server does not allow it on', async () => {
    historyMock.mockImplementation(async () => [{ ...history[0], canDelete: false }]);
    await open();
    await press(/^Bruno paid Ana/);
    expect(dialog().getByText('Payment date')).toBeTruthy();
    expect(dialog().queryByRole('button', { name: 'Delete payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions for payment/ })).toBeNull();
  });

  it('treats an already deleted record as deleted, not as a lost trip', async () => {
    deleteMock.mockImplementationOnce(async () => {
      history = [];
      throw http(404, 'settlement_not_found');
    });
    await open();
    await menuDelete();
    await answer('Delete payment');
    expect(screen.getByText('Payment history')).toBeTruthy();
    expect(screen.getByText('No payments recorded yet.')).toBeTruthy();
    expect(screen.getByText('Payment record deleted')).toBeTruthy();
    expect(screen.queryByText(/is no longer there/)).toBeNull();
  });

  it('says when a record opened by address is not there', async () => {
    await open('/trips/t1/payments/nope');
    expect(dialog().getByText('Payment not found')).toBeTruthy();
  });

  it('says that the figures disagree when the history is of another moment', async () => {
    historyMock.mockImplementation(async () => []);
    await open();
    expect(screen.getByText(/These figures may not agree yet/)).toBeTruthy();
    // Read again once, and no further by itself.
    expect(historyMock).toHaveBeenCalledTimes(2);
    await press(fromSuggestion);
    expect(amount().props.value).not.toBe('');
    expect(dialog().queryByText(/After this payment/)).toBeNull();
  });
});

describe('staying put while a write is on its way', () => {
  /** A write that answers only when told to. */
  const held = (mock: jest.Mock, after: () => void = () => {}) => {
    let done!: () => void;
    mock.mockImplementationOnce(
      () =>
        new Promise<unknown>((resolve) => {
          done = () => {
            after();
            resolve(settlement({ id: 'new' }));
          };
        }),
    );
    return () =>
      act(async () => {
        done();
      });
  };

  it('cannot be closed or left by Back while a payment is saved', async () => {
    const finishSaving = held(createMock);
    await open();
    await press(fromSuggestion);
    await record();

    for (const button of dialog().getAllByRole('button', { name: /^(Close|Cancel)$/ })) {
      await fireEvent.press(button);
    }
    await act(async () => router.back());
    await flush();
    expect(amount().props.value).toBe('30.00');
    expect(screen.queryByText('Discard this payment record?')).toBeNull();

    await finishSaving();
    await flush();
    dialogGone();
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('cannot be left by Back while a record is deleted from its details', async () => {
    history = [settlement({ note: 'cash' })];
    const finishDeleting = held(deleteMock, () => (history = []));
    await open();
    await press(/^Bruno paid Ana/);
    await pressInDialog('Delete payment');
    await fireEvent.press(
      within(screen.getByTestId('alert-dialog')).getByRole('button', { name: 'Delete payment' }),
    );
    await flush();

    await act(async () => router.back());
    await flush();
    for (const button of dialog().getAllByRole('button', { name: 'Close' })) {
      await fireEvent.press(button);
    }
    await flush();
    expect(screen.getByTestId('modal-dialog')).toBeTruthy();

    await finishDeleting();
    await flush();
    dialogGone();
    expect(screen.getByText('No payments recorded yet.')).toBeTruthy();
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });
});

describe('an earlier submission known only by its note', () => {
  const scope = { userId: 'user-1', tripId: 't1', kind: 'settlement' as const };
  const noted = () => markerStorage.add(scope, { clientKey: 'before-reload', createdAt: 1 });

  it('is offered for checking, blocks a replacement and is never settled by itself', async () => {
    await noted();
    await open();
    expect(screen.getByText(/A payment sent from this device has no known result/)).toBeTruthy();
    await press('Record payment');
    expect(dialog().getByText(/permanently cancelled/)).toBeTruthy();
    expect(inDialog('Record payment').props.accessibilityState.disabled).toBe(true);
    expect(cancelCreation).not.toHaveBeenCalled();

    await pressInDialog('Check what happened');
    expect(cancelCreation).toHaveBeenCalledWith('t1', 'settlement', 'before-reload', 'user-1');
    expect(dialog().queryByText(/no known result/)).toBeNull();
    expect(await markerStorage.list(scope)).toEqual([]);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('can be passed over once it is at capacity, to check a newer one', async () => {
    await noted();
    await markerStorage.add(scope, { clientKey: 'newer', createdAt: 2 });
    (cancelCreation as jest.Mock).mockRejectedValueOnce(refusal(409, 'cancellation_limit_reached'));
    await open();
    await press('Check what happened');
    expect(screen.getByText(/reached your limit of discarded submissions/)).toBeTruthy();

    await press('Check what happened');
    expect((cancelCreation as jest.Mock).mock.calls.map((call) => call[2])).toEqual([
      'before-reload',
      'newer',
    ]);
    // Never forgotten silently.
    expect((await markerStorage.list(scope)).map((m) => m.clientKey)).toEqual(['before-reload']);
  });

  it('is not shown to another account', async () => {
    await noted();
    mockUserId = 'user-2';
    await open();
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeTruthy();
    expect(screen.queryByText(/no known result/)).toBeNull();
    expect(await markerStorage.list(scope)).toHaveLength(1);
  });
});

/** Past the moment in which a button that just appeared or changed ignores presses. */
const settle = async () => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(SETTLE_MS);
  });
  await flush();
};
/** Confirms the second payment once the button listens, then waits for the primary one. */
const confirmSecond = async () => {
  await settle();
  await press(CONFIRM_SECOND_LABEL);
  await settle();
};

describe('a similar payment recorded by the other person meanwhile', () => {
  it('is refused, shown from a new read, and recorded only on a second, explicit press', async () => {
    await open();
    await press(fromSuggestion);
    // Recorded elsewhere after this dialog read the history.
    history = [settlement({ id: 'theirs', amountMinor: 3000, date: today() })];
    await record();

    expect(screen.getByText(/A similar payment is already recorded/)).toBeTruthy();
    expect(screen.getByText(/is already recorded on /)).toBeTruthy();
    expect(createMock).toHaveBeenCalledTimes(1);

    // It arrived by itself: a press already on its way to the primary button confirms nothing.
    await record();
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Record anyway' })).toBeNull();
    await confirmSecond();
    expect(createMock).toHaveBeenCalledTimes(1);

    await pressInDialog('Record anyway');
    expect(createMock.mock.calls[1][1].confirmedSimilarIds).toEqual(['theirs']);
    expect(createMock.mock.calls[1][1].clientKey).not.toBe(createMock.mock.calls[0][1].clientKey);
    expect(history).toHaveLength(2);
    dialogGone();
  });
});

describe('a similar payment arriving while the form is filled in', () => {
  const arrive = async () => {
    history = [settlement({ id: 'theirs', amountMinor: 3000, date: today() })];
    await act(async () => {
      await client.invalidateQueries();
    });
    await flush();
  };

  it('has to be confirmed on its own before anything can be recorded', async () => {
    await open();
    await press(fromSuggestion);
    await arrive();

    expect(screen.getByText(/is already recorded on /)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record anyway' })).toBeNull();
    expect(off('Record payment')).toBe(true);
    await record();
    expect(createMock).not.toHaveBeenCalled();

    // A press that was already on its way when the notice appeared does nothing.
    expect(off(CONFIRM_SECOND_LABEL)).toBe(true);
    await press(CONFIRM_SECOND_LABEL);
    expect(screen.queryByRole('button', { name: 'Record anyway' })).toBeNull();
    await settle();
    await press(CONFIRM_SECOND_LABEL);
    expect(createMock).not.toHaveBeenCalled();
    // Nor does a second press of a double one.
    expect(off('Record anyway')).toBe(true);
    await pressInDialog('Record anyway');
    expect(createMock).not.toHaveBeenCalled();
    await settle();
    await pressInDialog('Record anyway');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][1].confirmedSimilarIds).toEqual(['theirs']);
  });

  it('says why beside the buttons on a short window, and is confirmed from the body', async () => {
    const before = Dimensions.get('window');
    Dimensions.set({ window: { ...before, width: 740, height: 400 } });
    try {
      await open();
      await press(fromSuggestion);
      await arrive();

      expect(screen.getByText(SHORT_SCREEN_HINT)).toBeTruthy();
      expect(screen.getAllByRole('button', { name: CONFIRM_SECOND_LABEL })).toHaveLength(1);
      await confirmSecond();
      expect(screen.queryByText(SHORT_SCREEN_HINT)).toBeNull();
      await pressInDialog('Record anyway');
      expect(createMock).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        Dimensions.set({ window: before });
      });
    }
  });

  it('is not confirmed by sending an unsettled payment again', async () => {
    await open();
    await press(fromSuggestion);
    createMock.mockRejectedValueOnce(new ApiError('network', 0, 'offline'));
    await record();
    await arrive();
    await pressInDialog('Send again');

    // Refused for the one that arrived: it still has to be confirmed on its own.
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/A similar payment is already recorded/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record anyway' })).toBeNull();
    expect(off('Record payment')).toBe(true);
    await confirmSecond();
    expect(inDialog('Record anyway')).toBeTruthy();
    expect(createMock).toHaveBeenCalledTimes(2);
  });

  it('needs no separate confirmation once the user changes what is recorded themselves', async () => {
    await open();
    await press(fromSuggestion);
    await arrive();
    await type('Amount (EUR)', '31');
    await type('Amount (EUR)', '30');

    expect(screen.queryByRole('button', { name: CONFIRM_SECOND_LABEL })).toBeNull();
    expect(inDialog('Record anyway')).toBeTruthy();
  });
});

describe('the people of the form', () => {
  it('are prepared when it opens, once', async () => {
    await open();
    expect(prepareParticipants).not.toHaveBeenCalled();
    await press('Record payment');
    expect(prepareParticipants).toHaveBeenCalledTimes(1);
  });

  it('are asked for the account signed in, and nothing typed carries over', async () => {
    await open('/trips/t1/payments/new');
    await type('Amount (EUR)', '7');
    await switchUser('user-2');
    await flush();
    expect(amount().props.value).toBe('');
    expect(checked('Paid by', /Bruno \(you\)/)).toBe(true);
    expect((prepareParticipants as jest.Mock).mock.calls.at(-1)![1]).toBe('user-2');
  });

  it('use nothing of the previous account’s history', async () => {
    history = [settlement()];
    await open();
    expect(screen.getByText('Bruno paid Ana (you)')).toBeTruthy();
    historyMock.mockImplementation(() => new Promise(() => {}));
    await switchUser('user-2');
    await flush();
    expect(screen.queryByText(/paid Ana/)).toBeNull();
    expect(screen.getByText('Loading expenses')).toBeTruthy();
  });
});
