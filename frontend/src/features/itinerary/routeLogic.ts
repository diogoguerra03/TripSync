import type { ActivityDto, PlaceDto } from '@/api/activities';
import { ApiError } from '@/api/client';
import type {
  DayRoutesDto,
  RouteLegDto,
  RouteMode,
  RoutePosition,
  RouteRequest,
  RouteWarning,
} from '@/api/routes';

import type { DayActivities } from './grouping';

/** The server's limit of overrides in one request. */
const MAX_OVERRIDES = 30;

/**
 * What a day's legs run between, as the server derives it: the activities that are not cancelled,
 * in itinerary order. One without a location stays, and breaks the chain there.
 */
export const routeStops = (day: DayActivities): ActivityDto[] =>
  [...day.timed, ...day.untimed].filter((a) => a.status !== 'CANCELLED');

export const pairKey = (fromId: string, toId: string) => `${fromId}>${toId}`;

/**
 * All that a day's routes depend on: which activities, in which order, where and when. Not the
 * version, which any edit changes (a title) and a reorder does not.
 */
export const routeSignature = (stops: readonly ActivityDto[]) =>
  JSON.stringify(
    stops.map((a) => [
      a.id,
      a.place?.latitude ?? null,
      a.place?.longitude ?? null,
      a.startTime,
      a.endTime,
    ]),
  );

export type ModeChoices = { mode: RouteMode; overrides: Readonly<Record<string, RouteMode>> };

export const legMode = (choices: ModeChoices, key: string): RouteMode =>
  choices.overrides[key] ?? choices.mode;

const pairs = (stops: readonly ActivityDto[]) =>
  stops.slice(1).map((to, i) => {
    const from = stops[i];
    return { key: pairKey(from.id, to.id), from, to };
  });

export function routeRequest(
  date: string,
  stops: readonly ActivityDto[],
  choices: ModeChoices,
): RouteRequest {
  const overrides = pairs(stops)
    .filter(({ key }) => legMode(choices, key) !== choices.mode)
    .slice(0, MAX_OVERRIDES)
    .map(({ key, from, to }) => ({
      fromActivityId: from.id,
      toActivityId: to.id,
      mode: legMode(choices, key),
    }));
  return { date, mode: choices.mode, overrides };
}

/**
 * Whether an answer is about the itinerary the request was made from: the same legs, between the
 * same versions, in the modes asked for. If not, one side had a change the other had not.
 */
export function answers(
  response: DayRoutesDto,
  stops: readonly ActivityDto[],
  choices: ModeChoices,
): boolean {
  const expected = pairs(stops);
  return (
    response.legs.length === expected.length &&
    expected.every(({ key, from, to }, i) => {
      const leg = response.legs[i];
      return (
        leg.fromActivityId === from.id &&
        leg.toActivityId === to.id &&
        leg.fromVersion === from.version &&
        leg.toVersion === to.version &&
        leg.mode === legMode(choices, key)
      );
    })
  );
}

export type CalculatedRoutes = { response: DayRoutesDto; signature: string; receivedAt: number };

/**
 * The longest the server keeps a calculated route. Older than this, what is on screen may be asked
 * for again.
 */
export const ROUTE_FRESH_MS = 24 * 60 * 60 * 1000;

export type LegView = {
  key: string;
  from: ActivityDto;
  to: ActivityDto;
  /** The mode chosen now. */
  mode: RouteMode;
  overridden: boolean;
  /** The calculated leg, only while it is about the itinerary and the mode as they are now. */
  leg: RouteLegDto | null;
  /** There is a figure for this leg, but for something that has changed since. */
  outdated: boolean;
};

export type RoutesView = {
  legs: LegView[];
  /** The itinerary changed: nothing calculated is shown. */
  stale: boolean;
  /** Some leg was calculated in another mode than the one chosen now. */
  modeChanged: boolean;
};

export function routesView(
  stops: readonly ActivityDto[],
  choices: ModeChoices,
  result: CalculatedRoutes | null,
): RoutesView {
  const stale = result !== null && result.signature !== routeSignature(stops);
  let modeChanged = false;
  const legs = pairs(stops).map(({ key, from, to }, i): LegView => {
    const mode = legMode(choices, key);
    // Same signature: the same activities in the same places, so the legs line up.
    const calculated = result && !stale ? (result.response.legs[i] ?? null) : null;
    const otherMode = calculated !== null && calculated.mode !== mode;
    if (otherMode) modeChanged = true;
    return {
      key,
      from,
      to,
      mode,
      overridden: key in choices.overrides,
      leg: otherMode ? null : calculated,
      outdated: stale || otherMode,
    };
  });
  return { legs, stale, modeChanged };
}

const RETRIABLE = new Set(['PROVIDER_ERROR', 'BUSY', 'USER_LIMIT', 'DAILY_LIMIT']);
export const isRetriable = (leg: RouteLegDto | null) => leg !== null && RETRIABLE.has(leg.status);

/** The shortest wait any refused leg was given, if any. */
export function legRetryAfter(response: DayRoutesDto): number | null {
  const waits = response.legs.flatMap((l) => (l.retryAfterSeconds ? [l.retryAfterSeconds] : []));
  return waits.length > 0 ? Math.min(...waits) : null;
}

export type RouteLine = { key: string; mode: RouteMode; coordinates: RoutePosition[] };

export const routeLines = (view: RoutesView): RouteLine[] =>
  view.legs.flatMap(({ key, mode, leg }) =>
    leg?.geometry ? [{ key, mode, coordinates: leg.geometry.coordinates }] : [],
  );

export const MODE_LABEL: Record<RouteMode, string> = { WALK: 'Walking', DRIVE: 'Driving' };

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${meters < 10 ? Math.round(meters) : Math.round(meters / 10) * 10} m`;
  const km = meters / 1000;
  return `${km < 100 ? km.toFixed(1) : Math.round(km)} km`;
}

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

export const formatDuration = (seconds: number) => formatMinutes(Math.ceil(seconds / 60));

/** The warning in a few words; `warningText` says it in full. */
export function shortWarningText(warning: RouteWarning): string {
  if (warning.type === 'OVERLAP') return `${formatDuration(-warning.availableSeconds)} overlap`;
  // From the same rounded minutes as the full sentence, so that the two agree.
  const free = Math.max(0, Math.floor(warning.availableSeconds / 60));
  const short = Math.ceil((warning.requiredSeconds ?? 0) / 60) - free;
  return short > 0 ? `${formatMinutes(short)} short` : 'Not enough time';
}

export function warningText(warning: RouteWarning): string {
  if (warning.type === 'OVERLAP') {
    return `These activities overlap by ${formatDuration(-warning.availableSeconds)}`;
  }
  const free = formatMinutes(Math.max(0, Math.floor(warning.availableSeconds / 60)));
  return `Not enough time: ${free} free, about ${formatDuration(warning.requiredSeconds ?? 0)} needed`;
}

/** Why a calculated leg has no figures. `OK` has them. */
export function legProblem({ leg, from, to, mode }: LegView): string | null {
  if (!leg) return null;
  switch (leg.status) {
    case 'OK':
      return null;
    case 'NO_ROUTE':
      return 'No route found';
    case 'MISSING_LOCATION': {
      const missing = [from, to].filter((a) => !a.place).map((a) => a.title);
      return missing.length > 0 ? `Add a location to ${missing.join(' and ')}` : 'Location missing';
    }
    case 'TOO_FAR':
      return `Too far to ${mode === 'WALK' ? 'walk' : 'drive'}`;
    case 'PROVIDER_ERROR':
      return "Couldn't calculate";
    case 'BUSY':
      return 'Route service busy';
    case 'USER_LIMIT':
      return 'Your route limit is reached';
    case 'DAILY_LIMIT':
      return "Today's route limit is reached";
  }
}

export function formatWait(seconds: number): string {
  if (seconds < 90) return `${seconds} s`;
  if (seconds < 5400) return `${Math.ceil(seconds / 60)} min`;
  return `about ${Math.ceil(seconds / 3600)} h`;
}

export const CHANGED_WHILE_CALCULATING_MESSAGE =
  'Itinerary changed while calculating. Update routes to try again.';

export function describeRouteError(error: unknown): string {
  if (!(error instanceof ApiError)) return "Couldn't calculate the routes. Try again.";
  switch (error.kind) {
    case 'timeout':
      return 'Calculating the routes took too long. Try again.';
    case 'network':
      return "Couldn't reach TripSync. Check your connection and try again.";
    case 'invalid_response':
      return 'The answer could not be read. Try again.';
  }
  if (error.status === 409) return CHANGED_WHILE_CALCULATING_MESSAGE;
  if (error.status === 429) return 'Too many route requests.';
  if (error.status === 422) return 'Routes can be calculated for days with up to 31 activities.';
  if (error.status === 503) {
    return error.code === 'routing_busy'
      ? 'The route service is busy. Try again shortly.'
      : 'Route calculation is not available right now.';
  }
  return "Couldn't calculate the routes. Try again.";
}

const point = (place: PlaceDto) => encodeURIComponent(`${place.latitude},${place.longitude}`);

/**
 * Directions on Google Maps between two stored positions, opened only when the user follows the
 * link. `null` where either activity has no location.
 */
export function directionsUrl(
  from: ActivityDto,
  to: ActivityDto,
  travel: 'walking' | 'driving' | 'transit',
): string | null {
  if (!from.place || !to.place) return null;
  return `https://www.google.com/maps/dir/?api=1&origin=${point(from.place)}&destination=${point(to.place)}&travelmode=${travel}`;
}
