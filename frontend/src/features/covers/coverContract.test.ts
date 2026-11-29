import { ApiError, apiFetch } from '@/api/client';
import { parseCover } from '@/api/coverData';
import { removeCover, searchCovers, selectCover } from '@/api/covers';
import { getTrip, listTrips } from '@/api/trips';
import { mapTrip } from '@/features/trips/mapTrip';

import { sizedImageUrl } from './coverImage';
import { describeCoverError } from './messages';
import { coverFixture as cover } from './testFixtures';

jest.mock('@/api/client', () => ({
  ...jest.requireActual('@/api/client'),
  apiFetch: jest.fn(),
}));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const fetchMock = apiFetch as jest.Mock;
const trip = {
  id: 't1',
  name: 'Spring',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2099-03-12',
  endDate: '2099-03-14',
};

beforeEach(() => fetchMock.mockReset());

describe('what of a cover is trusted', () => {
  it('keeps a whole cover, only its known fields', () => {
    expect(parseCover({ ...cover('p1'), downloadLocation: 'x' })).toEqual(cover('p1'));
    expect(parseCover({ ...cover('p1'), altText: null })?.altText).toBeNull();
    expect(parseCover({ ...cover('p1'), altText: 7 })?.altText).toBeNull();
  });

  it.each([
    ['provider', 'PEXELS'],
    ['photoId', 'a/b'],
    ['photoId', ''],
    ['photographerName', '  '],
    ['photographerName', null],
    ['imageUrl', 'http://images.unsplash.com/a'],
    ['imageUrl', 'https://images.unsplash.com.evil.test/a'],
    ['imageUrl', 'https://images.unsplash.com@evil.test/a'],
    ['imageUrl', 'https://images.unsplash.com:444/a'],
    ['imageUrl', 'https://plus.unsplash.com/a'],
    ['imageUrl', 'https://images.unsplash.com/a\\b'],
    ['imageUrl', 'https://images.unsplash.com/a b'],
    ['imageUrl', 'javascript:alert(1)'],
    ['photographerUrl', 'javascript:alert(1)'],
    ['photographerUrl', 'https://evil.test/@a'],
    ['photoUrl', 'data:text/html,x'],
    ['providerUrl', 'https://unsplash.com.evil.test/'],
    ['providerUrl', undefined],
  ])('drops a cover whose %s is %p', (field, value) => {
    expect(parseCover({ ...cover('p1'), [field]: value })).toBeNull();
  });

  it('bounds the id, the name and the addresses', () => {
    const long = 'a'.repeat(2000);
    expect(parseCover({ ...cover('p1'), photoId: 'a'.repeat(64) })).not.toBeNull();
    expect(parseCover({ ...cover('p1'), photoId: 'a'.repeat(65) })).toBeNull();
    expect(parseCover({ ...cover('p1'), photographerName: 'n'.repeat(401) })).toBeNull();
    expect(
      parseCover({ ...cover('p1'), imageUrl: `https://images.unsplash.com/${long}` }),
    ).toBeNull();
  });

  it('never makes a trip unreadable for its cover, and leaves older answers as they are', async () => {
    fetchMock.mockResolvedValue({
      items: [
        { ...trip, id: 'old' },
        { ...trip, id: 'none', cover: null },
        { ...trip, id: 'good', cover: cover('p1') },
        { ...trip, id: 'bad', cover: { ...cover('p1'), imageUrl: 'https://evil.test/a' } },
        { ...trip, id: 'odd', cover: 'nonsense' },
      ],
    });

    const trips = await listTrips();

    expect(trips.map((t) => [t.id, t.cover === undefined ? 'absent' : t.cover?.photoId])).toEqual([
      ['old', 'absent'],
      ['none', undefined],
      ['good', 'p1'],
      ['bad', undefined],
      ['odd', undefined],
    ]);
    expect(trips[3].cover).toBeNull();
    // A cover that is there but cannot be trusted is told apart from none, and from no field.
    expect(trips.map((t) => t.coverUnreadable === true)).toEqual([false, false, false, true, true]);
    expect(trips[0]).not.toHaveProperty('cover');
    expect(JSON.stringify(trips[3])).not.toContain('evil.test');
    // The app's own mark: what a server says of it is not taken.
    fetchMock.mockResolvedValue({ ...trip, cover: null, coverUnreadable: true });
    expect((await getTrip('t1')).coverUnreadable).toBeUndefined();
    fetchMock.mockResolvedValue({ ...trip, coverUnreadable: true });
    expect((await getTrip('t1')).coverUnreadable).toBeUndefined();
    expect(mapTrip(trips[2]).cover).toEqual(cover('p1'));
    expect(mapTrip(trips[1])).not.toHaveProperty('cover');

    fetchMock.mockResolvedValue({ ...trip, cover: cover('p2') });
    expect((await getTrip('t1')).cover?.photoId).toBe('p2');
  });
});

describe('image sizes', () => {
  it('asks the provider for a size and keeps ixid and the other parameters', () => {
    const url = 'https://images.unsplash.com/photo-1?ixid=M3w%3D&ixlib=rb-4.1.0&w=9999&q=100';

    expect(sizedImageUrl(url, 'card')).toBe(
      'https://images.unsplash.com/photo-1?ixid=M3w%3D&ixlib=rb-4.1.0&w=800&h=450&fit=crop&auto=format&q=75',
    );
    expect(sizedImageUrl('https://images.unsplash.com/photo-1', 'tile')).toBe(
      'https://images.unsplash.com/photo-1?w=400&h=225&fit=crop&auto=format&q=75',
    );
    expect(sizedImageUrl(url, 'wideBanner')).toContain('w=1600&h=686');
  });
});

describe('requests', () => {
  it('searches with a POST for the user, drops results that cannot be shown, bounds the pages', async () => {
    fetchMock.mockResolvedValue({
      items: [cover('a'), { ...cover('b'), imageUrl: 'http://x' }, null, cover('c')],
      page: 2,
      totalPages: 40,
    });

    const result = await searchCovers('t 1', { query: 'Lisbon', page: 2 }, undefined, 'user-1');

    expect(result.items.map((i) => i.photoId)).toEqual(['a', 'c']);
    expect(result.totalPages).toBe(5);
    expect(fetchMock).toHaveBeenCalledWith(
      '/trips/t%201/cover/search',
      expect.objectContaining({
        method: 'POST',
        json: { query: 'Lisbon', page: 2 },
        expectUserId: 'user-1',
      }),
    );
  });

  it.each([{}, { items: {} }, { items: [], page: 1 }, null])(
    'refuses an unreadable search answer %p',
    async (body) => {
      fetchMock.mockResolvedValue(body);
      await expect(
        searchCovers('t1', { query: 'ab', page: 1 }, undefined, 'u'),
      ).rejects.toMatchObject({ kind: 'invalid_response' });
    },
  );

  it('sends only the photo id to choose, and nothing to remove', async () => {
    fetchMock.mockResolvedValue({ ...trip, cover: cover('p1') });

    await selectCover('t1', 'p1', 'user-1');
    await removeCover('t1', 'user-1');

    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PUT', json: { photoId: 'p1' } });
    expect(Object.keys(fetchMock.mock.calls[0][1].json)).toEqual(['photoId']);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'DELETE', expectUserId: 'user-1' });
    expect(fetchMock.mock.calls[1][1].json).toBeUndefined();
  });

  it('checks the cover of a write’s answer like any other', async () => {
    fetchMock.mockResolvedValue({
      ...trip,
      cover: { ...cover('p1'), imageUrl: 'https://evil.test/a' },
    });

    expect((await selectCover('t1', 'p1', 'u')).cover).toBeNull();
    expect((await removeCover('t1', 'u')).cover).toBeNull();
  });
});

describe('what a refusal says', () => {
  const refusal = (code: string, retryAfterSeconds?: number) =>
    new ApiError('http', 503, 'server words', { code, retryAfterSeconds });

  it.each([
    ['cover_search_throttled', 42, 'Try again in 42 seconds.'],
    ['cover_search_quota_exhausted', 1800, 'Try again in about 30 minutes.'],
    ['cover_search_quota_exhausted', 3600, 'Try again in about an hour.'],
    ['cover_busy', 1, 'Cover photos are busy'],
    ['cover_unavailable', undefined, 'unavailable right now'],
    ['cover_photo_unavailable', undefined, 'Choose another one'],
  ])('%s with %p', (code, seconds, text) => {
    const message = describeCoverError(refusal(code, seconds), 'search');
    expect(message).toContain(text);
    expect(message).not.toContain('server words');
  });

  it('names being offline', () => {
    expect(describeCoverError(new ApiError('network', 0, 'x'), 'search')).toContain('connection');
  });
});
