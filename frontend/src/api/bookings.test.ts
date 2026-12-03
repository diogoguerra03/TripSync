import { supabase } from '@/lib/supabase';

import {
  BOOKING_WRITE_DEADLINE_MS,
  asBooking,
  createBooking,
  deleteBooking,
  listBookings,
  updateBooking,
  type BookingDto,
} from './bookings';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const booking: BookingDto = {
  id: 'b1',
  category: 'FLIGHT',
  status: 'BOOKED',
  title: 'To Lisbon',
  provider: 'TAP',
  confirmationRef: 'XY12',
  startDate: '2027-03-12',
  startTime: '09:00',
  startTimeZone: 'America/New_York',
  endDate: '2027-03-12',
  endTime: '20:30',
  endTimeZone: 'Europe/Lisbon',
  durationMinutes: 450,
  origin: 'JFK',
  destination: 'LIS',
  locationName: null,
  address: null,
  url: 'https://example.com/x',
  notes: null,
  activity: { id: 'a1', title: 'Arrival' },
  expense: null,
  expenseDeleted: true,
  version: 3,
  canDelete: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const fetchMock = jest.fn();
const answer = (status: number, body?: unknown) =>
  fetchMock.mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({
    data: { session: { access_token: 'token', user: { id: 'user-1' } } },
    error: null,
  });
});

const sent = () => {
  const [url, init] = fetchMock.mock.calls[0];
  return {
    path: String(url).replace(/^.*\/api\/v1/, ''),
    method: init.method ?? 'GET',
    body: init.body === undefined ? undefined : JSON.parse(init.body),
  };
};

const BASE = '/trips/t1/bookings';

it('reads the bookings', async () => {
  answer(200, { items: [booking] });
  await expect(listBookings('t1')).resolves.toEqual([booking]);
  expect(sent()).toEqual({ path: BASE, method: 'GET', body: undefined });
});

it('encodes ids in paths', async () => {
  answer(204);
  await deleteBooking('a/b', 'c d', 'user-1');
  expect(sent().path).toBe('/trips/a%2Fb/bookings/c%20d');
});

it.each([
  [
    'create',
    () => createBooking('t1', { category: 'FLIGHT', title: 'F', origin: 'A' }, 'user-1'),
    201,
    booking,
    { path: BASE, method: 'POST', body: { category: 'FLIGHT', title: 'F', origin: 'A' } },
  ],
  [
    'patch only the changed fields',
    () => updateBooking('t1', 'b1', { version: 3, status: 'CANCELLED' }, 'user-1'),
    200,
    booking,
    { path: `${BASE}/b1`, method: 'PATCH', body: { version: 3, status: 'CANCELLED' } },
  ],
  [
    'clear with an explicit null',
    () => updateBooking('t1', 'b1', { version: 3, expenseId: null, origin: null }, 'user-1'),
    200,
    booking,
    { path: `${BASE}/b1`, method: 'PATCH', body: { version: 3, expenseId: null, origin: null } },
  ],
  [
    'delete',
    () => deleteBooking('t1', 'b1', 'user-1'),
    204,
    undefined,
    { path: `${BASE}/b1`, method: 'DELETE', body: undefined },
  ],
])('%s', async (_name, call, status, body, expected) => {
  answer(status, body);
  await call();
  expect(sent()).toEqual(expected);
});

describe('what it accepts as a booking', () => {
  it('fills what a server leaves out with null', () => {
    const minimal = {
      id: 'b',
      category: 'OTHER',
      status: 'PLANNED',
      title: 'T',
      version: 0,
      canDelete: false,
      expenseDeleted: false,
    };
    expect(asBooking(minimal)).toMatchObject({
      provider: null,
      durationMinutes: null,
      activity: null,
      expense: null,
    });
  });

  it.each([
    ['an unknown category', { ...booking, category: 'HOTEL' }],
    ['an unknown status', { ...booking, status: 'DONE' }],
    ['a title that is not text', { ...booking, title: 3 }],
    ['a version that is not a number', { ...booking, version: '3' }],
    ['no canDelete', { ...booking, canDelete: undefined }],
    ['a link without a title', { ...booking, activity: { id: 'a' } }],
    ['a duration that is not a number', { ...booking, durationMinutes: 'long' }],
    ['text that is a number', { ...booking, notes: 5 }],
    ['not an object', 'booking'],
  ])('refuses %s', (_name, value) => {
    expect(() => asBooking(value)).toThrow(expect.objectContaining({ kind: 'invalid_response' }));
  });

  it('treats a list that is not a list as unreadable', async () => {
    answer(200, { items: 'no' });
    await expect(listBookings('t1')).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('treats an unreadable booking in a successful create as an uncertain outcome', async () => {
    answer(201, { id: 'x' });
    await expect(
      createBooking('t1', { category: 'OTHER', title: 'T' }, 'user-1'),
    ).rejects.toMatchObject({
      kind: 'invalid_response',
    });
  });
});

describe('what it says about a refusal', () => {
  it('carries the field, the code and the message of a 422, and no value', async () => {
    answer(422, {
      code: 'validation_failed',
      detail: 'Validation failed.',
      errors: [
        { field: 'startTime', code: 'nonexistent_local_time', message: 'does not exist' },
        { field: 'origin', code: 'not_allowed_for_category', message: 'not used' },
      ],
    });
    await expect(
      createBooking('t1', { category: 'OTHER', title: 'T' }, 'user-1'),
    ).rejects.toMatchObject({
      status: 422,
      code: 'validation_failed',
      fieldErrors: [
        { field: 'startTime', code: 'nonexistent_local_time', message: 'does not exist' },
        { field: 'origin', code: 'not_allowed_for_category', message: 'not used' },
      ],
    });
  });

  it('carries the current booking of a 409', async () => {
    answer(409, { code: 'booking_changed', detail: 'changed', current: booking });
    const error = await updateBooking('t1', 'b1', { version: 1, title: 'x' }, 'user-1').catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ status: 409, code: 'booking_changed', current: booking });
  });

  it.each([
    [404, 'booking_not_found'],
    [409, 'booking_limit_reached'],
  ])('carries the code %s %s', async (status, code) => {
    answer(status, { code, detail: 'x' });
    await expect(deleteBooking('t1', 'b1', 'user-1')).rejects.toMatchObject({ status, code });
  });

  it('puts no value of the request in the message', async () => {
    answer(422, { detail: 'Validation failed.', errors: [] });
    const error = await createBooking(
      't1',
      { category: 'OTHER', title: 'T', confirmationRef: 'SECRET-REF', notes: 'private note' },
      'user-1',
    ).catch((e: unknown) => e as Error);
    expect(JSON.stringify(error)).not.toMatch(/SECRET-REF|private note/);
    expect((error as Error).message).toBe('Validation failed.');
  });
});

it('sends nothing for another account', async () => {
  await expect(deleteBooking('t1', 'b1', 'user-2')).rejects.toMatchObject({
    kind: 'session_changed',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('never retries a write that got no answer', async () => {
  fetchMock.mockRejectedValue(new TypeError('offline'));
  await expect(
    createBooking('t1', { category: 'OTHER', title: 'T' }, 'user-1'),
  ).rejects.toMatchObject({
    kind: 'network',
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('gives up on a write after its deadline', async () => {
  jest.useFakeTimers();
  try {
    (supabase.auth.getSession as jest.Mock).mockReturnValue(new Promise(() => {}));
    const result = expect(deleteBooking('t1', 'b1', 'user-1')).rejects.toMatchObject({
      kind: 'timeout',
    });
    await jest.advanceTimersByTimeAsync(BOOKING_WRITE_DEADLINE_MS);
    await result;
  } finally {
    jest.useRealTimers();
  }
});

describe('privacy of what the server sends back', () => {
  const SENTINEL = 'REJECTED-SENTINEL-VALUE';
  const input = {
    category: 'OTHER',
    title: 'T',
    confirmationRef: SENTINEL,
    notes: SENTINEL,
  } as const;

  it('keeps a rejected value out of a 422, even when the problem body echoes it', async () => {
    answer(422, {
      code: 'validation_failed',
      detail: `Validation failed for ${SENTINEL}`,
      errors: [
        {
          field: 'confirmationRef',
          code: 'too_long',
          message: `too long: ${SENTINEL}`,
          rejectedValue: SENTINEL,
          value: SENTINEL,
        },
      ],
      rejectedValue: SENTINEL,
    });
    const error = (await createBooking('t1', input, 'user-1').catch((e: unknown) => e)) as Error;
    expect(error).toMatchObject({ status: 422 });
    for (const field of (error as unknown as { fieldErrors: object[] }).fieldErrors) {
      expect(Object.keys(field).sort()).toEqual(['code', 'field', 'message']);
    }
    expect(Object.keys(error)).not.toContain('rejectedValue');
    expect(JSON.stringify(error)).not.toContain('rejectedValue');
  });

  it('keeps an echoed value out of a 409 problem, apart from the current booking', async () => {
    answer(409, {
      code: 'booking_changed',
      detail: 'changed',
      current: booking,
      requested: { notes: SENTINEL },
      rejectedValue: SENTINEL,
    });
    const error = (await updateBooking('t1', 'b1', { version: 1, notes: SENTINEL }, 'user-1').catch(
      (e: unknown) => e,
    )) as Error;
    expect(error).toMatchObject({ status: 409, code: 'booking_changed' });
    expect(JSON.stringify(error)).not.toContain(SENTINEL);
  });
});

describe('the account it acts for', () => {
  it.each([
    ['list', () => listBookings('t1', undefined, 'user-2')],
    ['create', () => createBooking('t1', { category: 'OTHER', title: 'T' }, 'user-2')],
    ['update', () => updateBooking('t1', 'b1', { version: 1, title: 'x' }, 'user-2')],
  ])('sends nothing for %s when the session is another account', async (_name, call) => {
    await expect(call()).rejects.toMatchObject({ kind: 'session_changed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a read for the account it was asked for', async () => {
    answer(200, { items: [] });
    await listBookings('t1', undefined, 'user-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

it('leaves out the keys that are undefined in a PATCH, and keeps null and the version', async () => {
  answer(200, booking);
  await updateBooking(
    't1',
    'b1',
    { version: 3, title: undefined, notes: null, status: 'BOOKED', origin: undefined },
    'user-1',
  );
  expect(sent().body).toEqual({ version: 3, notes: null, status: 'BOOKED' });
  expect(Object.keys(sent().body)).not.toContain('title');
});

describe('a write that fails is never sent twice', () => {
  it.each([500, 502, 503])('after a %s', async (status) => {
    answer(status, { detail: 'x' });
    await expect(
      createBooking('t1', { category: 'OTHER', title: 'T' }, 'user-1'),
    ).rejects.toMatchObject({ status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockClear();
    answer(status, { detail: 'x' });
    await expect(deleteBooking('t1', 'b1', 'user-1')).rejects.toMatchObject({ status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('after a 401 it asks for a new token once at most (the shared client), never more', async () => {
    (supabase.auth.refreshSession as jest.Mock).mockResolvedValue({
      data: { session: { access_token: 'fresh', user: { id: 'user-1' } } },
      error: null,
    });
    fetchMock.mockImplementation(async () => new Response(null, { status: 401 }));
    await expect(
      updateBooking('t1', 'b1', { version: 1, title: 'x' }, 'user-1'),
    ).rejects.toBeDefined();
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(2);
  });
});
