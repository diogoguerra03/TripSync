/** What the live updates do to the query cache: which reads, when, and what is removed. */
import { MutationObserver, QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';

import { bookingKeys } from '@/features/bookings/bookingCache';
import { checklistKeys } from '@/features/checklists/checklistCache';
import { financeKeys } from '@/features/expenses/financeCache';
import { itineraryKeys, itineraryWriteKeys } from '@/features/itinerary/itineraryCache';
import { memberKeys } from '@/features/members/memberKeys';
import { tripKeys } from '@/features/trips/useTrips';

import { holdUpdates } from './localWrites';
import { keepPurged, purgeTrip, releasePurged } from './purge';
import { createUpdates, DEBOUNCE_MS, FINANCE_INTERVAL_MS, MAX_WAIT_MS } from './updates';
import { memberWriteKey, tripWriteKey } from './writeKeys';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const U = 'user-1';
const T = 't1';
const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

let client: QueryClient;
let unsubscribe: (() => void)[] = [];

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } },
  });
  unsubscribe = [];
});
afterEach(() => {
  unsubscribe.forEach((stop) => stop());
  client.clear();
  jest.clearAllTimers();
  jest.useRealTimers();
});

/** A query on screen. Returns its read function, to count the reads. */
async function watch(queryKey: QueryKey, data: unknown = 'data') {
  const read = jest.fn(async () => data);
  const observer = new QueryObserver(client, { queryKey, queryFn: read });
  unsubscribe.push(observer.subscribe(() => {}));
  await tick();
  read.mockClear();
  return read;
}

const section = async () => ({
  detail: await watch(tripKeys.detail(U, T), { id: T, role: 'OWNER' }),
  members: await watch(memberKeys.list(U, T)),
  invitations: await watch(memberKeys.invitations(U, T, 'PENDING')),
  itinerary: await watch(itineraryKeys.trip(U, T)),
  finance: await watch(financeKeys.trip(U, T)),
  bookings: await watch(bookingKeys.trip(U, T)),
  options: await watch(bookingKeys.expenseOptions(U, T)),
  checklists: await watch(checklistKeys.trip(U, T)),
});

describe('which reads an area makes', () => {
  it.each([
    ['trip', ['detail']],
    ['members', ['members', 'invitations']],
    ['itinerary', ['itinerary']],
    ['finance', ['finance', 'options']],
    ['bookings', ['bookings', 'options']],
    ['checklists', ['checklists']],
  ] as const)('%s', async (area, expected) => {
    const reads = await section();
    const updates = createUpdates(client, U, T);
    updates.changed([area]);
    await tick(DEBOUNCE_MS);
    for (const [name, read] of Object.entries(reads)) {
      expect([name, read.mock.calls.length]).toEqual([
        name,
        (expected as readonly string[]).includes(name) ? 1 : 0,
      ]);
    }
    updates.dispose();
  });

  it('reads the link picker once when money and bookings change together', async () => {
    const reads = await section();
    const updates = createUpdates(client, U, T);
    updates.changed(['finance', 'bookings']);
    await tick(DEBOUNCE_MS);
    expect(reads.finance).toHaveBeenCalledTimes(1);
    expect(reads.bookings).toHaveBeenCalledTimes(1);
    // Both areas touch the picker: the second one cancels the first read and asks again.
    expect(reads.options.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(reads.options.mock.calls.length).toBeLessThanOrEqual(2);
    updates.dispose();
  });

  it('never reads the invitations of a trip this account no longer owns', async () => {
    const detail = jest.fn(async () => ({ id: T, role: 'OWNER' }));
    unsubscribe.push(
      new QueryObserver(client, { queryKey: tripKeys.detail(U, T), queryFn: detail }).subscribe(
        () => {},
      ),
    );
    const invitations = await watch(memberKeys.invitations(U, T, 'PENDING'));
    const members = await watch(memberKeys.list(U, T));
    detail.mockResolvedValue({ id: T, role: 'MEMBER' });
    const updates = createUpdates(client, U, T);
    // Ownership was transferred: the trip is read first and says so.
    updates.changed(['trip', 'members']);
    await tick(DEBOUNCE_MS);
    expect(members).toHaveBeenCalledTimes(1);
    expect(invitations).not.toHaveBeenCalled();
    expect(client.getQueryState(memberKeys.invitations(U, T, 'PENDING'))?.isInvalidated).toBe(true);
    updates.dispose();
  });

  it('marks what is not on screen as old without reading it', async () => {
    client.setQueryData(itineraryKeys.trip(U, T), []);
    client.setQueryData(tripKeys.list(U), []);
    const updates = createUpdates(client, U, T);
    updates.changed(['itinerary', 'trip']);
    await tick(DEBOUNCE_MS);
    expect(client.getQueryState(itineraryKeys.trip(U, T))?.isInvalidated).toBe(true);
    expect(client.getQueryState(tripKeys.list(U))?.isInvalidated).toBe(true);
    expect(client.getQueryState(itineraryKeys.trip(U, T))?.fetchStatus).toBe('idle');
    updates.dispose();
  });

  it('touches nothing of another trip or another account', async () => {
    const otherTrip = await watch(itineraryKeys.trip(U, 't2'));
    const otherUser = await watch(itineraryKeys.trip('user-2', T));
    const updates = createUpdates(client, U, T);
    updates.resync();
    await tick(DEBOUNCE_MS);
    expect(otherTrip).not.toHaveBeenCalled();
    expect(otherUser).not.toHaveBeenCalled();
    updates.dispose();
  });

  it('never prepares money, or acts on unsettled submissions and their markers', async () => {
    const untouchable = [
      await watch(financeKeys.prepare(U, T)),
      await watch(financeKeys.pending(U, T, 'expense'), { state: 'unknown' }),
      await watch(financeKeys.pending(U, T, 'settlement'), { state: 'unknown' }),
      await watch(financeKeys.markers(U, T, 'expense')),
    ];
    const updates = createUpdates(client, U, T);
    updates.resync();
    updates.changed(['finance', 'bookings', 'trip', 'members']);
    await tick(60_000);
    untouchable.forEach((read) => expect(read).not.toHaveBeenCalled());
    // Nothing was written: the updates only ever read.
    expect(client.getMutationCache().getAll()).toEqual([]);
    expect(client.getQueryData(financeKeys.pending(U, T, 'expense'))).toEqual({ state: 'unknown' });
    expect(client.getQueryState(financeKeys.prepare(U, T))?.isInvalidated).toBe(false);
    updates.dispose();
  });
});

describe('when the reads are made', () => {
  it('gathers events for 500 ms', async () => {
    const read = await watch(itineraryKeys.trip(U, T));
    const updates = createUpdates(client, U, T);
    updates.changed(['itinerary']);
    await tick(DEBOUNCE_MS - 1);
    expect(read).not.toHaveBeenCalled();
    updates.changed(['itinerary']);
    await tick(DEBOUNCE_MS);
    expect(read).toHaveBeenCalledTimes(1);
    updates.dispose();
  });

  it('does not wait more than 2 s while events keep coming', async () => {
    const read = await watch(itineraryKeys.trip(U, T));
    const updates = createUpdates(client, U, T);
    const at: number[] = [];
    const start = Date.now();
    read.mockImplementation(async () => at.push(Date.now() - start));
    for (let i = 0; i < 25; i++) {
      updates.changed(['itinerary']);
      await tick(400);
    }
    // 10 s of events every 400 ms: one read each 2 s or so, never one per event.
    expect(at[0]).toBe(MAX_WAIT_MS);
    expect(at.length).toBeGreaterThanOrEqual(4);
    expect(at.length).toBeLessThanOrEqual(5);
    updates.dispose();
  });

  it('reads money at most every 5 s, and still reads the last change', async () => {
    const read = await watch(financeKeys.trip(U, T));
    const updates = createUpdates(client, U, T);
    const at: number[] = [];
    const start = Date.now();
    read.mockImplementation(async () => at.push(Date.now() - start));
    updates.changed(['finance']);
    await tick(1000);
    updates.changed(['finance']);
    await tick(1000);
    updates.changed(['finance']);
    await tick(20_000);
    expect(at).toEqual([DEBOUNCE_MS, DEBOUNCE_MS + FINANCE_INTERVAL_MS]);
    updates.dispose();
  });

  it('does not let a read from before the change land over it', async () => {
    let answer!: (value: string) => void;
    const read = jest
      .fn<Promise<string>, []>()
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      .mockResolvedValue('new');
    const key = itineraryKeys.trip(U, T);
    // Data already shown, and an old read on its way.
    client.setQueryData(key, 'first');
    unsubscribe.push(
      new QueryObserver(client, { queryKey: key, queryFn: read }).subscribe(() => {}),
    );
    void client.refetchQueries({ queryKey: key });
    await tick();
    const updates = createUpdates(client, U, T);
    updates.changed(['itinerary']);
    await tick(DEBOUNCE_MS);
    answer('old');
    await tick();
    expect(client.getQueryData(key)).toBe('new');
    updates.dispose();
  });

  it('lets a slow read finish, then reads once more for what came meanwhile', async () => {
    const key = itineraryKeys.trip(U, T);
    const read = await watch(key);
    const answers: (() => void)[] = [];
    read.mockImplementation(
      () => new Promise((resolve) => answers.push(() => resolve(`v${answers.length}`))),
    );
    const updates = createUpdates(client, U, T);
    updates.changed(['itinerary']);
    await tick(DEBOUNCE_MS);
    for (let i = 0; i < 5; i++) {
      updates.changed(['itinerary']);
      await tick(1000);
    }
    expect(read).toHaveBeenCalledTimes(1);
    answers[0]();
    await tick(1);
    expect(read).toHaveBeenCalledTimes(2);
    answers[1]();
    await tick(10_000);
    expect(read).toHaveBeenCalledTimes(2);
    updates.dispose();
  });

  it('waits for a held write of the area, and only of that area', async () => {
    const detail = await watch(tripKeys.detail(U, T));
    const itinerary = await watch(itineraryKeys.trip(U, T));
    const updates = createUpdates(client, U, T);
    const first = holdUpdates(client, U, T, ['trip']);
    const second = holdUpdates(client, U, T, ['trip']);
    updates.changed(['trip', 'itinerary']);
    await tick(10_000);
    expect(itinerary).toHaveBeenCalledTimes(1);
    expect(detail).not.toHaveBeenCalled();
    first();
    first();
    await tick(10);
    expect(detail).not.toHaveBeenCalled();
    second();
    await tick(10);
    expect(detail).toHaveBeenCalledTimes(1);
    updates.dispose();
  });

  it('waits for a write in the mutation cache, then reads', async () => {
    const read = await watch(itineraryKeys.trip(U, T));
    let finish!: () => void;
    const mutation = new MutationObserver(client, {
      mutationKey: itineraryWriteKeys.target(U, T, 'new'),
      mutationFn: () => new Promise<void>((resolve) => (finish = resolve)),
    });
    const running = mutation.mutate();
    await tick();
    const updates = createUpdates(client, U, T);
    updates.changed(['itinerary']);
    updates.resync();
    await tick(10_000);
    expect(read).not.toHaveBeenCalled();
    finish();
    await running;
    await tick(10);
    expect(read).toHaveBeenCalledTimes(1);
    updates.dispose();
  });

  it('does not read the members over a write that began while the trip was being read', async () => {
    const detail = await watch(tripKeys.detail(U, T), { role: 'OWNER' });
    const members = await watch(memberKeys.list(U, T));
    let answer!: () => void;
    detail.mockImplementation(
      () => new Promise((resolve) => (answer = () => resolve({ role: 'OWNER' }))),
    );
    const updates = createUpdates(client, U, T);
    updates.changed(['trip', 'members']);
    await tick(DEBOUNCE_MS);
    const release = holdUpdates(client, U, T, ['members']);
    answer();
    await tick(10);
    expect(members).not.toHaveBeenCalled();
    release();
    await tick(10);
    expect(members).toHaveBeenCalledTimes(1);
    updates.dispose();
  });

  it('reads at once on resync', async () => {
    const reads = await section();
    const updates = createUpdates(client, U, T);
    updates.resync();
    await tick();
    expect(reads.itinerary).toHaveBeenCalledTimes(1);
    expect(reads.checklists).toHaveBeenCalledTimes(1);
    expect(reads.detail).toHaveBeenCalledTimes(1);
    updates.dispose();
  });

  it('does nothing, and keeps no timer or listener, once disposed', async () => {
    const reads = await section();
    const updates = createUpdates(client, U, T);
    const release = holdUpdates(client, U, T, ['checklists']);
    updates.changed(['itinerary', 'checklists', 'finance']);
    updates.dispose();
    release();
    updates.changed(['itinerary']);
    updates.resync();
    expect(jest.getTimerCount()).toBe(0);
    await tick(60_000);
    Object.values(reads).forEach((read) => expect(read).not.toHaveBeenCalled());
  });
});

describe('purge', () => {
  const content = (user: string, trip: string): QueryKey[] => [
    tripKeys.detail(user, trip),
    memberKeys.list(user, trip),
    memberKeys.invitations(user, trip, 'PENDING'),
    itineraryKeys.trip(user, trip),
    financeKeys.trip(user, trip),
    financeKeys.prepare(user, trip),
    bookingKeys.trip(user, trip),
    bookingKeys.expenseOptions(user, trip),
    checklistKeys.trip(user, trip),
  ];
  const unsettled = [
    financeKeys.pending(U, T, 'expense'),
    financeKeys.pending(U, T, 'settlement'),
    financeKeys.markers(U, T, 'expense'),
  ];
  const writes = [
    itineraryWriteKeys.target(U, T, 'new'),
    financeKeys.writes(U, T),
    ['booking-write', U, T, 'new'],
    ['checklist-write', U, T, 'new'],
    memberWriteKey(U, T),
    tripWriteKey(U, T),
  ];

  async function fill(keys: QueryKey[]) {
    for (const mutationKey of writes) {
      await new MutationObserver(client, {
        mutationKey,
        mutationFn: async () => ({ secret: 'code' }),
      }).mutate();
    }
    keys.forEach((key) => client.setQueryData(key, { secret: 'code' }));
  }
  const data = (key: QueryKey) => client.getQueryData(key);

  it('removes every piece of the trip, finished writes included, and nothing else', async () => {
    const others = [...content(U, 't2'), ...content('user-2', T)];
    await fill([...content(U, T), ...others, ...unsettled]);
    client.setQueryData(tripKeys.list(U), [{ id: T }, { id: 't2' }]);
    purgeTrip(client, U, T);
    await tick();
    content(U, T).forEach((key) => expect(data(key)).toBeUndefined());
    [...others, ...unsettled].forEach((key) => expect(data(key)).toEqual({ secret: 'code' }));
    expect(data(tripKeys.list(U))).toEqual([{ id: 't2' }]);
    expect(client.getMutationCache().getAll()).toEqual([]);
  });

  it('drops the answer of a read that was on its way', async () => {
    let answer!: (value: string) => void;
    const key = bookingKeys.trip(U, T);
    const pending = client
      .fetchQuery({ queryKey: key, queryFn: () => new Promise<string>((r) => (answer = r)) })
      .catch(() => 'cancelled');
    await tick();
    purgeTrip(client, U, T);
    answer('secret');
    await pending;
    await tick();
    expect(data(key)).toBeUndefined();
  });

  it('removes what is put back while the trip is gone, until released', async () => {
    keepPurged(client, U, T);
    for (const key of content(U, T)) {
      client.setQueryData(key, 'late');
      expect(data(key)).toBeUndefined();
    }
    for (const key of [...unsettled, ...content(U, 't2')]) {
      client.setQueryData(key, 'kept');
      expect(data(key)).toBe('kept');
    }
    releasePurged(client, U, T);
    client.setQueryData(itineraryKeys.trip(U, T), 'back');
    expect(data(itineraryKeys.trip(U, T))).toBe('back');
  });
});
