import {
  ACTIVITY_WRITE_DEADLINE_MS,
  createActivity,
  deleteActivity,
  listActivities,
  reorderActivities,
  updateActivity,
  type ActivityDto,
} from './activities';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const activity: ActivityDto = {
  id: 'a1',
  tripId: 't1',
  title: 'Dinner',
  description: null,
  category: 'FOOD_AND_DRINK',
  date: '2099-03-13',
  startTime: '23:00',
  endTime: '01:00',
  locationName: null,
  address: null,
  place: null,
  status: 'PLANNED',
  position: 0,
  version: 3,
  createdBy: { userId: 'user-1', displayName: 'Ana' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const fetchMock = jest.fn();
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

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

describe('activities API', () => {
  it('lists the items of a trip, with encoded ids', async () => {
    fetchMock.mockResolvedValue(json(200, { items: [activity] }));
    await expect(listActivities('t/1', undefined, 'user-1')).resolves.toEqual([activity]);
    expect(sent()).toEqual({ path: '/trips/t%2F1/activities', method: 'GET', body: undefined });
  });

  it.each([
    ['no items', {}],
    ['an unknown category', { items: [{ ...activity, category: 'SPA' }] }],
    ['an unknown status', { items: [{ ...activity, status: 'DONE' }] }],
    ['a missing version', { items: [{ ...activity, version: undefined }] }],
    ['a missing date key', { items: [{ ...activity, date: undefined }] }],
  ])('rejects an answer with %s as unreadable', async (_name, body) => {
    fetchMock.mockResolvedValue(json(200, body));
    await expect(listActivities('t1')).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  const place = {
    latitude: 38.691584,
    longitude: -9.215977,
    source: 'GEOAPIFY' as const,
    placeId: 'abc123',
    attribution: 'GeoNames (CC BY 4.0)',
  };

  it.each([
    ['no place property (an older server)', undefined, null],
    ['a null place', null, null],
    ['a whole place', place, place],
    [
      'a place without id or attribution at the limits',
      { ...place, latitude: -90, longitude: 180, placeId: null, attribution: null },
      { ...place, latitude: -90, longitude: 180, placeId: null, attribution: null },
    ],
  ])('reads an activity with %s', async (_name, sentPlace, read) => {
    fetchMock.mockResolvedValue(json(200, { items: [{ ...activity, place: sentPlace }] }));
    const [item] = await listActivities('t1');
    expect(item.place).toStrictEqual(read);
  });

  it.each([
    ['not an object', 'Lisbon'],
    ['empty', {}],
    ['half a pair', { ...place, longitude: undefined }],
    ['a text coordinate', { ...place, latitude: '38.7' }],
    ['a latitude out of range', { ...place, latitude: 90.5 }],
    ['a longitude out of range', { ...place, longitude: -181 }],
    ['an unknown source', { ...place, source: 'GOOGLE' }],
    ['a numeric id', { ...place, placeId: 5 }],
    ['a missing attribution key', { ...place, attribution: undefined }],
  ])('rejects a place that is %s as unreadable', async (_name, bad) => {
    fetchMock.mockResolvedValue(json(200, { items: [{ ...activity, place: bad }] }));
    await expect(listActivities('t1')).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('reads a saved Wikidata location (a QID as its id) like any other, and refuses an unknown source', async () => {
    const wikidata = {
      ...place,
      source: 'WIKIDATA' as const,
      placeId: 'Q243',
      attribution: 'Wikidata (CC0 1.0)',
    };
    fetchMock.mockResolvedValue(json(200, { items: [{ ...activity, place: wikidata }] }));
    const [item] = await listActivities('t1');
    expect(item.place).toStrictEqual(wikidata);
    fetchMock.mockResolvedValue(
      json(200, { items: [{ ...activity, place: { ...place, source: 'OTHER' } }] }),
    );
    await expect(listActivities('t1')).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('gives a write answer without a place property the same null', async () => {
    fetchMock.mockResolvedValue(json(200, { ...activity, place: undefined }));
    await expect(updateActivity('t1', 'a1', { version: 3 }, 'user-1')).resolves.toStrictEqual(
      activity,
    );
  });

  it('creates with exactly the given body', async () => {
    fetchMock.mockResolvedValue(json(201, activity));
    await expect(createActivity('t1', { title: 'Dinner' }, 'user-1')).resolves.toEqual(activity);
    expect(sent()).toEqual({
      path: '/trips/t1/activities',
      method: 'POST',
      body: { title: 'Dinner' },
    });
  });

  it('patches with the version and keeps explicit nulls', async () => {
    fetchMock.mockResolvedValue(json(200, activity));
    await updateActivity('t1', 'a1', { version: 3, date: null, startTime: null }, 'user-1');
    expect(sent()).toEqual({
      path: '/trips/t1/activities/a1',
      method: 'PATCH',
      body: { version: 3, date: null, startTime: null },
    });
  });

  it('reads the problem code of a conflict', async () => {
    fetchMock.mockResolvedValue(json(409, { code: 'activity_changed' }));
    await expect(updateActivity('t1', 'a1', { version: 1 }, 'user-1')).rejects.toMatchObject({
      kind: 'http',
      status: 409,
      code: 'activity_changed',
    });
  });

  it('puts an order, a null date included, and accepts 204', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await reorderActivities('t1', { date: null, activityIds: ['b', 'a'] }, 'user-1');
    expect(sent()).toEqual({
      path: '/trips/t1/activities/order',
      method: 'PUT',
      body: { date: null, activityIds: ['b', 'a'] },
    });
  });

  it('reads the code of a stale order', async () => {
    fetchMock.mockResolvedValue(json(409, { code: 'itinerary_changed' }));
    await expect(
      reorderActivities('t1', { date: '2099-03-12', activityIds: [] }, 'user-1'),
    ).rejects.toMatchObject({ status: 409, code: 'itinerary_changed' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('deletes without a body and accepts 204', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(deleteActivity('t1', 'a1', 'user-1')).resolves.toBeUndefined();
    expect(sent()).toEqual({
      path: '/trips/t1/activities/a1',
      method: 'DELETE',
      body: undefined,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not send another account's order", async () => {
    await expect(
      reorderActivities('t1', { date: null, activityIds: [] }, 'user-2'),
    ).rejects.toMatchObject({ kind: 'session_changed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not send another account's write", async () => {
    await expect(createActivity('t1', { title: 'x' }, 'user-2')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives up after the deadline without sending again', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockReturnValue(new Promise(() => {}));
      const result = expect(createActivity('t1', { title: 'x' }, 'user-1')).rejects.toMatchObject({
        kind: 'timeout',
      });
      await jest.advanceTimersByTimeAsync(ACTIVITY_WRITE_DEADLINE_MS);
      await result;
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
