import type { ActivityDto } from '@/api/activities';
import { ApiError } from '@/api/client';
import type { DayRoutesDto, RouteLegDto } from '@/api/routes';
import { routeData } from '@/features/maps/routeLayers';

import { groupActivities } from './grouping';
import {
  answers,
  describeRouteError,
  directionsUrl,
  formatDistance,
  formatDuration,
  formatWait,
  legProblem,
  legRetryAfter,
  pairKey,
  routeLines,
  routeRequest,
  routeSignature,
  routesView,
  routeStops,
  shortWarningText,
  warningText,
  type ModeChoices,
} from './routeLogic';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const at = (latitude: number, longitude: number) => ({
  latitude,
  longitude,
  source: 'GEOAPIFY' as const,
  placeId: null,
  attribution: null,
});
const activity = (id: string, over: Partial<ActivityDto> = {}): ActivityDto => ({
  id,
  tripId: 't1',
  title: id.toUpperCase(),
  description: null,
  category: 'OTHER',
  date: '2099-03-12',
  startTime: null,
  endTime: null,
  locationName: null,
  address: null,
  place: at(38.5, -9.25),
  status: 'PLANNED',
  position: 0,
  version: 0,
  createdBy: { userId: 'u', displayName: null },
  createdAt: '',
  updatedAt: '',
  ...over,
});
const [a, b, c] = [activity('a'), activity('b', { position: 1 }), activity('c', { position: 2 })];
const walking: ModeChoices = { mode: 'WALK', overrides: {} };

const leg = (from: ActivityDto, to: ActivityDto, over: Partial<RouteLegDto> = {}): RouteLegDto => ({
  fromActivityId: from.id,
  toActivityId: to.id,
  fromVersion: from.version,
  toVersion: to.version,
  mode: 'WALK',
  status: 'OK',
  distanceMeters: 500,
  durationSeconds: 400,
  geometry: {
    type: 'LineString',
    coordinates: [
      [0, 0],
      [1, 1],
    ],
  },
  warning: null,
  retryAfterSeconds: null,
  ...over,
});
const response = (legs: RouteLegDto[]): DayRoutesDto => ({
  date: '2099-03-12',
  legs,
  attribution: [{ text: 'x', url: 'https://x' }],
});

it('runs between the activities that are not cancelled, timed first, as the server does', () => {
  const day = groupActivities(
    [
      activity('untimed', { position: 0 }),
      activity('done', { startTime: '10:00', status: 'COMPLETED' }),
      activity('off', { startTime: '09:00', status: 'CANCELLED' }),
      activity('nowhere', { startTime: '11:00', place: null }),
      activity('early', { startTime: '08:00' }),
    ],
    '2099-03-12',
    '2099-03-12',
  ).days.get('2099-03-12')!;

  expect(routeStops(day).map((s) => s.id)).toEqual(['early', 'done', 'nowhere', 'untimed']);
});

describe('what makes calculated routes out of date', () => {
  const base = routeSignature([a, b, c]);

  it('is not an edit that routes do not depend on', () => {
    const edited = {
      ...b,
      title: 'Renamed',
      description: 'More',
      status: 'COMPLETED' as const,
      position: 7,
      version: 3,
      locationName: 'Elsewhere',
    };
    expect(routeSignature([a, edited, c])).toBe(base);
  });

  it.each([
    ['another order', [a, c, b]],
    ['one gone (deleted, moved or cancelled)', [a, c]],
    ['one more', [a, b, c, activity('d')]],
    ['a new position', [a, { ...b, place: at(38.6, -9.25) }, c]],
    ['another longitude', [a, { ...b, place: at(38.5, -9.2) }, c]],
    ['a removed location', [a, { ...b, place: null }, c]],
    ['a new start time', [a, { ...b, startTime: '09:00' }, c]],
    ['a new end time', [a, { ...b, endTime: '10:00' }, c]],
  ])('is %s', (_, stops) => {
    expect(routeSignature(stops)).not.toBe(base);
  });
});

it('asks for the day mode and only the legs that differ from it', () => {
  const choices: ModeChoices = {
    mode: 'WALK',
    overrides: { [pairKey('a', 'b')]: 'DRIVE', [pairKey('b', 'c')]: 'WALK', gone: 'DRIVE' },
  };
  expect(routeRequest('2099-03-12', [a, b, c], choices)).toEqual({
    date: '2099-03-12',
    mode: 'WALK',
    overrides: [{ fromActivityId: 'a', toActivityId: 'b', mode: 'DRIVE' }],
  });
});

it('accepts only an answer about the same legs, versions and modes', () => {
  const stops = [a, b, c];
  const good = [leg(a, b), leg(b, c)];
  expect(answers(response(good), stops, walking)).toBe(true);
  for (const legs of [
    [leg(a, b)],
    [leg(a, b), leg(a, c)],
    [leg(a, b), leg(b, c, { toVersion: 4 })],
    [leg(a, b, { fromVersion: 1 }), leg(b, c)],
    [leg(a, b, { mode: 'DRIVE' }), leg(b, c)],
  ]) {
    expect(answers(response(legs), stops, walking)).toBe(false);
  }
});

it('shows nothing calculated once the itinerary changed, and no line for it', () => {
  const result = {
    response: response([leg(a, b)]),
    signature: routeSignature([a, b]),
    receivedAt: 0,
  };
  expect(routesView([a, b], walking, result).legs[0].leg).not.toBeNull();

  const view = routesView([b, a], walking, result);
  expect(view.stale).toBe(true);
  expect(view.legs).toMatchObject([{ leg: null, outdated: true }]);
  expect(routeLines(view)).toEqual([]);
});

it('keeps the legs whose mode did not change, and brings one back with its mode', () => {
  const result = {
    response: response([leg(a, b), leg(b, c)]),
    signature: routeSignature([a, b, c]),
    receivedAt: 0,
  };
  const changed = routesView(
    [a, b, c],
    { mode: 'WALK', overrides: { [pairKey('a', 'b')]: 'DRIVE' } },
    result,
  );
  expect(changed.modeChanged).toBe(true);
  expect(changed.legs.map((l) => [l.mode, l.leg !== null, l.outdated])).toEqual([
    ['DRIVE', false, true],
    ['WALK', true, false],
  ]);
  expect(routeLines(changed).map((l) => l.key)).toEqual([pairKey('b', 'c')]);
  expect(routesView([a, b, c], walking, result).modeChanged).toBe(false);
});

it('draws no line where there is no geometry', () => {
  const result = {
    response: response([
      leg(a, b, { geometry: null, distanceMeters: 0, durationSeconds: 0 }),
      leg(b, c, {
        status: 'NO_ROUTE',
        geometry: null,
        distanceMeters: null,
        durationSeconds: null,
      }),
    ]),
    signature: routeSignature([a, b, c]),
    receivedAt: 0,
  };
  expect(routeLines(routesView([a, b, c], walking, result))).toEqual([]);
});

it('says why a leg has no figures', () => {
  const view = (status: RouteLegDto['status'], from = a) =>
    legProblem({
      key: 'k',
      from,
      to: b,
      mode: 'WALK',
      overridden: false,
      outdated: false,
      leg: leg(from, b, { status }),
    });
  expect(view('OK')).toBeNull();
  expect(view('MISSING_LOCATION', { ...a, place: null })).toBe('Add a location to A');
  expect(view('TOO_FAR')).toBe('Too far to walk');
  for (const status of ['NO_ROUTE', 'PROVIDER_ERROR', 'BUSY', 'USER_LIMIT', 'DAILY_LIMIT']) {
    expect(view(status as RouteLegDto['status'])).toBeTruthy();
  }
});

it('waits for the shortest time a refused leg was given', () => {
  expect(legRetryAfter(response([leg(a, b)]))).toBeNull();
  expect(
    legRetryAfter(
      response([leg(a, b, { retryAfterSeconds: 90 }), leg(b, c, { retryAfterSeconds: 30 })]),
    ),
  ).toBe(30);
});

it('writes distances, durations, waits and warnings', () => {
  expect([4, 456, 999, 1250, 12_340, 230_400].map(formatDistance)).toEqual([
    '4 m',
    '460 m',
    '1000 m',
    '1.3 km',
    '12.3 km',
    '230 km',
  ]);
  expect([0, 59, 61, 3600, 5400].map(formatDuration)).toEqual([
    '0 min',
    '1 min',
    '2 min',
    '1 h',
    '1 h 30 min',
  ]);
  expect([45, 600, 80_000].map(formatWait)).toEqual(['45 s', '10 min', 'about 23 h']);
  expect(warningText({ type: 'OVERLAP', availableSeconds: -1800, requiredSeconds: null })).toBe(
    'These activities overlap by 30 min',
  );
  expect(
    warningText({ type: 'INSUFFICIENT_TIME', availableSeconds: 600, requiredSeconds: 840 }),
  ).toBe('Not enough time: 10 min free, about 14 min needed');
});

it.each([
  ['OVERLAP', -1800, null, '30 min overlap'],
  ['OVERLAP', -30, null, '1 min overlap'],
  ['INSUFFICIENT_TIME', 300, 1140, '14 min short'],
  // The same minutes the full sentence gives: 5 free, 19 needed.
  ['INSUFFICIENT_TIME', 359, 1081, '14 min short'],
  ['INSUFFICIENT_TIME', -600, 3600, '1 h short'],
  ['INSUFFICIENT_TIME', 600, null, 'Not enough time'],
] as const)('writes a %s warning of %i s in a few words', (type, available, required, words) => {
  expect(shortWarningText({ type, availableSeconds: available, requiredSeconds: required })).toBe(
    words,
  );
});

it('names what went wrong', () => {
  const http = (status: number, code?: string) => new ApiError('http', status, 'x', { code });
  expect(describeRouteError(new ApiError('timeout', 0, 'x'))).toContain('too long');
  expect(describeRouteError(new ApiError('network', 0, 'x'))).toContain('connection');
  expect(describeRouteError(http(409, 'itinerary_changed'))).toContain('changed');
  expect(describeRouteError(http(429))).toContain('Too many');
  expect(describeRouteError(http(422))).toContain('31');
  expect(describeRouteError(http(503, 'routing_busy'))).toContain('busy');
  expect(describeRouteError(http(503, 'routing_unavailable'))).toContain('not available');
  expect(describeRouteError(new Error('boom'))).not.toContain('boom');
});

it('links to directions between stored positions only', () => {
  const to = { ...b, place: at(38.7, -9.1) };
  expect(directionsUrl(a, to, 'transit')).toBe(
    'https://www.google.com/maps/dir/?api=1&origin=38.5%2C-9.25&destination=38.7%2C-9.1&travelmode=transit',
  );
  expect(directionsUrl({ ...a, place: null }, to, 'walking')).toBeNull();
  expect(directionsUrl(a, { ...b, place: null }, 'walking')).toBeNull();
});

it('keeps a line across the antimeridian short', () => {
  const data = routeData([
    {
      key: 'k',
      mode: 'DRIVE',
      coordinates: [
        [179.9, 0],
        [-179.9, 0],
      ],
    },
  ]);
  expect(data.features[0].geometry.coordinates[1][0]).toBeCloseTo(180.1);
  expect(data.features[0].properties).toEqual({ key: 'k', mode: 'DRIVE' });
});
