import type { ActivityDto } from '@/api/activities';
import {
  dayOf,
  groupActivities,
  tripDays,
  type DayActivities,
} from '@/features/itinerary/grouping';

/** What the map shows: one day of the itinerary, or everything in it. */
export type MapScope = 'day' | 'trip';

/** Where in the itinerary an entry is: on a day of the trip, without a day, or outside its dates. */
export type MapWhen = 'day' | 'unscheduled' | 'outside';

/** An activity that has a location. */
export type MapEntry = {
  activityId: string;
  /** 1, 2, 3... in the order the itinerary shows them, among those on the map. */
  number: number;
  title: string;
  locationName: string | null;
  date: string | null;
  when: MapWhen;
  completed: boolean;
  latitude: number;
  longitude: number;
};

/** One marker: every entry at exactly the same coordinates. */
export type MapPlace = {
  key: string;
  latitude: number;
  longitude: number;
  entries: MapEntry[];
};

export type MapContent = {
  entries: MapEntry[];
  places: MapPlace[];
  /** Activities in scope that have no usable location. */
  withoutLocation: number;
  /** Locations too close to a pole for a Web Mercator map. They are kept, only not drawn. */
  beyondMap: number;
};

/** The latitude where a Web Mercator map ends. */
export const MERCATOR_MAX_LATITUDE = 85.051129;

const isCoordinate = (value: unknown, limit: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

/** Whether a map can draw the activity's location (cancelled activities are never drawn). */
export function isDrawable({ place, status }: Pick<ActivityDto, 'place' | 'status'>): boolean {
  return (
    status !== 'CANCELLED' &&
    place !== null &&
    isCoordinate(place.latitude, MERCATOR_MAX_LATITUDE) &&
    isCoordinate(place.longitude, 180)
  );
}

/** MapLibre takes longitude first. */
export const toLngLat = (point: { latitude: number; longitude: number }): [number, number] => [
  point.longitude,
  point.latitude,
];

type Dates = { startDate: string; endDate: string };
type Scoped = { activity: ActivityDto; when: MapWhen };

/** The activities of the scope, in the order the itinerary shows them. */
function inScope(
  activities: readonly ActivityDto[],
  { startDate, endDate }: Dates,
  scope: MapScope,
  day: string | null,
): Scoped[] {
  const itinerary = groupActivities(activities, startDate, endDate);
  const of = (group: DayActivities, when: MapWhen) =>
    [...group.timed, ...group.untimed].map((activity) => ({ activity, when }));
  if (scope === 'day') return day ? of(dayOf(itinerary, day), 'day') : [];
  return [
    ...tripDays(startDate, endDate).flatMap((date) => of(dayOf(itinerary, date), 'day')),
    ...itinerary.unscheduled.map((activity) => ({ activity, when: 'unscheduled' as const })),
    ...itinerary.outside.flatMap((group) => of(group, 'outside')),
  ];
}

/**
 * The markers of an itinerary, from the activities already loaded. Cancelled activities are left
 * out; nothing is ever placed from the text of a location.
 */
export function deriveMapContent(
  activities: readonly ActivityDto[],
  dates: Dates,
  scope: MapScope,
  day: string | null,
): MapContent {
  const entries: MapEntry[] = [];
  const places = new Map<string, MapPlace>();
  let withoutLocation = 0;
  let beyondMap = 0;
  for (const { activity, when } of inScope(activities, dates, scope, day)) {
    if (activity.status === 'CANCELLED') continue;
    const { place } = activity;
    if (!place || !isCoordinate(place.latitude, 90) || !isCoordinate(place.longitude, 180)) {
      withoutLocation += 1;
      continue;
    }
    if (Math.abs(place.latitude) > MERCATOR_MAX_LATITUDE) {
      beyondMap += 1;
      continue;
    }
    const entry: MapEntry = {
      activityId: activity.id,
      number: entries.length + 1,
      title: activity.title,
      locationName: activity.locationName,
      date: activity.date,
      when,
      completed: activity.status === 'COMPLETED',
      latitude: place.latitude,
      longitude: place.longitude,
    };
    entries.push(entry);
    // Stored coordinates have six decimals; the same ones share a marker and are not moved.
    const key = `${place.latitude.toFixed(6)},${place.longitude.toFixed(6)}`;
    const shared = places.get(key);
    if (shared) shared.entries.push(entry);
    else {
      places.set(key, {
        key,
        latitude: place.latitude,
        longitude: place.longitude,
        entries: [entry],
      });
    }
  }
  return { entries, places: [...places.values()], withoutLocation, beyondMap };
}

export type Bounds = [[number, number], [number, number]];

/**
 * The smallest south-west / north-east box around the points, as MapLibre takes it. Longitudes go
 * round: when the short way crosses the antimeridian the eastern edge is written past 180.
 */
export function boundsOf(
  points: readonly { latitude: number; longitude: number }[],
): Bounds | null {
  if (points.length === 0) return null;
  const latitudes = points.map((p) => p.latitude);
  const longitudes = points.map((p) => p.longitude).sort((a, b) => a - b);
  // The box starts after the widest empty stretch of longitude.
  let west = longitudes[0];
  let east = longitudes[longitudes.length - 1];
  let widest = west + 360 - east;
  for (let i = 1; i < longitudes.length; i += 1) {
    const gap = longitudes[i] - longitudes[i - 1];
    if (gap > widest) {
      widest = gap;
      west = longitudes[i];
      east = longitudes[i - 1] + 360;
    }
  }
  return [
    [west, Math.min(...latitudes)],
    [east, Math.max(...latitudes)],
  ];
}
