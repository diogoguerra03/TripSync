import type { ActivityDto, PlaceDto } from '@/api/activities';

import { DEFAULT_MAP_STYLE_URL, mapStyleUrl } from './config';
import { boundsOf, deriveMapContent, toLngLat, type MapScope } from './markers';
import { mapSupported } from './TripMap';

const dates = { startDate: '2099-03-12', endDate: '2099-03-14' };

const place = (latitude: number, longitude: number): PlaceDto => ({
  latitude,
  longitude,
  source: 'GEOAPIFY',
  placeId: null,
  attribution: null,
});

const activity = (id: string, over: Partial<ActivityDto> = {}): ActivityDto => ({
  id,
  tripId: 't1',
  title: `Title ${id}`,
  description: null,
  category: 'OTHER',
  date: '2099-03-12',
  startTime: null,
  endTime: null,
  locationName: null,
  address: null,
  place: place(38, -9),
  status: 'PLANNED',
  position: 0,
  version: 0,
  createdBy: { userId: 'u', displayName: null },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

const derive = (list: ActivityDto[], scope: MapScope = 'day', day: string | null = '2099-03-12') =>
  deriveMapContent(list, dates, scope, day);
const ids = (list: ActivityDto[], scope: MapScope = 'day', day?: string) =>
  derive(list, scope, day).entries.map((e) => e.activityId);

const mixed = [
  activity('later', { startTime: '15:00', place: place(1, 1) }),
  activity('untimed-b', { position: 2, place: place(2, 2) }),
  activity('early', { startTime: '08:00', place: place(3, 3) }),
  activity('untimed-a', { position: 1, place: place(4, 4) }),
  activity('second-day', { date: '2099-03-13', place: place(5, 5) }),
  activity('idea', { date: null, place: place(6, 6) }),
  activity('before', { date: '2099-03-01', place: place(7, 7) }),
  activity('after', { date: '2099-04-01', place: place(8, 8) }),
];

it('shows the selected day in the order the itinerary does, numbered', () => {
  expect(derive(mixed).entries.map((e) => [e.number, e.activityId])).toEqual([
    [1, 'early'],
    [2, 'later'],
    [3, 'untimed-a'],
    [4, 'untimed-b'],
  ]);
  expect(ids(mixed, 'day', '2099-03-13')).toEqual(['second-day']);
  expect(ids(mixed, 'day', '2099-03-14')).toEqual([]);
  expect(derive(mixed, 'day', null).entries).toEqual([]);
});

it('shows the whole trip: its days, then unscheduled, then outside the dates', () => {
  const { entries } = derive(mixed, 'trip');
  expect(entries.map((e) => [e.activityId, e.when])).toEqual([
    ['early', 'day'],
    ['later', 'day'],
    ['untimed-a', 'day'],
    ['untimed-b', 'day'],
    ['second-day', 'day'],
    ['idea', 'unscheduled'],
    ['before', 'outside'],
    ['after', 'outside'],
  ]);
  expect(entries.map((e) => e.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});

it('leaves cancelled activities out, keeps completed ones and counts those without a location', () => {
  const content = derive([
    activity('cancelled', { status: 'CANCELLED', position: 0 }),
    activity('cancelled-no-place', { status: 'CANCELLED', place: null, position: 1 }),
    activity('done', { status: 'COMPLETED', position: 2 }),
    activity('manual', { place: null, locationName: 'Belem', address: 'Lisbon', position: 3 }),
  ]);
  expect(content.entries.map((e) => [e.activityId, e.completed, e.number])).toEqual([
    ['done', true, 1],
  ]);
  expect(content.withoutLocation).toBe(1);
});

it.each([
  [Number.NaN, 0],
  [0, Number.POSITIVE_INFINITY],
  [90.5, 0],
  [0, -180.5],
  ['38' as unknown as number, 0],
])('never passes the coordinates %p, %p to a map', (latitude, longitude) => {
  const content = derive([activity('bad', { place: place(latitude, longitude) })]);
  expect(content.places).toEqual([]);
  expect(content.withoutLocation).toBe(1);
});

it('keeps a location beyond the Mercator map out of the markers and says how many', () => {
  const content = derive([
    activity('pole', { place: place(89, 10) }),
    activity('south', { place: place(-86, 10), position: 1 }),
    activity('edge', { place: place(85, 10), position: 2 }),
  ]);
  expect(content.entries.map((e) => e.activityId)).toEqual(['edge']);
  expect(content.beyondMap).toBe(2);
  expect(content.withoutLocation).toBe(0);
});

it('draws up to the edges and numbers only what it draws', () => {
  const content = derive([
    activity('out', { place: place(85.0512, 0) }),
    activity('top', { place: place(85.051129, 180), position: 1 }),
    activity('none', { place: null, position: 2 }),
    activity('bottom', { place: place(-85.051129, -180), position: 3 }),
  ]);
  expect(content.entries.map((e) => [e.activityId, e.number])).toEqual([
    ['top', 1],
    ['bottom', 2],
  ]);
  expect(content.beyondMap).toBe(1);
});

it('does not depend on the order the activities arrive in', () => {
  expect(derive([...mixed].reverse(), 'trip')).toEqual(derive(mixed, 'trip'));
});

it('gives identical coordinates one marker and moves none of them', () => {
  const content = derive([
    activity('a', { place: place(38.5, -9.5) }),
    activity('b', { place: place(38.5, -9.5), position: 1 }),
    activity('near', { place: place(38.500001, -9.5), position: 2 }),
  ]);
  expect(content.places.map((p) => p.entries.map((e) => e.activityId))).toEqual([
    ['a', 'b'],
    ['near'],
  ]);
  expect(content.places.map((p) => [p.latitude, p.longitude])).toEqual([
    [38.5, -9.5],
    [38.500001, -9.5],
  ]);
});

it('gives MapLibre longitude first', () => {
  expect(toLngLat({ latitude: 38.7, longitude: -9.2 })).toEqual([-9.2, 38.7]);
});

const point = (latitude: number, longitude: number) => ({ latitude, longitude });

it.each([
  ['nothing', [], null],
  [
    'one point',
    [point(1, 2)],
    [
      [2, 1],
      [2, 1],
    ],
  ],
  [
    'distant points',
    [point(40, -74), point(35, 139), point(51, 0)],
    [
      [-74, 35],
      [139, 51],
    ],
  ],
  [
    'both sides of the antimeridian',
    [point(-17, 179), point(-18, -179)],
    [
      [179, -18],
      [181, -17],
    ],
  ],
  [
    'a wider set across the antimeridian',
    [point(0, 170), point(0, -170), point(0, -160)],
    [
      [170, 0],
      [200, 0],
    ],
  ],
])('frames %s', (_, points, bounds) => {
  expect(boundsOf(points)).toEqual(bounds);
});

it('takes only an https style address and falls back to Positron', () => {
  expect(mapStyleUrl(undefined)).toBe(DEFAULT_MAP_STYLE_URL);
  expect(mapStyleUrl('')).toBe(DEFAULT_MAP_STYLE_URL);
  expect(mapStyleUrl('javascript:alert(1)')).toBe(DEFAULT_MAP_STYLE_URL);
  expect(mapStyleUrl('http://example.test/s')).toBe(DEFAULT_MAP_STYLE_URL);
  expect(mapStyleUrl('https://tiles.openfreemap.org/styles/liberty')).toBe(
    'https://tiles.openfreemap.org/styles/liberty',
  );
});

it('offers no map on native, where this project resolves the fallback', () => {
  expect(mapSupported).toBe(false);
});
