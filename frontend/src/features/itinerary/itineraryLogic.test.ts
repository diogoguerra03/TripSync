import type { ActivityDto } from '@/api/activities';

import { dayOf, groupActivities, isOvernight, tripDays } from './grouping';
import { itineraryHref, newActivityHref } from './hrefs';
import {
  buildChanges,
  buildCreate,
  emptyValues,
  mapActivityFieldErrors,
  normalizeTimeText,
  sanitizeTimeInput,
  toValues,
  validateActivity,
  type ActivityField,
  type ActivityValues,
} from './validation';
import { pinFor } from '@/features/places/pin';

const activity = (id: string, over: Partial<ActivityDto> = {}): ActivityDto => ({
  id,
  tripId: 't1',
  title: id,
  description: null,
  category: 'OTHER',
  date: '2099-03-12',
  startTime: null,
  endTime: null,
  locationName: null,
  address: null,
  place: null,
  status: 'PLANNED',
  position: 0,
  version: 0,
  createdBy: { userId: 'user-1', displayName: 'Ana' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});
const ids = (items: ActivityDto[]) => items.map((a) => a.id);

describe('tripDays', () => {
  it('lists every day, across a month and a leap day', () => {
    expect(tripDays('2028-02-28', '2028-03-01')).toEqual([
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
  });
  it('is empty for unusable dates and bounded for a very long range', () => {
    expect(tripDays('2028-03-02', '2028-03-01')).toEqual([]);
    expect(tripDays('nope', '2028-03-01')).toEqual([]);
    expect(tripDays('2000-01-01', '2100-01-01')).toHaveLength(366);
  });
});

describe('groupActivities', () => {
  const all = [
    activity('late', { startTime: '18:00', position: 0 }),
    activity('untimed-2', { position: 5 }),
    activity('early-b', { startTime: '09:00', position: 3 }),
    activity('early-a', { startTime: '09:00', position: 1 }),
    activity('untimed-1', { position: 2 }),
    activity('idea-2', { date: null, position: 1 }),
    activity('idea-1', { date: null, position: 0 }),
    activity('after', { date: '2099-04-01' }),
    activity('before', { date: '2099-01-01' }),
    activity('done', { status: 'COMPLETED', startTime: '10:00' }),
  ];
  const grouped = groupActivities(all, '2099-03-12', '2099-03-14');

  it('orders timed by start then position, and untimed by position', () => {
    const day = dayOf(grouped, '2099-03-12');
    // A completed activity keeps its place.
    expect(ids(day.timed)).toEqual(['early-a', 'early-b', 'done', 'late']);
    expect(ids(day.untimed)).toEqual(['untimed-1', 'untimed-2']);
  });
  it('separates unscheduled and out-of-range ones', () => {
    expect(ids(grouped.unscheduled)).toEqual(['idea-1', 'idea-2']);
    expect(grouped.outside.map((d) => d.date)).toEqual(['2099-01-01', '2099-04-01']);
    expect(grouped.days.has('2099-04-01')).toBe(false);
  });
  it('answers an empty day', () => {
    expect(dayOf(grouped, '2099-03-13')).toEqual({ date: '2099-03-13', timed: [], untimed: [] });
  });
});

it('knows when an end is on the next day', () => {
  expect(isOvernight('23:00', '01:00')).toBe(true);
  expect(isOvernight('09:00', '10:00')).toBe(false);
  expect(isOvernight('09:00', null)).toBe(false);
});

it('builds itinerary addresses', () => {
  expect(itineraryHref('t1')).toBe('/trips/t1?section=itinerary');
  expect(itineraryHref('t1', '2099-03-13')).toBe('/trips/t1?section=itinerary&day=2099-03-13');
  expect(newActivityHref('t1', null, null)).toBe('/trips/t1/activities/new');
  expect(newActivityHref('t1', '2099-03-13', '2099-03-13')).toBe(
    '/trips/t1/activities/new?date=2099-03-13&day=2099-03-13',
  );
});

describe('time text', () => {
  it.each([
    ['9:30', '09:30'],
    ['930', '09:30'],
    ['0930', '09:30'],
    ['23:59', '23:59'],
    ['9', '9'],
    ['', ''],
  ])('normalises %s', (typed, expected) => {
    expect(normalizeTimeText(typed)).toBe(expected);
  });
  it('keeps only digits and one colon', () => {
    expect(sanitizeTimeInput('1a2::3-45')).toBe('12:34');
  });
});

const context = { tripStart: '2099-03-12', tripEnd: '2099-03-18', previousDate: null };
const values = (over: Partial<ActivityValues> = {}): ActivityValues => ({
  ...emptyValues('2099-03-13'),
  title: 'Dinner',
  ...over,
});
const errorsOf = (over: Partial<ActivityValues>, previousDate: string | null = null) =>
  validateActivity(values(over), { ...context, previousDate });

describe('validateActivity', () => {
  it('accepts a valid activity, scheduled or not, overnight included', () => {
    expect(errorsOf({})).toEqual({});
    expect(errorsOf({ date: null })).toEqual({});
    expect(errorsOf({ startTime: '23:00', endTime: '01:00' })).toEqual({});
  });

  it.each<[string, Partial<ActivityValues>, ActivityField]>([
    ['a blank title', { title: '   ' }, 'title'],
    ['a long title', { title: 'x'.repeat(101) }, 'title'],
    ['an invisible title', { title: '​' }, 'title'],
    ['a long description', { description: 'x'.repeat(2001) }, 'description'],
    ['a long location', { locationName: 'x'.repeat(101) }, 'locationName'],
    ['a long address', { address: 'x'.repeat(301) }, 'address'],
    ['a missing date', { date: '' }, 'date'],
    ['an impossible date', { date: '2099-02-30' }, 'date'],
    ['a date before the trip', { date: '2099-03-11' }, 'date'],
    ['a date after the trip', { date: '2099-03-19' }, 'date'],
    ['a time past midnight', { startTime: '24:00' }, 'startTime'],
    ['an end without a start', { endTime: '10:00' }, 'endTime'],
    ['an end equal to the start', { startTime: '10:00', endTime: '10:00' }, 'endTime'],
  ])('refuses %s', (_name, over, field) => {
    expect(errorsOf(over)[field]).toBeTruthy();
  });

  it('counts code points, not UTF-16 units', () => {
    expect(errorsOf({ title: '🎉'.repeat(100) })).toEqual({});
  });

  it('keeps an out-of-range date the activity already had, but no other', () => {
    expect(errorsOf({ date: '2099-04-01' }, '2099-04-01')).toEqual({});
    expect(errorsOf({ date: '2099-04-02' }, '2099-04-01').date).toBeTruthy();
  });

  it('does not check the times of an unscheduled activity', () => {
    expect(errorsOf({ date: null, startTime: '9', endTime: '9' })).toEqual({});
  });
});

describe('request bodies', () => {
  it('leaves blank optional fields out of a create, and never sends times without a date', () => {
    expect(buildCreate(values({ title: '  Dinner  ', date: null, startTime: '10:00' }))).toEqual({
      title: 'Dinner',
      category: 'OTHER',
    });
    expect(buildCreate(values({ startTime: '930', description: ' a\r\nb ' }))).toEqual({
      title: 'Dinner',
      category: 'OTHER',
      description: 'a\nb',
      date: '2099-03-13',
      startTime: '09:30',
    });
  });

  const base = activity('a', {
    title: 'Dinner',
    description: 'Fish',
    startTime: '20:00',
    endTime: '22:00',
    locationName: 'Harbour',
  });

  it('sends nothing when nothing differs, whitespace aside', () => {
    expect(buildChanges(base, { ...toValues(base), title: ' Dinner ' })).toBeNull();
  });

  it('sends only what changed, with null to clear', () => {
    expect(
      buildChanges(base, { ...toValues(base), description: '  ', category: 'FOOD_AND_DRINK' }),
    ).toEqual({ description: null, category: 'FOOD_AND_DRINK' });
    expect(buildChanges(base, { ...toValues(base), endTime: '' })).toEqual({ endTime: null });
  });

  it('sends no place for other edits, and an explicit null when the address leaves the pin', () => {
    const placed = {
      ...base,
      locationName: 'Tower',
      address: 'Av. Brasilia',
      place: {
        latitude: 38.691584,
        longitude: -9.215977,
        source: 'GEOAPIFY' as const,
        placeId: null,
        attribution: null,
      },
    };

    expect(buildChanges(placed, toValues(placed))).toBeNull();
    expect(buildChanges(placed, { ...toValues(placed), title: 'New' })).toStrictEqual({
      title: 'New',
    });
    expect(buildChanges(placed, { ...toValues(placed), address: 'Rua Augusta' })).toStrictEqual({
      address: 'Rua Augusta',
      place: null,
    });
  });

  const pinPlace = {
    latitude: 1,
    longitude: 2,
    source: 'GEOAPIFY' as const,
    placeId: null,
    attribution: null,
  };

  it('creates without a pin that its address has left', () => {
    const pin = pinFor(pinPlace, 'Tower', 'Av. Brasilia');
    const values = { ...emptyValues(null), title: 't', locationName: 'Tower', pin };

    expect(buildCreate({ ...values, address: 'Elsewhere' })).not.toHaveProperty('place');
    expect(buildCreate({ ...values, address: 'Av. Brasilia' }).place).toEqual(pinPlace);
  });

  it('sends a pin that never had text when the last text goes, so the server keeps it', () => {
    // The server has the name another member gave; this form still holds the textless pin.
    const named = { ...base, locationName: 'Theirs', address: null, place: pinPlace };
    const values = {
      ...toValues(named),
      locationName: '',
      pin: pinFor(pinPlace, '', ''),
    };

    expect(buildChanges(named, values)).toStrictEqual({ locationName: null, place: pinPlace });
  });

  it('clears the times when unscheduling', () => {
    expect(buildChanges(base, { ...toValues(base), date: null })).toEqual({
      date: null,
      startTime: null,
      endTime: null,
    });
  });

  it('maps server field errors, and keeps unknown ones apart', () => {
    expect(
      mapActivityFieldErrors([
        { field: 'date', message: 'must be within the trip dates' },
        { field: 'version', message: 'is required' },
      ]),
    ).toEqual({
      errors: { date: 'Date must be within the trip dates.' },
      other: ['version is required.'],
    });
  });
});
