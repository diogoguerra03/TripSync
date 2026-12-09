import type { ActivityDto } from '@/api/activities';

import { emptyMessage } from './mapEmpty';

const activity = (id: string, over: Partial<ActivityDto> = {}): ActivityDto => ({
  id,
  tripId: 't1',
  title: id,
  category: 'SIGHTSEEING',
  status: 'PLANNED',
  date: '2027-01-14',
  startTime: null,
  endTime: null,
  locationName: null,
  address: null,
  place: null,
  description: null,
  position: 0,
  version: 0,
  createdBy: { userId: 'u1', displayName: null },
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  ...over,
});

describe('what an empty itinerary map says', () => {
  it('does not blame locations on a day of only cancelled activities', () => {
    const cancelled = [activity('sintra', { status: 'CANCELLED' })];
    expect(emptyMessage(0, cancelled, 'day', '2027-01-14')).toBe(
      'Everything planned for this day was cancelled. Cancelled activities are not shown on the map.',
    );
  });

  it('says a day has nothing planned, rather than that locations are missing', () => {
    expect(emptyMessage(0, [activity('other', { date: '2027-01-13' })], 'day', '2027-01-14')).toBe(
      'Nothing is planned for this day yet.',
    );
    expect(emptyMessage(0, [], 'trip', null)).toBe('Nothing is planned for this trip yet.');
  });

  it('keeps the map’s own guidance when activities lack a location', () => {
    const mixed = [activity('a'), activity('b', { status: 'CANCELLED' })];
    expect(emptyMessage(1, mixed, 'day', '2027-01-14')).toBeUndefined();
  });
});
