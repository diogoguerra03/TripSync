import { ApiError, apiFetch } from './client';

export const ROUTE_MODES = ['WALK', 'DRIVE'] as const;
export const ROUTE_LEG_STATUSES = [
  'OK',
  'NO_ROUTE',
  'MISSING_LOCATION',
  'TOO_FAR',
  'PROVIDER_ERROR',
  'BUSY',
  'USER_LIMIT',
  'DAILY_LIMIT',
] as const;
export const ROUTE_WARNING_TYPES = ['OVERLAP', 'INSUFFICIENT_TIME'] as const;

export type RouteMode = (typeof ROUTE_MODES)[number];
export type RouteLegStatus = (typeof ROUTE_LEG_STATUSES)[number];

/** `availableSeconds` is the free time between the two; negative when they overlap. */
export type RouteWarning = {
  type: (typeof ROUTE_WARNING_TYPES)[number];
  availableSeconds: number;
  requiredSeconds: number | null;
};

/** Longitude first, as GeoJSON has it. */
export type RoutePosition = [number, number];

export type RouteLegDto = {
  fromActivityId: string;
  toActivityId: string;
  fromVersion: number;
  toVersion: number;
  mode: RouteMode;
  status: RouteLegStatus;
  /** `null` unless `status` is `OK`; so are the duration and the geometry. */
  distanceMeters: number | null;
  durationSeconds: number | null;
  /** Also `null` when the two positions are the same. */
  geometry: { type: 'LineString'; coordinates: RoutePosition[] } | null;
  warning: RouteWarning | null;
  retryAfterSeconds: number | null;
};

export type RouteCredit = { text: string; url: string };

export type DayRoutesDto = { date: string; legs: RouteLegDto[]; attribution: RouteCredit[] };

export type RouteOverride = { fromActivityId: string; toActivityId: string; mode: RouteMode };

export type RouteRequest = { date: string; mode: RouteMode; overrides: RouteOverride[] };

/**
 * The server may need about 17 s (12 s to start its provider calls, then one last call of 5 s), plus
 * its database work and the way there and back. Well above that, so that an answer already paid for
 * is not thrown away.
 */
export const ROUTE_TIMEOUT_MS = 30_000;

/** The server simplifies each leg to 500 points; anything far beyond is not its answer. */
const MAX_POINTS = 2_000;
/** A day of 31 activities, the most the server calculates. */
const MAX_LEGS = 30;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isCount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const oneOf = (values: readonly string[], value: unknown) =>
  typeof value === 'string' && values.includes(value);

function isPosition(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Math.abs(value[0]) <= 180 &&
    Math.abs(value[1]) <= 90
  );
}

function isGeometry(value: unknown): boolean {
  if (value === null) return true;
  if (!record(value) || value.type !== 'LineString') return false;
  const { coordinates } = value;
  return (
    Array.isArray(coordinates) &&
    coordinates.length >= 2 &&
    coordinates.length <= MAX_POINTS &&
    coordinates.every(isPosition)
  );
}

function isWarning(value: unknown): boolean {
  if (value === null) return true;
  return (
    record(value) &&
    oneOf(ROUTE_WARNING_TYPES, value.type) &&
    typeof value.availableSeconds === 'number' &&
    Number.isFinite(value.availableSeconds) &&
    (value.requiredSeconds === null || isCount(value.requiredSeconds)) &&
    (value.type !== 'INSUFFICIENT_TIME' || isCount(value.requiredSeconds))
  );
}

function isLeg(value: unknown): value is RouteLegDto {
  if (!record(value)) return false;
  const ok = value.status === 'OK';
  return (
    typeof value.fromActivityId === 'string' &&
    typeof value.toActivityId === 'string' &&
    isCount(value.fromVersion) &&
    isCount(value.toVersion) &&
    oneOf(ROUTE_MODES, value.mode) &&
    oneOf(ROUTE_LEG_STATUSES, value.status) &&
    // A figure for a leg without a route would be a made-up one.
    (ok ? isCount(value.distanceMeters) : value.distanceMeters === null) &&
    (ok ? isCount(value.durationSeconds) : value.durationSeconds === null) &&
    (ok ? isGeometry(value.geometry) : value.geometry === null) &&
    isWarning(value.warning) &&
    (value.retryAfterSeconds === null || isCount(value.retryAfterSeconds))
  );
}

/** Only an https address is ever opened. */
function isCredit(value: unknown): value is RouteCredit {
  return (
    record(value) &&
    typeof value.text === 'string' &&
    value.text !== '' &&
    typeof value.url === 'string' &&
    value.url.startsWith('https://')
  );
}

function isDayRoutes(value: unknown, date: string): value is DayRoutesDto {
  if (!record(value) || value.date !== date) return false;
  const { legs, attribution } = value;
  return (
    Array.isArray(legs) &&
    legs.length <= MAX_LEGS &&
    legs.every(isLeg) &&
    Array.isArray(attribution) &&
    // Routes are never shown without their credits.
    attribution.length > 0 &&
    attribution.every(isCredit)
  );
}

/**
 * Calculates the routes of one day of a trip. It costs provider credits: only ever call it because
 * the user asked. Never retried here (a 401 is, as for every request, after refreshing the session).
 */
export async function calculateRoutes(
  tripId: string,
  input: RouteRequest,
  signal: AbortSignal | undefined,
  expectUserId: string,
): Promise<DayRoutesDto> {
  const body = await apiFetch<unknown>(`/trips/${encodeURIComponent(tripId)}/routes`, {
    method: 'POST',
    json: input,
    signal,
    expectUserId,
    timeoutMs: ROUTE_TIMEOUT_MS,
  });
  if (!isDayRoutes(body, input.date)) {
    throw new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
  }
  return body;
}
