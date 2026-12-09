/**
 * The expenses section and its dialogs, with the real router, trip page and caches. Only the
 * network (api/*), the session and the tab navigator (a plain Slot) are stand-ins.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import { ApiError } from '@/api/client';
import {
  cancelCreation,
  changeFinanceSettings,
  createExpense,
  deleteExpense,
  getExpenses,
  getFinance,
  getSettlements,
  prepareParticipants,
  updateExpense,
  type CreateExpenseInput,
  type ExpenseDto,
  type FinancePersonDto,
  type FinanceSummaryDto,
  type SettingsValues,
} from '@/api/finance';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import TripExpenseDetails from '@/app/(tabs)/trips/[id]/expenses/[expenseId]';
import TripExpenseEdit from '@/app/(tabs)/trips/[id]/expenses/edit/[expenseId]';
import TripExpenseNew from '@/app/(tabs)/trips/[id]/expenses/new';
import TripBudget from '@/app/(tabs)/trips/[id]/budget';
import TripCurrency from '@/app/(tabs)/trips/[id]/currency';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import { unstable_settings } from '@/app/_layout';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { financeKeys, readPending } from './financeCache';
import { markerStorage } from './markerStorage';
import { checkExpected, creationLedger } from './testServer';
import { ANA, BRUNO, CARLA, expense, person, settlement, summaryOf } from './testFixtures';
import { currentSection, openSection } from '@/features/trips/sectionNav.testkit';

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
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(async () => []),
  listInvitations: jest.fn(async () => []),
  leaveTrip: jest.fn(),
}));
jest.mock('@/api/finance', () => ({
  ...jest.requireActual('@/api/finance'),
  getFinance: jest.fn(),
  getExpenses: jest.fn(),
  getSettlements: jest.fn(),
  prepareParticipants: jest.fn(),
  createExpense: jest.fn(),
  updateExpense: jest.fn(),
  deleteExpense: jest.fn(),
  changeFinanceSettings: jest.fn(),
  cancelCreation: jest.fn(),
}));

const financeMock = getFinance as jest.Mock;
const listMock = getExpenses as jest.Mock;
const prepareMock = prepareParticipants as jest.Mock;
let ledger = creationLedger();
const createMock = createExpense as jest.Mock;
const updateMock = updateExpense as jest.Mock;
const deleteMock = deleteExpense as jest.Mock;
const settingsMock = changeFinanceSettings as jest.Mock;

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

/** What the server holds: every read comes from here. */
let server: ExpenseDto[] = [];
let people = everybody();
let settings: Partial<FinanceSummaryDto> = {};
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
  '(tabs)/trips/[id]/expenses/new': TripExpenseNew,
  '(tabs)/trips/[id]/expenses/[expenseId]': TripExpenseDetails,
  '(tabs)/trips/[id]/expenses/edit/[expenseId]': TripExpenseEdit,
  '(tabs)/trips/[id]/currency': TripCurrency,
  '(tabs)/trips/[id]/budget': TripBudget,
};

beforeEach(() => {
  [financeMock, listMock, prepareMock, createMock, updateMock, deleteMock, settingsMock].forEach(
    (m) => m.mockReset(),
  );
  (listTrips as jest.Mock).mockResolvedValue([]);
  (getTrip as jest.Mock).mockResolvedValue(trip);
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  mockUserId = 'user-1';
  mockKeys = 0;
  server = [expense()];
  people = everybody();
  settings = {};
  gone = false;
  const check = () => {
    if (gone) throw new ApiError('http', 404, 'x', { detail: 'Trip not found.' });
  };
  financeMock.mockImplementation(async (_t, _s, user: string) => {
    check();
    return summaryOf(server, { me: user, people, over: settings });
  });
  listMock.mockImplementation(async () => {
    check();
    return server;
  });
  (getSettlements as jest.Mock).mockImplementation(async () => []);
  prepareMock.mockImplementation(async () =>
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
  (cancelCreation as jest.Mock)
    .mockReset()
    .mockImplementation(async (_t, kind, key: string) =>
      ledger.cancel(kind, key, (id) => server.some((e) => e.id === id)),
    );
  const record = (input: CreateExpenseInput) => {
    const made = expense({
      id: `e${server.length + 1}`,
      description: input.description,
      amountMinor: input.amountMinor,
      payerParticipantId: input.payerParticipantId,
      shares: input.shares.map((s: { participantId: string }, i: number) => ({
        participantId: s.participantId,
        amountMinor:
          Math.floor(input.amountMinor / input.shares.length) +
          (i < input.amountMinor % input.shares.length ? 1 : 0),
      })),
    });
    server = [...server, made];
    return made;
  };
  createMock.mockImplementation(async (_t, input: CreateExpenseInput) =>
    ledger.create(
      'expense',
      input,
      (id) => server.find((e) => e.id === id),
      () => record(input),
    ),
  );
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

/** Starts over in one test: nothing mounted and nothing cached. */
const fresh = async () => {
  await cleanup();
  clearQueryClient(client);
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
};

const SECTION = '/trips/t1?section=expenses';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const query = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.press(button(name));
const type = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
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
/** On iOS a menu's action runs once the menu is gone, or after a while. */
const menuDelete = async () => {
  await press('Actions for Dinner');
  await fireEvent.press(screen.getByLabelText('Delete expense'));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  await flush();
};
const dialog = () => within(screen.getByTestId('modal-dialog'));
const inDialog = (name: string | RegExp) => dialog().getByRole('button', { name });
const confirm = (name: string) =>
  fireEvent.press(within(screen.getByTestId('alert-dialog')).getByRole('button', { name }));
const checkbox = (name: RegExp) => screen.getByRole('checkbox', { name });
const off = (name: string | RegExp) => inDialog(name).props.accessibilityState.disabled === true;
const closed = () => waitFor(() => expect(screen.queryByTestId('modal-dialog')).toBeNull());

async function openNew() {
  await open();
  await press('Add expense');
  await screen.findByLabelText('Description');
}
async function fill(description = 'Taxi', amount = '10') {
  await type('Description', description);
  await type('Amount (EUR)', amount);
}
async function save(name = 'Save expense') {
  await fireEvent.press(inDialog(name));
  await flush();
}

describe('the section', () => {
  it('is a trip section of its own, with the figures in words and the list by date', async () => {
    await open();

    expect(currentSection()).toBe('Expenses');
    expect(screen.getByRole('header', { name: 'Trip expenses' })).toBeTruthy();
    expect(screen.getByText('You’re owed €60.00')).toBeTruthy();
    expect(screen.getByText('€30.00')).toBeTruthy();
    expect(button('Dinner, €90.00, Paid by Ana (you), Your share €30.00')).toBeTruthy();
    expect(screen.getByText('Currency: EUR. Fixed since the first expense.')).toBeTruthy();
    expect(query('Change currency')).toBeNull();
    expect(prepareMock).not.toHaveBeenCalled();
  });

  it('says what the viewer owes, and that a share may be none of theirs', async () => {
    server = [expense({ amountMinor: 100, shares: [{ participantId: BRUNO, amountMinor: 100 }] })];
    mockUserId = 'user-2';
    await open();
    expect(screen.getByText('You owe €1.00')).toBeTruthy();

    await fresh();
    // An expense Bruno has no part in.
    server = [expense({ amountMinor: 100, shares: [{ participantId: CARLA, amountMinor: 100 }] })];
    await open();
    expect(screen.getByText('You’re settled up')).toBeTruthy();
    expect(button(/Not shared with you/)).toBeTruthy();
  });

  it('shows balances and suggestions, keeping the choice in its own address parameter', async () => {
    people = [...everybody(), person(null, 'user-4', 'Dora')];
    people[2] = { ...people[2], currentMember: false };
    await open();

    await fireEvent.press(screen.getByRole('radio', { name: 'Balances' }));

    expect(screen).toHavePathnameWithParams('/trips/t1?section=expenses&tab=balances');
    expect(screen.getByText('Former member')).toBeTruthy();
    expect(screen.getByText('Dora')).toBeTruthy();
    expect(screen.getByText('Is owed €60.00')).toBeTruthy();
    expect(screen.getByText('Bruno pays Ana (you)')).toBeTruthy();
    expect(screen.getByText(/Nothing is paid from here/)).toBeTruthy();
    // Recording is offered; nothing offers to pay.
    expect(query(/Settle up|^Pay/)).toBeNull();
    expect(screen.getByText('No payments recorded yet.')).toBeTruthy();

    await openSection('Overview');
    await openSection('Expenses');
    expect(screen).toHavePathnameWithParams('/trips/t1?section=expenses&tab=balances');
    expect(router.canGoBack()).toBe(false);
  });

  it('opens straight on the balances from the address', async () => {
    await open(`${SECTION}&tab=balances`);
    expect(screen.getByRole('radio', { name: 'Balances', checked: true })).toBeTruthy();
  });

  describe("a trip of only the viewer's own money", () => {
    const own = () => [
      expense({ amountMinor: 9000, shares: [{ participantId: ANA, amountMinor: 9000 }] }),
    ];

    it('shows the total once, without the balance, paid, share or the Balances tab', async () => {
      people = [person(ANA, 'user-1', 'Ana')];
      server = own();
      await open();
      expect(screen.getAllByText('€90.00').length).toBeGreaterThan(0);
      expect(screen.getByText('Total spent')).toBeTruthy();
      expect(screen.getByText('1 expense')).toBeTruthy();
      expect(screen.queryByText('You paid')).toBeNull();
      expect(screen.queryByText('Your share')).toBeNull();
      expect(screen.queryByText(/settled up/)).toBeNull();
      // The row says only what and how much: the payer and the share would repeat the amount.
      expect(screen.queryByText(/^Paid by/)).toBeNull();
      expect(screen.queryByText(/^Your share/)).toBeNull();
      expect(button(/^[^,]+, €90\.00$/)).toBeTruthy();
      expect(query(/Paid by|Your share/)).toBeNull();
      expect(screen.queryByRole('radio', { name: 'Balances' })).toBeNull();
      expect(screen.getByRole('radio', { name: 'Statistics' })).toBeTruthy();
    });

    it('still opens the full balances from the address, never redirecting or dropping them', async () => {
      people = [person(ANA, 'user-1', 'Ana')];
      server = own();
      await open(`${SECTION}&tab=balances`);
      expect(screen.getByRole('radio', { name: 'Balances', checked: true })).toBeTruthy();
      expect(screen.getByText('You paid')).toBeTruthy();
      expect(screen.getByText('Your share')).toBeTruthy();
      expect(screen).toHavePathnameWithParams('/trips/t1?section=expenses&tab=balances');
    });

    it('keeps the full view for the visit once the balances were opened', async () => {
      people = [person(ANA, 'user-1', 'Ana')];
      server = own();
      await open(`${SECTION}&tab=balances`);
      await fireEvent.press(screen.getByRole('radio', { name: 'Expenses' }));
      expect(screen.getByText('You paid')).toBeTruthy();
      expect(screen.getByRole('radio', { name: 'Balances' })).toBeTruthy();
    });

    it('keeps the full view when a former member still holds a share', async () => {
      people = [
        person(ANA, 'user-1', 'Ana'),
        person(BRUNO, 'user-2', 'Bruno', { currentMember: false }),
      ];
      server = [
        expense({
          amountMinor: 9000,
          shares: [
            { participantId: ANA, amountMinor: 4500 },
            { participantId: BRUNO, amountMinor: 4500 },
          ],
        }),
      ];
      await open();
      expect(screen.getByText('You paid')).toBeTruthy();
      expect(screen.getByRole('radio', { name: 'Balances' })).toBeTruthy();
    });
  });

  it('explains an empty trip, and keeps the rest of the trip usable when money is unreadable', async () => {
    server = [];
    await open();
    expect(screen.getByText('No expenses yet')).toBeTruthy();

    await fresh();
    financeMock.mockRejectedValue(new ApiError('invalid_response', 0, 'x'));
    await open();
    expect(await screen.findByText('Could not load the expenses')).toBeTruthy();
    await openSection('Overview');
    expect(screen.getByLabelText('Trip summary')).toBeTruthy();
  });

  it('gives controls only where the server says', async () => {
    server = [expense({ canEdit: false, canDelete: false })];
    await open();
    expect(query('Actions for Dinner')).toBeNull();

    await press(/^Dinner/);
    expect(await screen.findByRole('header', { name: 'Dinner' })).toBeTruthy();
    expect(query('Edit expense')).toBeNull();
    expect(query('Delete expense')).toBeNull();
  });

  it('shows every share and the notes, from the list it already has', async () => {
    server = [expense({ notes: 'By the river' })];
    people[1] = { ...people[1], currentMember: false };
    await open();
    await press(/^Dinner/);
    await flush();

    const details = dialog();
    expect(details.getAllByText('€30.00')).toHaveLength(3);
    expect(details.getByText('Bruno (former member)')).toBeTruthy();
    expect(details.getByText('By the river')).toBeTruthy();
  });
});

describe('adding an expense', () => {
  it('prepares once, starts with today, me and everybody, previews and sends an equal split', async () => {
    await openNew();

    expect(prepareMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('radio', { name: 'Ana (you)', checked: true })).toBeTruthy();
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(3);
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    expect(screen.getByDisplayValue(iso)).toBeTruthy();

    await fill('Taxi', '10');
    expect(checkbox(/Ana.*€3\.34/)).toBeTruthy();
    expect(checkbox(/Bruno, €3\.33/)).toBeTruthy();
    await save();
    await closed();

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][1]).toEqual({
      clientKey: 'key-1',
      currency: 'EUR',
      description: 'Taxi',
      category: 'OTHER',
      amountMinor: 1000,
      date: iso,
      payerParticipantId: ANA,
      splitMethod: 'EQUAL',
      shares: [{ participantId: ANA }, { participantId: BRUNO }, { participantId: CARLA }],
      notes: null,
    });
    expect(await screen.findByText('Expense added')).toBeTruthy();
    expect(button(/^Taxi, €10\.00/)).toBeTruthy();
  });

  it('keeps exact amounts through a look at the equal split and saves only an exact sum', async () => {
    await openNew();
    await fill('Taxi', '10');
    await fireEvent.press(screen.getByRole('radio', { name: 'Exact amounts' }));
    await fireEvent.press(checkbox(/Carla/));
    await type('Amount for Ana (you)', '7');
    expect(screen.getByText('€3.00 left to assign.')).toBeTruthy();
    expect(screen.getByText('Assigned €7.00 of €10.00.')).toBeTruthy();
    await type('Amount for Bruno', '4');
    expect(screen.getByText('€1.00 too much.')).toBeTruthy();
    expect(screen.getByText('Assigned €11.00 of €10.00.')).toBeTruthy();
    expect(off('Save expense')).toBe(true);
    await save();
    expect(createMock).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('radio', { name: 'Equally' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Exact amounts' }));
    expect(screen.getByDisplayValue('7')).toBeTruthy();
    expect(screen.getByDisplayValue('4')).toBeTruthy();

    await type('Amount for Bruno', '3,00');
    expect(screen.getByText('All of it is assigned.')).toBeTruthy();
    await save();

    expect(createMock.mock.calls[0][1].shares).toEqual([
      { participantId: ANA, amountMinor: 700 },
      { participantId: BRUNO, amountMinor: 300 },
    ]);
  });

  it('says what is wrong beside the field and sends nothing', async () => {
    await openNew();
    await save();
    expect(screen.getByText('Enter a description.')).toBeTruthy();
    expect(screen.getByText('Enter an amount.')).toBeTruthy();

    await type('Amount (EUR)', '1.005');
    expect(screen.getByText('Use at most 2 decimal places.')).toBeTruthy();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('sends one request for two presses in the same moment', async () => {
    createMock.mockImplementation(() => new Promise(() => {}));
    await openNew();
    await fill();
    const primary = inDialog('Save expense');
    await act(async () => {
      primary.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
      primary.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
    });
    await save();
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('after no answer, offers only the same submission with the same key, also from a new dialog', async () => {
    createMock.mockRejectedValueOnce(net());
    await openNew();
    await fill();
    await save();

    expect(screen.getByText(/couldn't confirm whether this expense was added/)).toBeTruthy();
    expect(screen.getByLabelText('Description').props.editable).toBe(false);
    expect(query('Save expense')).toBeNull();
    expect(createMock).toHaveBeenCalledTimes(1);
    const sent = createMock.mock.calls[0][1];

    // Closed without asking: nothing typed is lost.
    await fireEvent.press(dialog().getAllByRole('button', { name: 'Close' }).at(-1)!);
    await closed();
    expect(screen.getByText('An expense you sent may not have been added.')).toBeTruthy();
    // "Add expense" cannot start a second submission while the first is unsettled.
    await press('Add expense');
    await screen.findByDisplayValue('Taxi');
    expect(screen.getByDisplayValue('10.00')).toBeTruthy();
    prepareMock.mockClear();

    await save('Send again');
    await closed();

    expect(createMock).toHaveBeenCalledTimes(2);
    expect(createMock.mock.calls[1][1]).toEqual(sent);
    expect(prepareMock).not.toHaveBeenCalled();
    expect(screen.queryByText('An expense you sent may not have been added.')).toBeNull();
  });

  it.each<[string, () => void, string]>([
    [
      'was changed since',
      () => createMock.mockResolvedValue(expense({ version: 2 })),
      'This expense had already been added, and has been changed since.',
    ],
    [
      'was deleted',
      () => createMock.mockRejectedValue(http(404, 'expense_not_found')),
      'This expense had been added and was then deleted. It was not added again.',
    ],
  ])('says when the replay finds the expense %s', async (_name, arrange, message) => {
    createMock.mockRejectedValueOnce(net());
    await openNew();
    await fill();
    await save();
    arrange();
    await save('Send again');
    await closed();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(createMock.mock.calls[1][1].clientKey).toBe('key-1');
  });

  it.each([
    [http(409, 'participant_not_eligible'), /can no longer be part of this expense/],
    [http(409, 'expense_limit_reached'), /reached its limit of expenses/],
    [http(409, 'duplicate_key_mismatch'), /already used for a different expense/],
  ])(
    'keeps the input after a clear refusal %#, and a new press is a new key',
    async (error, text) => {
      createMock.mockRejectedValueOnce(error);
      await openNew();
      await fill();
      await save();

      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.getByDisplayValue('Taxi')).toBeTruthy();
      expect(screen.getByLabelText('Description').props.editable).toBe(true);
      await save();
      expect(createMock.mock.calls[1][1].clientKey).toBe('key-2');
    },
  );

  it('names who could not be prepared when the history is full, and uses the others', async () => {
    people = [...everybody(), person(null, 'user-4', 'Dora')];
    prepareMock.mockRejectedValue(http(409, 'participant_limit_reached'));
    await openNew();

    expect(screen.getByText(/some members could not be prepared/)).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /Dora/ })).toBeNull();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('does not open the form without the people, and asks again only when told', async () => {
    prepareMock.mockRejectedValue(net());
    await open();
    await press('Add expense');
    expect(await screen.findByText("Couldn't prepare the people on this trip")).toBeTruthy();
    await flush();
    expect(prepareMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Description')).toBeNull();
  });

  it('never reinterprets typed amounts when the currency changed meanwhile', async () => {
    createMock.mockRejectedValueOnce(http(409, 'currency_changed'));
    server = [];
    await openNew();
    await fill('Taxi', '10');
    settings = { currency: 'JPY', minorUnitDigits: 0 };
    await save();
    await flush();

    expect(
      screen.getByText(/The trip's currency is now JPY. Amounts here are in EUR/),
    ).toBeTruthy();
    expect(off('Save expense')).toBe(true);
    await press('Switch to JPY and check the amounts');
    expect(screen.getByLabelText('Amount (JPY)').props.value).toBe('10');
  });

  it('shows another account none of an unsettled submission', async () => {
    createMock.mockRejectedValue(net());
    await openNew();
    await fill();
    await save();
    await switchUser('user-2');
    await flush();

    // Their own empty form, prepared for them, with nothing locked.
    expect(screen.getByLabelText('Description').props.value).toBe('');
    expect(screen.getByLabelText('Description').props.editable).toBe(true);
    expect(query('Send again')).toBeNull();
    expect(prepareMock.mock.calls.at(-1)![1]).toBe('user-2');
    // (Signing out clears the cache itself: the session provider is a stand-in here.)
    expect(client.getQueryData(financeKeys.pending('user-2', 't1'))).toBeUndefined();
  });

  it('writes nothing for an account that left while its request was unanswered', async () => {
    let fail!: (error: unknown) => void;
    createMock.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    await openNew();
    await fill();
    await save();
    await act(async () => clearQueryClient(client));
    await act(async () => fail(net()));
    await flush();

    expect(client.getQueryData(financeKeys.pending('user-1', 't1'))).toBeUndefined();
  });

  it('keeps the same key and body through a second unanswered attempt', async () => {
    createMock.mockRejectedValue(net());
    await openNew();
    await fill();
    await save();
    await save('Send again');

    expect(createMock).toHaveBeenCalledTimes(2);
    expect(createMock.mock.calls[1][1]).toEqual(createMock.mock.calls[0][1]);
    expect(query('Save expense')).toBeNull();
  });

  it('never says the history is full while sending again, and prepares once a refusal frees it', async () => {
    createMock.mockRejectedValueOnce(net());
    await openNew();
    await fill();
    await save();
    await fireEvent.press(dialog().getAllByRole('button', { name: 'Close' }).at(-1)!);
    await closed();
    // The closed dialog's answers are forgotten on the next turn of the clock.
    await flush();
    await press('Add expense');
    await screen.findByDisplayValue('Taxi');
    prepareMock.mockClear();

    let fail!: (error: unknown) => void;
    createMock.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    await save('Send again');
    expect(screen.queryByText(/history is full/)).toBeNull();
    await act(async () => fail(http(409, 'participant_not_eligible')));
    await flush();

    expect(screen.queryByText(/history is full/)).toBeNull();
    expect(screen.getByLabelText('Description').props.editable).toBe(true);
    expect(prepareMock).toHaveBeenCalledTimes(1);
  });

  it('takes the date from the calendar, and tidies one typed without dashes', async () => {
    await openNew();
    await fill();
    await type('Date', '2027-3-5');
    await fireEvent(screen.getByLabelText('Date'), 'blur');
    expect(screen.getByDisplayValue('2027-03-05')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Open calendar for date' }));
    await fireEvent.press(screen.getByRole('button', { name: /^Wednesday,? 17 March 2027/ }));
    expect(screen.getByDisplayValue('2027-03-17')).toBeTruthy();

    await type('Date', '20270305');
    await save();
    expect(createMock.mock.calls[0][1].date).toBe('2027-03-05');
  });

  it('drops the trip a write finds gone, keeping the submission to settle', async () => {
    createMock.mockRejectedValue(new ApiError('http', 404, 'x', { detail: 'Trip not found.' }));
    await openNew();
    await fill();
    gone = true;
    await save();

    expect(screen.getAllByText('Trip not found').length).toBeGreaterThan(0);
    expect(readPending(client, 'user-1', 't1')?.state).toBe('unknown');
  });

  it('offers to check one noted before a reload, and saves no other until then', async () => {
    const scope = { userId: 'user-1', tripId: 't1', kind: 'expense' as const };
    await markerStorage.add(scope, { clientKey: 'before-reload', createdAt: 1 });
    await open();
    expect(screen.getByText(/An expense sent from this device has no known result/)).toBeTruthy();
    await press('Add expense');
    await screen.findByLabelText('Description');
    await flush();
    expect(off('Save expense')).toBe(true);
    expect(cancelCreation).not.toHaveBeenCalled();

    await fireEvent.press(inDialog('Check what happened'));
    await flush();
    expect(off('Save expense')).toBe(false);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('says that nothing was noted, and when it cannot be discarded', async () => {
    const broken = jest
      .spyOn(markerStorage, 'add')
      .mockRejectedValueOnce(new Error('full'))
      .mockRejectedValueOnce(new Error('full'));
    createMock
      .mockRejectedValueOnce(net())
      .mockRejectedValueOnce(http(409, 'participant_not_eligible'));
    (cancelCreation as jest.Mock).mockRejectedValueOnce(http(409, 'cancellation_limit_reached'));
    await openNew();
    await fill();
    await save();
    expect(screen.getByText(/couldn’t keep a note of it/)).toBeTruthy();

    await save('Send again');
    expect(screen.getByText(/It can’t be discarded/)).toBeTruthy();
    expect(inDialog('Send again')).toBeTruthy();
    broken.mockRestore();
  });

  it('asks again for the people only when told to', async () => {
    prepareMock.mockRejectedValueOnce(net());
    await open();
    await press('Add expense');
    await screen.findByText("Couldn't prepare the people on this trip");
    await press('Try again');
    await screen.findByLabelText('Description');
    expect(prepareMock).toHaveBeenCalledTimes(2);
  });

  it('sends whole yen, with a new key, after the user takes the new currency', async () => {
    createMock.mockRejectedValueOnce(http(409, 'currency_changed'));
    server = [];
    await openNew();
    await fill('Taxi', '10');
    settings = { currency: 'JPY', minorUnitDigits: 0 };
    await save();
    await flush();
    await press('Switch to JPY and check the amounts');
    await save();

    expect(createMock.mock.calls[1][1]).toMatchObject({
      currency: 'JPY',
      amountMinor: 10,
      clientKey: 'key-2',
    });
  });
});

describe('editing and deleting', () => {
  const openEdit = async () => {
    await open();
    await press(/^Dinner/);
    await flush();
    await press('Edit expense');
    await screen.findByLabelText('Description');
  };
  const apply = (over: Partial<ExpenseDto> = {}) => {
    updateMock.mockImplementation(async (_t, id, input) => {
      server = server.map((e) =>
        e.id === id ? { ...e, ...over, description: input.description, version: e.version + 1 } : e,
      );
      return server[0];
    });
  };

  it('sends the whole expense with its version, preparing nobody when everybody is known', async () => {
    apply();
    await openEdit();
    expect(screen.getByDisplayValue('90.00')).toBeTruthy();
    await type('Description', 'Supper');
    await save('Save changes');

    expect(updateMock.mock.calls[0][2]).toMatchObject({
      version: 0,
      description: 'Supper',
      amountMinor: 9000,
      splitMethod: 'EQUAL',
    });
    expect(updateMock.mock.calls[0][2]).not.toHaveProperty('clientKey');
    expect(prepareMock).not.toHaveBeenCalled();
    expect(await screen.findByText('Expense saved')).toBeTruthy();
  });

  it('prepares for an edit only when somebody has no identity, who can then be chosen', async () => {
    const DORA = '00000000-0000-4000-8000-00000000000d';
    people = [...everybody(), person(null, 'user-4', 'Dora')];
    prepareMock.mockImplementation(async () => {
      people = [...everybody(), person(DORA, 'user-4', 'Dora')];
      return people.map((p) => ({
        participantId: p.participantId,
        userId: p.userId,
        displayName: p.displayName,
        role: 'MEMBER',
      }));
    });
    await openEdit();
    await flush();

    expect(prepareMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('checkbox', { name: /Dora/, checked: false })).toBeTruthy();
    apply();
    await fireEvent.press(checkbox(/Dora/));
    await save('Save changes');
    expect(updateMock.mock.calls[0][2].shares).toContainEqual({ participantId: DORA });
  });

  it('on no answer and another version on the server, asks for a look instead of claiming a save', async () => {
    await openEdit();
    await type('Description', 'Supper');
    updateMock.mockImplementationOnce(async () => {
      server = [expense({ description: 'Theirs', version: 3 })];
      throw net();
    });
    await save('Save changes');
    await flush();

    expect(screen.getByText(/Someone else changed this expense/)).toBeTruthy();
    expect(screen.getByDisplayValue('Supper')).toBeTruthy();
    expect(screen.queryByText('Expense saved')).toBeNull();
  });

  it('holds saving while nothing could be read after no answer', async () => {
    await openEdit();
    await type('Description', 'Supper');
    updateMock.mockRejectedValueOnce(net());
    listMock.mockRejectedValue(net());
    await save('Save changes');
    await flush();

    expect(screen.getByText(/couldn't confirm your changes/)).toBeTruthy();
    expect(off('Save changes')).toBe(true);
    expect(button('Reload the expense')).toBeTruthy();
  });

  it('says so when a delete cannot be confirmed either way', async () => {
    deleteMock.mockRejectedValue(net());
    await open();
    listMock.mockRejectedValue(net());
    await menuDelete();
    await confirm('Delete expense');
    await flush();

    expect(screen.getByText(/couldn't confirm whether the expense was deleted/)).toBeTruthy();
    expect(screen.queryByText('Expense deleted')).toBeNull();
  });

  it('cannot be left by Back while deleting, and then leaves only the details', async () => {
    let done!: () => void;
    deleteMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          done = () => {
            server = [];
            resolve();
          };
        }),
    );
    await open();
    await press(/^Dinner/);
    await flush();
    await fireEvent.press(inDialog('Delete expense'));
    await flush();
    await confirm('Delete expense');
    await flush();
    await act(async () => router.back());
    await flush();
    expect(screen.getByTestId('modal-dialog')).toBeTruthy();

    await act(async () => done());
    await closed();
    expect(screen).toHavePathname('/trips/t1');
    expect(screen.getByText('No expenses yet')).toBeTruthy();
  });

  it('lets a former member on it stay, change role or go, and offers no other former member', async () => {
    people[1] = { ...people[1], currentMember: false };
    people.push(
      person('00000000-0000-4000-8000-00000000000d', 'user-4', 'Dora', { currentMember: false }),
    );
    apply();
    await openEdit();

    expect(checkbox(/Bruno, former member/)).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /Dora/ })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Bruno (former member)' })).toBeTruthy();
    // Unticked in the draft, he is still on the saved expense: he can be ticked again.
    await fireEvent.press(checkbox(/Bruno, former member/));
    expect(screen.getByRole('checkbox', { name: /Bruno/, checked: false })).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Bruno (former member)' }));
    await save('Save changes');

    expect(updateMock.mock.calls[0][2]).toMatchObject({
      payerParticipantId: BRUNO,
      shares: [{ participantId: ANA }, { participantId: CARLA }],
    });
  });

  it('on a conflict keeps typed text, takes the rest, and asks about the money as one', async () => {
    await openEdit();
    await type('Description', 'Mine');
    await type('Amount (EUR)', '120');
    updateMock.mockImplementationOnce(async () => {
      server = [
        expense({
          version: 1,
          date: '2099-03-14',
          payerParticipantId: BRUNO,
        }),
      ];
      throw http(409, 'expense_changed');
    });
    await save('Save changes');
    await flush();

    expect(screen.getByDisplayValue('Mine')).toBeTruthy();
    expect(screen.getByDisplayValue('2099-03-14')).toBeTruthy();
    expect(screen.getByDisplayValue('120')).toBeTruthy();
    expect(screen.getByText(/You both changed the amount, payer or split/)).toBeTruthy();
    expect(off('Save changes')).toBe(true);

    await press('Use their amounts');
    expect(screen.getByDisplayValue('90.00')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Bruno', checked: true })).toBeTruthy();
    apply();
    await save('Save changes');
    expect(updateMock.mock.calls[1][2]).toMatchObject({
      version: 1,
      description: 'Mine',
      payerParticipantId: BRUNO,
      amountMinor: 9000,
    });
  });

  it('after no answer, believes only what a read shows', async () => {
    await openEdit();
    await type('Description', 'Supper');
    updateMock.mockRejectedValueOnce(net());
    await save('Save changes');
    await flush();
    expect(
      screen.getByText('Your changes are not on the server. You can save again.'),
    ).toBeTruthy();

    updateMock.mockImplementationOnce(async () => {
      server = [expense({ description: 'Supper', version: 1 })];
      throw net();
    });
    await save('Save changes');
    // Back on the details it was opened from, which show the saved expense.
    expect(await screen.findByText('Expense saved')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Supper' })).toBeTruthy();
    expect(screen.queryByLabelText('Description')).toBeNull();
  });

  it('keeps what was typed when a read finds the expense deleted, and cannot save', async () => {
    await openEdit();
    await type('Description', 'Supper');
    server = [];
    await act(async () => {
      await client.invalidateQueries();
    });
    await flush();
    expect(screen.getByText(/This expense was deleted, so these changes cannot/)).toBeTruthy();
    expect(screen.getByLabelText('Description').props.value).toBe('Supper');
    await save('Save changes');
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('says when the expense was deleted by somebody else', async () => {
    await openEdit();
    await type('Description', 'Supper');
    updateMock.mockImplementationOnce(async () => {
      server = [];
      throw http(404, 'expense_not_found');
    });
    await save('Save changes');
    await flush();
    expect(
      screen.getByText(
        'This expense was deleted, so these changes cannot be saved. Your text is still here to copy.',
      ),
    ).toBeTruthy();
    // What was typed is still there, and cannot be sent again.
    expect(screen.getByLabelText('Description').props.value).toBe('Supper');
    await save('Save changes');
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('asks before deleting, then reads the figures again', async () => {
    deleteMock.mockImplementation(async () => {
      server = [];
    });
    await open();
    await menuDelete();
    expect(screen.getByText(/Everyone’s balance changes/)).toBeTruthy();
    await confirm('Keep expense');
    expect(deleteMock).not.toHaveBeenCalled();

    await menuDelete();
    await confirm('Delete expense');
    await flush();

    expect(deleteMock).toHaveBeenCalledWith('t1', 'e1', 'user-1');
    expect(await screen.findByText('No expenses yet')).toBeTruthy();
    expect(screen.getByText('You’re settled up')).toBeTruthy();
  });

  it.each<[string, () => void, string | null]>([
    [
      'it is still there',
      () => deleteMock.mockRejectedValue(net()),
      'The expense is still there. You can delete it again.',
    ],
    [
      'it is gone',
      () =>
        deleteMock.mockImplementation(async () => {
          server = [];
          throw net();
        }),
      null,
    ],
  ])('settles an unclear delete by reading: %s', async (_name, arrange, message) => {
    arrange();
    await open();
    await menuDelete();
    await confirm('Delete expense');
    await flush();

    expect(deleteMock).toHaveBeenCalledTimes(1);
    if (message) expect(screen.getByText(message)).toBeTruthy();
    else expect(await screen.findByText('Expense deleted')).toBeTruthy();
  });
});

function serverSettings(asked: SettingsValues & { expected: SettingsValues }) {
  checkExpected(
    { currency: settings.currency ?? 'EUR', budgetMinor: settings.budgetMinor ?? null },
    asked,
  );
  if (asked.currency !== (settings.currency ?? 'EUR') && server.length) {
    throw http(409, 'currency_locked');
  }
  const { expected: _expected, ...wanted } = asked;
  settings = { ...settings, ...wanted, minorUnitDigits: wanted.currency === 'JPY' ? 0 : 2 };
  return summaryOf(server, { people, over: settings });
}

describe('the currency', () => {
  beforeEach(() => {
    server = [];
    settingsMock.mockImplementation(async (_t, asked) => serverSettings(asked));
  });
  const openCurrency = async () => {
    await open();
    await press('Change currency');
    await screen.findByRole('radio', { name: 'JPY, Japanese yen' });
  };

  it('is chosen by the owner before the first expense, without a budget when there is none', async () => {
    await openCurrency();
    expect(screen.getByText(/from then on the currency can’t be changed/)).toBeTruthy();
    expect(screen.getAllByRole('radio', { name: /^[A-Z]{3}, / })).toHaveLength(13);
    expect(off('Save currency')).toBe(true);
    await fireEvent.press(screen.getByRole('radio', { name: 'JPY, Japanese yen' }));
    await save('Save currency');

    expect(settingsMock).toHaveBeenCalledWith(
      't1',
      { currency: 'JPY', budgetMinor: null, expected: { currency: 'EUR', budgetMinor: null } },
      'user-1',
    );
    expect(await screen.findByText('Currency: JPY')).toBeTruthy();
  });

  it('never carries an old budget into another currency: cleared or typed anew', async () => {
    settings = { budgetMinor: 20000, budgetRemainingMinor: 20000 };
    await openCurrency();
    await fireEvent.press(screen.getByRole('radio', { name: 'JPY, Japanese yen' }));
    expect(screen.getByText(/budget of €200.00. It is not converted/)).toBeTruthy();
    expect(off('Save currency')).toBe(true);

    await fireEvent.press(screen.getByRole('radio', { name: 'Set one in JPY' }));
    expect(off('Save currency')).toBe(true);
    await type('New budget (JPY)', '30000');
    await save('Save currency');
    expect(settingsMock.mock.calls[0][1]).toMatchObject({ currency: 'JPY', budgetMinor: 30000 });
  });

  it('clears the budget only when told to', async () => {
    settings = { budgetMinor: 20000, budgetRemainingMinor: 20000 };
    await openCurrency();
    await fireEvent.press(screen.getByRole('radio', { name: 'USD, US dollar' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Clear the budget' }));
    await save('Save currency');
    expect(settingsMock.mock.calls[0][1]).toMatchObject({ currency: 'USD', budgetMinor: null });
  });

  it.each<[string, boolean]>([
    ['was saved', true],
    ['was not saved', false],
  ])('after no answer, reads whether it %s', async (_name, applied) => {
    settingsMock.mockImplementation(async () => {
      if (applied) settings = { currency: 'USD' };
      throw net();
    });
    await openCurrency();
    await fireEvent.press(screen.getByRole('radio', { name: 'USD, US dollar' }));
    await save('Save currency');

    expect(settingsMock).toHaveBeenCalledTimes(1);
    if (applied) expect(await screen.findByText('Currency saved')).toBeTruthy();
    else expect(screen.getByText(/couldn't confirm the currency was saved/)).toBeTruthy();
  });

  it('is not offered to a member, and says it is fixed to one who opens the address', async () => {
    mockUserId = 'user-2';
    await open();
    expect(screen.getByText('Currency: EUR')).toBeTruthy();
    expect(query('Change currency')).toBeNull();

    await act(async () => router.push('/trips/t1/currency'));
    await flush();
    expect(screen.getByText('Only the trip owner can change the currency.')).toBeTruthy();
    expect(query('Save currency')).toBeNull();
  });

  it('writes no currency over a budget set elsewhere meanwhile', async () => {
    await openCurrency();
    await fireEvent.press(screen.getByRole('radio', { name: 'JPY, Japanese yen' }));
    settings = { budgetMinor: 20000 };
    await save('Save currency');
    await flush();
    expect(settingsMock).toHaveBeenCalledTimes(1);
    expect(settings).toEqual({ budgetMinor: 20000 });
    expect(screen.getByText(/changed meanwhile. Nothing was saved/)).toBeTruthy();
    expect(screen.getByText(/budget of €200.00. It is not converted/)).toBeTruthy();
  });

  it('says when it was locked meanwhile', async () => {
    settingsMock.mockImplementation(async () => {
      server = [expense()];
      throw http(409, 'currency_locked');
    });
    await openCurrency();
    await fireEvent.press(screen.getByRole('radio', { name: 'JPY, Japanese yen' }));
    await save('Save currency');
    await flush();

    expect(screen.getByText(/can’t change once the trip has an expense/)).toBeTruthy();
    expect(screen.getByText(/permanent once the trip has had an expense/)).toBeTruthy();
    expect(query('Save currency')).toBeNull();
  });
});

describe('access, accounts and freshness', () => {
  it('takes the money away with a trip that is gone', async () => {
    await open();
    gone = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: financeKeys.trip('user-1', 't1') });
    });
    await flush();
    expect(screen.queryByText('Dinner')).toBeNull();
    expect(screen.getAllByText('Trip not found').length).toBeGreaterThan(0);
    expect(client.getQueryData(financeKeys.pending('user-1', 't1')) ?? null).toBeNull();
  });

  it('shows nothing of the previous account while the next one’s figures are read', async () => {
    await open();
    financeMock.mockImplementation(() => new Promise(() => {}));
    await switchUser('user-2');
    await flush();
    expect(screen.getByText('Loading expenses')).toBeTruthy();
    expect(screen.queryByText('You’re owed €60.00')).toBeNull();
    expect(screen.queryByText('Dinner')).toBeNull();
  });

  it('never lets a read from before a change land on top of it', async () => {
    let answerOld!: (value: ExpenseDto[]) => void;
    await open();
    const old = server;
    listMock.mockImplementationOnce(
      () => new Promise<ExpenseDto[]>((resolve) => (answerOld = resolve)),
    );
    await act(async () => {
      void client.invalidateQueries({ queryKey: financeKeys.trip('user-1', 't1') });
    });
    deleteMock.mockImplementation(async () => {
      server = [];
    });
    await menuDelete();
    await confirm('Delete expense');
    await flush();
    await act(async () => answerOld(old));
    await flush();

    expect(screen.queryByRole('button', { name: /^Dinner/ })).toBeNull();
    expect(screen.getByText('No expenses yet')).toBeTruthy();
  });

  it('reads again once, and says so, when the two reads disagree', async () => {
    financeMock.mockImplementation(async () => summaryOf([], { people }));
    await open();

    expect(financeMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/These figures may not agree yet/)).toBeTruthy();
  });
});

/** One expense of this total, shared by Ana and Bruno. */
const spend = (amountMinor: number, over: Partial<ExpenseDto> = {}) =>
  expense({
    amountMinor,
    shares: [
      { participantId: ANA, amountMinor: Math.ceil(amountMinor / 2) },
      { participantId: BRUNO, amountMinor: Math.floor(amountMinor / 2) },
    ],
    ...over,
  });

describe('the budget', () => {
  beforeEach(() => {
    server = [spend(55089)];
    settingsMock.mockImplementation(async (_t, asked) => serverSettings(asked));
  });
  const budgetField = () => screen.getByLabelText('Budget amount (EUR)');
  const openBudget = async (name = 'Set budget') => {
    await open();
    await press(name);
    await flush();
  };

  it('is set by the owner, also once the currency is locked, in the same currency', async () => {
    await open();
    expect(screen.getByText('No trip budget')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(query('Change currency')).toBeNull();
    await press('Set budget');
    await flush();
    expect(screen.getByText('Currency: EUR · Euro')).toBeTruthy();
    expect(off('Save budget')).toBe(true);

    await fireEvent.changeText(budgetField(), '750');
    await save('Save budget');

    expect(settingsMock.mock.calls).toEqual([
      [
        't1',
        { currency: 'EUR', budgetMinor: 75000, expected: { currency: 'EUR', budgetMinor: null } },
        'user-1',
      ],
    ]);
    await closed();
    expect(screen.getByText('Budget saved')).toBeTruthy();
    expect(screen.getByText('Trip budget: €750.00')).toBeTruthy();
    expect(screen.getByText('73.5% used · €199.11 left')).toBeTruthy();
    expect(button('Edit budget')).toBeTruthy();
  });

  it.each<[number, string, number]>([
    [75000, '73.5% used · €199.11 left', 73],
    [55089, '100% used · €0.00 left', 100],
    [55090, '99.9% used · €0.01 left', 99],
    [50000, 'Over budget by €50.89 · 110.2% used', 100],
    [1, 'Over budget by €550.88 · 5508900% used', 100],
  ])('says where %i stands, with a bar that stops at full', async (budgetMinor, text, now) => {
    settings = { budgetMinor };
    await open();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByLabelText('Budget used').props['aria-valuenow']).toBe(now);
  });

  it('shows nothing spent of a budget before the first expense', async () => {
    server = [];
    settings = { budgetMinor: 99999999999 };
    await open();
    expect(screen.getByText('0% used · €999,999,999.99 left')).toBeTruthy();
  });

  it.each(['0', '10.001', '-5', '1e3', '1000000000', 'ten'])(
    'refuses %s without rounding or sending',
    async (typed) => {
      await openBudget();
      await fireEvent.changeText(budgetField(), typed);
      expect(off('Save budget')).toBe(true);
      await save('Save budget');
      expect(settingsMock).not.toHaveBeenCalled();
    },
  );

  it('takes whole yen only, and keeps the yen', async () => {
    server = [];
    settings = { currency: 'JPY', minorUnitDigits: 0 };
    await openBudget();
    await fireEvent.changeText(screen.getByLabelText('Budget amount (JPY)'), '10.5');
    expect(off('Save budget')).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Budget amount (JPY)'), '30000');
    await save('Save budget');
    expect(settingsMock.mock.calls[0][1]).toMatchObject({ currency: 'JPY', budgetMinor: 30000 });
    expect(screen.getByText('Trip budget: ¥30,000')).toBeTruthy();
  });

  it('is edited from what it is, and removed only after a question', async () => {
    settings = { budgetMinor: 20000 };
    await openBudget('Edit budget');
    expect(budgetField().props.value).toBe('200.00');
    expect(off('Save budget')).toBe(true);
    await fireEvent.changeText(budgetField(), '300,5');
    await save('Save budget');
    expect(settingsMock.mock.calls[0][1]).toMatchObject({ currency: 'EUR', budgetMinor: 30050 });

    await press('Edit budget');
    await flush();
    await fireEvent.press(inDialog('Remove budget'));
    await confirm('Keep budget');
    await flush();
    expect(settingsMock).toHaveBeenCalledTimes(1);

    await fireEvent.press(inDialog('Remove budget'));
    await confirm('Remove budget');
    await flush();
    expect(settingsMock.mock.calls[1][1]).toMatchObject({ currency: 'EUR', budgetMinor: null });
    await closed();
    expect(screen.getByText('Budget removed')).toBeTruthy();
    expect(screen.getByText('No trip budget')).toBeTruthy();
  });

  it('is only read by a member, who sees nothing when there is none', async () => {
    mockUserId = 'user-2';
    await open();
    expect(screen.getByText('Total spent')).toBeTruthy();
    expect(screen.queryByText('No trip budget')).toBeNull();
    expect(query('Set budget')).toBeNull();

    await fresh();
    settings = { budgetMinor: 75000 };
    await open();
    expect(screen.getByText('Trip budget: €750.00')).toBeTruthy();
    expect(query('Edit budget')).toBeNull();
    await act(async () => router.push('/trips/t1/budget'));
    await flush();
    expect(screen.getByText('Only the trip owner can change the budget.')).toBeTruthy();
    expect(query('Save budget')).toBeNull();
    expect(query('Remove budget')).toBeNull();
  });

  it('writes nothing over a budget changed elsewhere until it has been seen', async () => {
    settings = { budgetMinor: 20000 };
    await openBudget('Edit budget');
    await fireEvent.changeText(budgetField(), '300');
    settings = { budgetMinor: 90000 };
    await save('Save budget');
    await flush();

    expect(settings.budgetMinor).toBe(90000);
    expect(screen.getByText(/changed meanwhile. Nothing was saved/)).toBeTruthy();
    expect(screen.getByText('The budget is now €900.00. Saving replaces it.')).toBeTruthy();
    // What was typed is still there, and saving again is a decision made knowing it.
    expect(budgetField().props.value).toBe('300');
    await save('Save budget');
    expect(settingsMock.mock.calls[1][1]).toMatchObject({
      budgetMinor: 30000,
      expected: { currency: 'EUR', budgetMinor: 90000 },
    });
    expect(settings.budgetMinor).toBe(30000);
  });

  it.each<[string, number | null, string]>([
    ['changed', 90000, '900.00'],
    ['removed', null, ''],
  ])('does not offer to put back an untouched amount once it is %s', async (_name, next, shown) => {
    settings = { budgetMinor: 20000 };
    await openBudget('Edit budget');
    settings = { budgetMinor: next };
    await act(async () => {
      await client.invalidateQueries({ queryKey: financeKeys.trip('user-1', 't1') });
    });
    await flush();

    // Nothing is replaced on its own, and the old amount cannot be put back by a press.
    expect(budgetField().props.value).toBe('200.00');
    expect(off('Save budget')).toBe(true);
    await press('Show current values');
    expect(budgetField().props.value).toBe(shown);
    expect(off('Save budget')).toBe(true);
  });

  it('never reads a typed amount in a currency that changed meanwhile', async () => {
    server = [];
    await openBudget();
    await fireEvent.changeText(budgetField(), '300');
    settings = { currency: 'USD' };
    await save('Save budget');
    await flush();

    expect(settings).toEqual({ currency: 'USD' });
    expect(screen.getByLabelText('Budget amount (USD)').props.value).toBe('');
    expect(off('Save budget')).toBe(true);
  });

  it('keeps what was typed after a refusal, and saves on the next try', async () => {
    await openBudget();
    await fireEvent.changeText(budgetField(), '300');
    settingsMock.mockRejectedValueOnce(http(429));
    await save('Save budget');
    expect(screen.getByText(/Too many requests/)).toBeTruthy();
    expect(budgetField().props.value).toBe('300');

    await save('Save budget');
    await flush();
    expect(settings.budgetMinor).toBe(30000);
    expect(screen.getByText('Budget saved')).toBeTruthy();
  });

  it('is not shown until the settings load, and offers to try again', async () => {
    financeMock.mockRejectedValue(net());
    await open('/trips/t1/budget');
    await flush();
    expect(screen.queryByLabelText('Budget amount (EUR)')).toBeNull();
    const retry = within(screen.getByTestId('modal-dialog')).getByRole('button', {
      name: 'Try again',
    });

    financeMock.mockImplementation(async (_t, _s, user: string) =>
      summaryOf(server, { me: user, people, over: settings }),
    );
    await fireEvent.press(retry);
    await flush();
    expect(budgetField().props.value).toBe('');
    expect(settingsMock).not.toHaveBeenCalled();
  });

  it.each<[string, boolean, 'save' | 'remove']>([
    ['a save that happened', true, 'save'],
    ['a save that did not', false, 'save'],
    ['a removal that happened', true, 'remove'],
    ['a removal that did not', false, 'remove'],
  ])('after no answer, reads about %s', async (_name, applied, what) => {
    settings = { budgetMinor: 20000 };
    settingsMock.mockImplementation(async (_t, wanted) => {
      if (applied) settings = wanted;
      throw net();
    });
    await openBudget('Edit budget');
    if (what === 'save') {
      await fireEvent.changeText(budgetField(), '300');
      await save('Save budget');
    } else {
      await fireEvent.press(inDialog('Remove budget'));
      await confirm('Remove budget');
    }
    await flush();

    expect(settingsMock).toHaveBeenCalledTimes(1);
    const done = what === 'save' ? 'saved' : 'removed';
    if (applied) expect(screen.getByText(`Budget ${done}`)).toBeTruthy();
    else expect(screen.getByText(new RegExp(`confirm the budget was ${done}`))).toBeTruthy();
  });

  it.each(['save', 'remove'] as const)(
    'claims nothing when a %s gets no answer and cannot be read back',
    async (what) => {
      settings = { budgetMinor: 20000 };
      await openBudget('Edit budget');
      settingsMock.mockImplementation(async () => {
        financeMock.mockRejectedValue(net());
        throw net();
      });
      if (what === 'save') {
        await fireEvent.changeText(budgetField(), '300');
        await save('Save budget');
      } else {
        await fireEvent.press(inDialog('Remove budget'));
        await confirm('Remove budget');
      }
      await flush();
      const done = what === 'save' ? 'saved' : 'removed';
      expect(screen.getByText(new RegExp(`confirm the budget was ${done}`))).toBeTruthy();
      expect(screen.queryByText(`Budget ${done}`)).toBeNull();
    },
  );

  const missing = () => new ApiError('http', 404, 'x', { detail: 'Trip not found.' });

  it('forgets the trip the write finds gone', async () => {
    // Only the write says so: every read still answers.
    settingsMock.mockRejectedValue(missing());
    await openBudget();
    await fireEvent.changeText(budgetField(), '300');
    await save('Save budget');
    await flush();
    expect(dialog().getByText('Trip not found')).toBeTruthy();
  });

  it('removes nothing when the budget changed while the question was open', async () => {
    settings = { budgetMinor: 20000 };
    await openBudget('Edit budget');
    await fireEvent.press(inDialog('Remove budget'));
    settings = { budgetMinor: 90000 };
    await confirm('Remove budget');
    await flush();
    expect(settings.budgetMinor).toBe(90000);
    expect(screen.getByText(/changed meanwhile. Nothing was saved/)).toBeTruthy();
  });

  it('reports nothing to an account that arrived while saving', async () => {
    let answer!: () => void;
    settingsMock.mockImplementation(
      () => new Promise<void>((resolve) => (answer = () => resolve())),
    );
    await openBudget();
    await fireEvent.changeText(budgetField(), '300');
    await save('Save budget');
    await switchUser('user-2');
    await flush();
    await act(async () => answer());
    await flush();
    expect(screen.queryByText('Budget saved')).toBeNull();
    expect(screen.getByText('Only the trip owner can change the budget.')).toBeTruthy();
  });
});

describe('the statistics', () => {
  const STATISTICS = `${SECTION}&tab=statistics`;
  /** A hotel Ana paid for two, and the same on food and transport for three. */
  const spending = () => [
    spend(50000, { id: 'e1', category: 'ACCOMMODATION' }),
    expense({ id: 'e2', category: 'FOOD_AND_DRINK' }),
    expense({ id: 'e3', category: 'TRANSPORT', payerParticipantId: BRUNO }),
  ];
  beforeEach(() => {
    server = spending();
  });
  const list = (name: 'category' | 'participant') =>
    within(screen.getByLabelText(`Spending by ${name}`));
  const categories = () =>
    list('category')
      .getAllByText(/^(Accommodation|Transport|Food and drink|Activities|Shopping|Other)$/)
      .map((node) => node.props.children);
  const scope = (name: 'Everyone' | 'My share') =>
    fireEvent.press(screen.getByRole('radio', { name }));

  it('keeps its address when chosen, on return to the section and when opened directly', async () => {
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: 'Statistics' }));
    expect(screen).toHavePathnameWithParams('/trips/t1?section=expenses&tab=statistics');
    await openSection('Overview');
    await openSection('Expenses');
    expect(screen).toHavePathnameWithParams('/trips/t1?section=expenses&tab=statistics');
    expect(router.canGoBack()).toBe(false);

    await fresh();
    await open(STATISTICS);
    expect(screen.getByRole('radio', { name: 'Statistics', checked: true })).toBeTruthy();
  });

  it('shows the group’s categories, and the viewer’s shares of them whoever paid', async () => {
    await open(STATISTICS);
    // Equal amounts keep the categories' own order.
    expect(categories()).toEqual(['Accommodation', 'Transport', 'Food and drink']);
    expect(list('category').getByText('€500.00')).toBeTruthy();
    expect(list('category').getByText('73.5%')).toBeTruthy();
    expect(screen.getByText('Everything the group spent: €680.00.')).toBeTruthy();

    await scope('My share');
    // Ana paid €500.00 for the hotel; €250.00 of it is hers.
    expect(list('category').getByText('€250.00')).toBeTruthy();
    expect(list('category').queryByText('€500.00')).toBeNull();
    expect(list('category').getAllByText('€30.00')).toHaveLength(2);
    expect(screen.getByText('Your share of the expenses: €310.00, whoever paid.')).toBeTruthy();

    await scope('Everyone');
    expect(list('category').getByText('€500.00')).toBeTruthy();
  });

  it('puts the largest first in both views, whatever order they arrive in', async () => {
    server = [
      spend(1000, { id: 'e1', category: 'ACCOMMODATION' }),
      spend(5000, { id: 'e2', category: 'OTHER' }),
    ];
    await open(STATISTICS);
    const order = () =>
      list('category')
        .getAllByText(/^(Accommodation|Other)$/)
        .map((node) => node.props.children);
    expect(order()).toEqual(['Other', 'Accommodation']);
    await scope('My share');
    expect(order()).toEqual(['Other', 'Accommodation']);
  });

  it('allocates the whole spending to people, former ones included', async () => {
    people = [...everybody(), person(null, 'user-4', 'Dora')];
    people[2] = { ...people[2], currentMember: false };
    await open(STATISTICS);
    expect(list('participant').getByText('Ana (you)')).toBeTruthy();
    expect(list('participant').getAllByText('€310.00')).toHaveLength(2);
    expect(list('participant').getByText('€60.00')).toBeTruthy();
    expect(list('participant').getByText('Former member')).toBeTruthy();
    // A current member nothing is allocated to, never prepared.
    expect(list('participant').getByText('Dora')).toBeTruthy();
    expect(list('participant').getByText('€0.00')).toBeTruthy();
    expect(screen.getByText(/not what they paid or still owe/)).toBeTruthy();
  });

  it('says when nothing is the viewer’s, and when there is no spending at all', async () => {
    server = [expense({ amountMinor: 100, shares: [{ participantId: CARLA, amountMinor: 100 }] })];
    mockUserId = 'user-2';
    await open(STATISTICS);
    await scope('My share');
    expect(screen.getByText('None of the spending is allocated to you.')).toBeTruthy();

    await fresh();
    server = [];
    await open(STATISTICS);
    expect(screen.getByText('No spending yet')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'My share' })).toBeNull();
    expect(screen.queryByText(/NaN|Infinity/)).toBeNull();
  });

  it('is unchanged by recorded payments, and so is the budget', async () => {
    settings = { budgetMinor: 100000 };
    (getSettlements as jest.Mock).mockResolvedValue([settlement({ amountMinor: 5000 })]);
    financeMock.mockImplementation(async () =>
      summaryOf(server, {
        people,
        over: settings,
        settlements: [settlement({ amountMinor: 5000 })],
      }),
    );
    await open(STATISTICS);
    expect(screen.getByText('68% used · €320.00 left')).toBeTruthy();
    expect(screen.getByText('Everything the group spent: €680.00.')).toBeTruthy();
    expect(list('participant').getAllByText('€310.00')).toHaveLength(2);
    expect(screen.queryByText(/may not agree/)).toBeNull();
  });

  it('follows the expenses as they change', async () => {
    await open(STATISTICS);
    server = [server[1]];
    await act(async () => {
      await client.invalidateQueries({ queryKey: financeKeys.trip('user-1', 't1') });
    });
    await flush();
    expect(categories()).toEqual(['Food and drink']);
    expect(list('category').getByText('100%')).toBeTruthy();
  });

  it('shows no personal figures while the reads disagree', async () => {
    financeMock.mockResolvedValue(summaryOf(server, { people }));
    // One more in the list than the summary counted, none of it the viewer's.
    server = [
      ...server,
      expense({ id: 'e9', amountMinor: 100, shares: [{ participantId: CARLA, amountMinor: 100 }] }),
    ];
    await open(STATISTICS);
    await scope('My share');
    expect(screen.getByText(/can’t be shown while these figures disagree/)).toBeTruthy();
    expect(screen.queryByLabelText('Spending by category')).toBeNull();
  });

  it('shows nothing of one trip on another', async () => {
    await open(STATISTICS);
    await scope('My share');
    expect(list('category').getByText('€250.00')).toBeTruthy();
    financeMock.mockImplementation(() => new Promise(() => {}));
    (getTrip as jest.Mock).mockResolvedValue({ ...trip, id: 't2', name: 'Another' });
    await act(async () => router.replace('/trips/t2?section=expenses&tab=statistics'));
    await flush();
    expect(screen.queryByText('€250.00')).toBeNull();
    expect(screen.getByText('Loading expenses')).toBeTruthy();
  });

  it('shows nothing of the previous account', async () => {
    await open(STATISTICS);
    financeMock.mockImplementation(() => new Promise(() => {}));
    await switchUser('user-2');
    await flush();
    expect(screen.queryByText('€500.00')).toBeNull();
    expect(screen.getByText('Loading expenses')).toBeTruthy();
  });
});

describe('while the trip changes behind an open dialog', () => {
  const readAgain = async () => {
    await act(async () => {
      await client.invalidateQueries({ queryKey: financeKeys.trip(mockUserId, 't1') });
    });
    await flush();
  };

  it('saves a budget against what was there when it was opened', async () => {
    server = [spend(55089)];
    settings = { budgetMinor: 20000 };
    settingsMock.mockImplementation(async (_t, asked) => serverSettings(asked));
    await open();
    await press('Edit budget');
    await flush();
    await fireEvent.changeText(screen.getByLabelText('Budget amount (EUR)'), '300');
    settings = { budgetMinor: 90000 };
    await readAgain();

    expect(screen.getByText(/currency or budget changed while this was open/)).toBeTruthy();
    expect(settingsMock).not.toHaveBeenCalled();
    await save('Save budget');
    await flush();

    // The server was asked to replace €200 only, so it refused: the newer budget stands.
    expect(settingsMock.mock.calls[0][1]).toMatchObject({
      expected: { currency: 'EUR', budgetMinor: 20000 },
    });
    expect(settings.budgetMinor).toBe(90000);
    expect(screen.getByLabelText('Budget amount (EUR)').props.value).toBe('300');
    expect(settingsMock).toHaveBeenCalledTimes(1);
  });

  it('changes a currency against what was there when it was opened', async () => {
    server = [];
    settingsMock.mockImplementation(async (_t, asked) => serverSettings(asked));
    await open();
    await press('Change currency');
    await screen.findByRole('radio', { name: 'JPY, Japanese yen' });
    await fireEvent.press(screen.getByRole('radio', { name: 'JPY, Japanese yen' }));
    settings = { budgetMinor: 20000, budgetRemainingMinor: 20000 };
    await readAgain();

    expect(screen.getByText(/currency or budget changed while this was open/)).toBeTruthy();
    await save('Save currency');
    await flush();

    expect(settingsMock.mock.calls[0][1]).toMatchObject({
      expected: { currency: 'EUR', budgetMinor: null },
    });
    expect(settings).toEqual({ budgetMinor: 20000, budgetRemainingMinor: 20000 });
    expect(settingsMock).toHaveBeenCalledTimes(1);
    // Now seen: the choice is kept, and the budget has to be decided before saving.
    expect(screen.getByText(/budget of €200.00. It is not converted/)).toBeTruthy();
    expect(off('Save currency')).toBe(true);
  });

  it.each([
    ['/trips/t1/budget', 'Trip budget'],
    ['/trips/t1/currency', 'Trip currency'],
  ])('follows on its own at %s for somebody who may only read', async (url) => {
    mockUserId = 'user-2';
    server = [];
    settings = { budgetMinor: 20000 };
    await open();
    await act(async () => router.push(url as never));
    await flush();
    settings = { currency: 'USD', budgetMinor: 90000 };
    await readAgain();

    expect(dialog().getByText(url.endsWith('budget') ? /\$900\.00/ : /^USD/)).toBeTruthy();
    expect(screen.queryByText(/changed while this was open/)).toBeNull();
    expect(settingsMock).not.toHaveBeenCalled();
  });

  it('prepares nobody on its own when somebody joins while an expense is edited', async () => {
    await open();
    await press(/^Dinner/);
    await flush();
    await press('Edit expense');
    await screen.findByLabelText('Description');
    await type('Description', 'Supper');
    people = [...everybody(), person(null, 'user-4', 'Dora')];
    await readAgain();
    await flush();

    expect(prepareMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Supper')).toBeTruthy();
  });
});
