import { supabase } from '@/lib/supabase';

import { ApiError } from './client';
import { isUncertainOutcome } from './describeError';
import {
  CREATE_TRIP_DEADLINE_MS,
  createTrip,
  deleteTrip,
  DELETE_TRIP_DEADLINE_MS,
  getTrip,
  listTrips,
  updateTrip,
  UPDATE_TRIP_DEADLINE_MS,
  type CreateTripInput,
  type TripDto,
} from './trips';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() },
  },
}));

const auth = supabase.auth as unknown as {
  getSession: jest.Mock;
  refreshSession: jest.Mock;
  signOut: jest.Mock;
};
const fetchMock = jest.fn();

const trip: TripDto = {
  id: '7c0d5f6e-1c3b-4d1f-9a55-0a1f4a7d2b11',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
  description: null,
  ownerId: 'u1',
  createdAt: '2026-11-21T10:00:00Z',
  updatedAt: '2026-11-21T10:00:00Z',
};
const input: CreateTripInput = {
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
};

function json(status: number, body?: unknown, type = 'application/problem+json') {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'content-type': type },
  });
}
const ok = (status: number, body: unknown) => json(status, body, 'application/json');
const init = (call = 0) => fetchMock.mock.calls[call][1] as RequestInit;

beforeEach(() => {
  jest.resetAllMocks();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  auth.getSession.mockResolvedValue({ data: { session: { access_token: 'tok-1' } }, error: null });
  auth.signOut.mockResolvedValue({ error: null });
});

describe('listTrips', () => {
  it('GETs /trips with the bearer token and unwraps items', async () => {
    fetchMock.mockResolvedValue(ok(200, { items: [trip] }));
    await expect(listTrips()).resolves.toEqual([trip]);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/trips$/);
    expect(init().method ?? 'GET').toBe('GET');
    expect(new Headers(init().headers).get('Authorization')).toBe('Bearer tok-1');
  });

  it('returns an empty list', async () => {
    fetchMock.mockResolvedValue(ok(200, { items: [] }));
    await expect(listTrips()).resolves.toEqual([]);
  });

  it('rejects a response that is not the expected shape', async () => {
    fetchMock.mockResolvedValue(ok(200, { items: [{ id: 1 }] }));
    await expect(listTrips()).rejects.toMatchObject({ kind: 'invalid_response' });
    fetchMock.mockResolvedValue(ok(200, { trips: [] }));
    await expect(listTrips()).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});

describe('getTrip', () => {
  it('GETs /trips/{id} with the id encoded', async () => {
    fetchMock.mockResolvedValue(ok(200, trip));
    await expect(getTrip(trip.id)).resolves.toEqual(trip);
    expect(fetchMock.mock.calls[0][0]).toMatch(new RegExp(`/api/v1/trips/${trip.id}$`));
    await getTrip('a/b').catch(() => {});
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/trips\/a%2Fb$/);
  });

  it('maps 404 to an http ApiError (the same answer for another user trip)', async () => {
    fetchMock.mockResolvedValue(json(404, { title: 'Not Found', detail: 'Trip not found.' }));
    const error = await getTrip(trip.id).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: 'http', status: 404, detail: 'Trip not found.' });
  });
});

describe('createTrip', () => {
  it('POSTs the JSON body with the bearer token and returns the created trip', async () => {
    fetchMock.mockResolvedValue(ok(201, trip));
    await expect(createTrip(input)).resolves.toEqual(trip);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/trips$/);
    expect(init().method).toBe('POST');
    expect(JSON.parse(init().body as string)).toEqual(input);
    const headers = new Headers(init().headers);
    expect(headers.get('Authorization')).toBe('Bearer tok-1');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('maps a 400 problem+json to field errors', async () => {
    fetchMock.mockResolvedValue(
      json(400, {
        title: 'Bad Request',
        errors: [
          { field: 'name', message: 'must not be blank' },
          { field: 'endDate', message: 'must not be before startDate' },
        ],
      }),
    );
    const error = (await createTrip(input).catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(400);
    expect(error.fieldErrors).toEqual([
      { field: 'name', message: 'must not be blank' },
      { field: 'endDate', message: 'must not be before startDate' },
    ]);
  });

  it('is not retried after a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(createTrip(input)).rejects.toMatchObject({ kind: 'network' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is not retried after a 5xx', async () => {
    fetchMock.mockResolvedValue(json(503, { title: 'Unavailable' }));
    await expect(createTrip(input)).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is not retried after a timeout', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_url: string, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      const pending = createTrip(input).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(16_000);
      expect(await pending).toMatchObject({ kind: 'timeout' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  describe('overall deadline', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('rejects with a timeout when reading the session never answers, and sends nothing', async () => {
      let answer!: (value: unknown) => void;
      auth.getSession.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const pending = createTrip(input).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(CREATE_TRIP_DEADLINE_MS + 1);
      const error = await pending;
      expect(error).toMatchObject({ kind: 'timeout' });
      expect(isUncertainOutcome(error)).toBe(true);

      // The session read finishing late must not start the POST.
      answer({ data: { session: { access_token: 'tok-1' } }, error: null });
      await jest.advanceTimersByTimeAsync(1_000);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('aborts the request that is in flight and does not send a second one', async () => {
      let signal: AbortSignal | undefined;
      fetchMock.mockImplementation(
        (_url: string, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            signal = options.signal ?? undefined;
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      // A deadline shorter than the 15 s per-request timeout, so only the deadline can end this.
      const pending = createTrip(input, undefined, undefined, 5_000).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(4_999);
      expect(signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(2);
      expect(await pending).toMatchObject({ kind: 'timeout' });
      expect(signal?.aborted).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not re-send after a 401 once the deadline has passed', async () => {
      fetchMock.mockResolvedValueOnce(json(401));
      let refreshed!: (value: unknown) => void;
      auth.refreshSession.mockReturnValue(new Promise((resolve) => (refreshed = resolve)));
      const pending = createTrip(input).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(CREATE_TRIP_DEADLINE_MS + 1);
      expect(await pending).toMatchObject({ kind: 'timeout' });
      refreshed({ data: { session: { access_token: 'tok-2' } }, error: null });
      await jest.advanceTimersByTimeAsync(1_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('a caller abort also aborts the request', async () => {
      let signal: AbortSignal | undefined;
      fetchMock.mockImplementation(
        (_url: string, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            signal = options.signal ?? undefined;
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      const caller = new AbortController();
      const pending = createTrip(input, caller.signal).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(10);
      caller.abort();
      await pending;
      expect(signal?.aborted).toBe(true);
    });

    it('a normal answer clears the deadline timer', async () => {
      fetchMock.mockResolvedValue(ok(201, trip));
      await expect(createTrip(input)).resolves.toEqual(trip);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  it('re-sends once with a fresh token after a 401 (the request was rejected before processing)', async () => {
    fetchMock.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(ok(201, trip));
    auth.refreshSession.mockResolvedValue({
      data: { session: { access_token: 'tok-2' } },
      error: null,
    });
    await expect(createTrip(input)).resolves.toEqual(trip);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new Headers(init(1).headers).get('Authorization')).toBe('Bearer tok-2');
  });

  it('ends the session when the 401 repeats, without a third attempt', async () => {
    fetchMock.mockResolvedValue(json(401));
    auth.refreshSession.mockResolvedValue({
      data: { session: { access_token: 'tok-2' } },
      error: null,
    });
    await expect(createTrip(input)).rejects.toMatchObject({ kind: 'session_expired' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(auth.signOut).toHaveBeenCalled();
  });

  it('rejects an answer that is not a trip', async () => {
    fetchMock.mockResolvedValue(ok(201, { id: 'x' }));
    await expect(createTrip(input)).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  describe('which failures leave the outcome unknown', () => {
    const failure = async () => createTrip(input).catch((e: unknown) => e);

    it('a 2xx with an unreadable body is uncertain, whatever the status was', async () => {
      fetchMock.mockResolvedValue(new Response('<html>', { status: 201 }));
      const error = await failure();
      expect(error).toMatchObject({ kind: 'invalid_response', status: 201 });
      expect(isUncertainOutcome(error)).toBe(true);
    });

    it('a 2xx with the wrong shape is uncertain', async () => {
      fetchMock.mockResolvedValue(ok(200, { items: [] }));
      expect(isUncertainOutcome(await failure())).toBe(true);
    });

    it.each([500, 502, 503, 504])('HTTP %i is uncertain and sent only once', async (status) => {
      fetchMock.mockResolvedValue(json(status, { title: 'Server' }));
      expect(isUncertainOutcome(await failure())).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('a network error is uncertain', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
      expect(isUncertainOutcome(await failure())).toBe(true);
    });

    it.each([400, 401, 403, 404, 409, 422, 429])(
      'HTTP %i is a definitive answer',
      async (status) => {
        fetchMock.mockResolvedValue(json(status, { title: 'No' }));
        auth.refreshSession.mockResolvedValue({
          data: { session: { access_token: 'tok-1' } },
          error: null,
        });
        const error = await failure();
        expect(error).toBeInstanceOf(ApiError);
        expect(isUncertainOutcome(error)).toBe(false);
      },
    );
  });
});

describe('getTrip with expectUserId', () => {
  it('refuses to send when the stored session belongs to someone else', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { access_token: 'tok-1', user: { id: 'u2' } } },
      error: null,
    });
    await expect(getTrip(trip.id, undefined, 'u1')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends when the session is the expected user', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { access_token: 'tok-1', user: { id: 'u1' } } },
      error: null,
    });
    fetchMock.mockResolvedValue(ok(200, trip));
    await expect(getTrip(trip.id, undefined, 'u1')).resolves.toEqual(trip);
  });

  it('rejects a 200 that is not a trip as invalid_response', async () => {
    fetchMock.mockResolvedValue(ok(200, { id: 1 }));
    await expect(getTrip(trip.id)).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});

describe('updateTrip', () => {
  it('PATCHes only the given fields to /trips/{id} and returns the whole trip', async () => {
    const updated = { ...trip, name: 'Renamed' };
    fetchMock.mockResolvedValue(ok(200, updated));
    await expect(updateTrip(trip.id, { name: 'Renamed' })).resolves.toEqual(updated);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toMatch(new RegExp(`/api/v1/trips/${trip.id}$`));
    expect(init().method).toBe('PATCH');
    expect(JSON.parse(init().body as string)).toEqual({ name: 'Renamed' });
    expect(new Headers(init().headers).get('Authorization')).toBe('Bearer tok-1');
  });

  it('sends description: null to clear the description', async () => {
    fetchMock.mockResolvedValue(ok(200, trip));
    await updateTrip(trip.id, { description: null });
    expect(JSON.parse(init().body as string)).toEqual({ description: null });
  });

  it('maps a 400 problem+json to field errors and a 404 to an http error, without retrying', async () => {
    fetchMock.mockResolvedValue(
      json(400, {
        title: 'Bad Request',
        errors: [{ field: 'startDate', message: 'must not be after endDate' }],
      }),
    );
    const error = (await updateTrip(trip.id, { startDate: '2028-01-01' }).catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(error.fieldErrors).toEqual([
      { field: 'startDate', message: 'must not be after endDate' },
    ]);
    fetchMock.mockResolvedValue(json(404, { title: 'Not Found' }));
    await expect(updateTrip(trip.id, { name: 'x' })).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is not retried after a network error or a 5xx, and both are uncertain', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const network = await updateTrip(trip.id, { name: 'x' }).catch((e: unknown) => e);
    expect(network).toMatchObject({ kind: 'network' });
    expect(isUncertainOutcome(network)).toBe(true);
    fetchMock.mockResolvedValue(json(503));
    const server = await updateTrip(trip.id, { name: 'x' }).catch((e: unknown) => e);
    expect(isUncertainOutcome(server)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('treats a 200 with an unreadable body as an uncertain outcome', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }));
    const error = await updateTrip(trip.id, { name: 'x' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'invalid_response' });
    expect(isUncertainOutcome(error)).toBe(true);
  });

  it('has an overall deadline that aborts the request', async () => {
    jest.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      fetchMock.mockImplementation(
        (_url: string, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            signal = options.signal ?? undefined;
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      const pending = updateTrip(trip.id, { name: 'x' }, undefined, undefined, 5_000).catch(
        (e: unknown) => e,
      );
      await jest.advanceTimersByTimeAsync(5_001);
      expect(await pending).toMatchObject({ kind: 'timeout' });
      expect(signal?.aborted).toBe(true);
      expect(UPDATE_TRIP_DEADLINE_MS).toBeGreaterThan(0);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('deleteTrip', () => {
  it('DELETEs /trips/{id} and resolves with nothing on 204', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(deleteTrip(trip.id)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toMatch(new RegExp(`/api/v1/trips/${trip.id}$`));
    expect(init().method).toBe('DELETE');
    expect(init().body).toBeUndefined();
    expect(new Headers(init().headers).get('Authorization')).toBe('Bearer tok-1');
  });

  it('maps 404 to an http error and 5xx / network to uncertain outcomes, never retrying', async () => {
    fetchMock.mockResolvedValue(json(404, { title: 'Not Found' }));
    await expect(deleteTrip(trip.id)).rejects.toMatchObject({ kind: 'http', status: 404 });
    fetchMock.mockResolvedValue(json(500));
    expect(isUncertainOutcome(await deleteTrip(trip.id).catch((e: unknown) => e))).toBe(true);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(isUncertainOutcome(await deleteTrip(trip.id).catch((e: unknown) => e))).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('refuses to send for another account (expectUserId)', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { access_token: 'tok-1', user: { id: 'u2' } } },
      error: null,
    });
    await expect(deleteTrip(trip.id, undefined, 'u1')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('has an overall deadline: nothing is sent when the session read never answers', async () => {
    jest.useFakeTimers();
    try {
      auth.getSession.mockReturnValue(new Promise(() => {}));
      const pending = deleteTrip(trip.id, undefined, undefined, 5_000).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(5_001);
      expect(await pending).toMatchObject({ kind: 'timeout' });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(DELETE_TRIP_DEADLINE_MS).toBeGreaterThan(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
