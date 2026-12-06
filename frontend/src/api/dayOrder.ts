import { ApiError, apiFetch } from './client';
import { withDeadline } from './deadline';

export const DAY_ORDER_STATUSES = ['SUGGESTED', 'NO_IMPROVEMENT', 'NOT_APPLICABLE'] as const;
const REASONS = {
  SUGGESTED: [null],
  NO_IMPROVEMENT: ['NO_SHORTER_ORDER', 'SAVING_TOO_SMALL'],
  NOT_APPLICABLE: ['NOTHING_TO_REORDER', 'TRANSPORT_ACTIVITY', 'MISSING_LOCATION'],
} as const;
export const EXCLUDED_REASONS = [
  'TIMED',
  'CANCELLED',
  'COMPLETED',
  'TRANSPORT',
  'NO_LOCATION',
] as const;

export type DayOrderStatus = (typeof DAY_ORDER_STATUSES)[number];
export type DayOrderReason = Exclude<(typeof REASONS)[DayOrderStatus][number], null>;
export type ExcludedReason = (typeof EXCLUDED_REASONS)[number];

export type SnapshotEntry = { activityId: string; version: number };

export type DayOrderSuggestionDto = {
  date: string;
  status: DayOrderStatus;
  reason: DayOrderReason | null;
  blockingActivityIds: string[];
  /** The last timed activity, where the measured path starts. */
  anchorActivityId: string | null;
  method: 'EXACT' | 'HEURISTIC' | null;
  /** All the activities without a time of the day, as ordered now. */
  currentIds: string[];
  /** The same ids; equal to `currentIds` unless `SUGGESTED`. */
  proposedIds: string[];
  currentMeters: number | null;
  proposedMeters: number | null;
  savedMeters: number | null;
  savedPercent: number | null;
  distanceBasis: 'STRAIGHT_LINE';
  excluded: { activityId: string; reason: ExcludedReason }[];
  /** What this was computed from. Sent back unchanged to apply. */
  snapshot: SnapshotEntry[];
};

/** `APPLIED`: written. `ALREADY_IN_PLACE`: the day is in that order, which proves nothing more. */
export type ApplyOutcome = 'APPLIED' | 'ALREADY_IN_PLACE';

export type ApplyInput = { date: string; activityIds: string[]; snapshot: SnapshotEntry[] };

/** Far above the server's day: its request limit is 500 items. */
const MAX_ITEMS = 1_000;
export const DAY_ORDER_DEADLINE_MS = 20_000;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown) => typeof value === 'string' && value !== '';
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const isList = (value: unknown, item: (v: unknown) => boolean): value is unknown[] =>
  Array.isArray(value) && value.length <= MAX_ITEMS && value.every(item);
const isIdList = (value: unknown): value is string[] =>
  isList(value, isId) && new Set(value).size === value.length;

const unreadable = () =>
  new ApiError('invalid_response', 0, 'The server sent an unreadable response.');

function isSuggestion(value: unknown, date: string): value is DayOrderSuggestionDto {
  if (!record(value) || value.date !== date) return false;
  const { status, reason, currentIds, proposedIds, snapshot, method } = value;
  if (!(DAY_ORDER_STATUSES as readonly unknown[]).includes(status)) return false;
  if (!(REASONS[status as DayOrderStatus] as readonly unknown[]).includes(reason)) return false;
  if (
    !isIdList(value.blockingActivityIds) ||
    !(value.anchorActivityId === null || isId(value.anchorActivityId)) ||
    !isIdList(currentIds) ||
    !isIdList(proposedIds) ||
    value.distanceBasis !== 'STRAIGHT_LINE' ||
    !isList(
      value.excluded,
      (e) =>
        record(e) &&
        isId(e.activityId) &&
        (EXCLUDED_REASONS as readonly unknown[]).includes(e.reason),
    ) ||
    !isList(snapshot, (e) => record(e) && isId(e.activityId) && isCount(e.version))
  ) {
    return false;
  }
  // The proposal is an order of the same activities, all of them part of what it was made from.
  const taken = new Set((snapshot as SnapshotEntry[]).map((e) => e.activityId));
  const current = new Set(currentIds);
  if (
    taken.size !== snapshot.length ||
    proposedIds.length !== currentIds.length ||
    !proposedIds.every((id) => current.has(id)) ||
    !currentIds.every((id) => taken.has(id))
  ) {
    return false;
  }
  const same = proposedIds.every((id, i) => id === currentIds[i]);
  if (same === (status === 'SUGGESTED')) return false;
  const distances = [value.currentMeters, value.proposedMeters, value.savedMeters];
  if (status === 'NOT_APPLICABLE') {
    return method === null && [...distances, value.savedPercent].every((v) => v === null);
  }
  const percent = value.savedPercent;
  return (
    (method === 'EXACT' || method === 'HEURISTIC') &&
    distances.every(isCount) &&
    typeof percent === 'number' &&
    Number.isFinite(percent) &&
    percent >= 0 &&
    percent <= 100
  );
}

/**
 * Asks for a shorter order of one day. Writes nothing. Only ever called because the user asked, and
 * never retried here: the server limits how often it may be asked.
 */
export async function suggestDayOrder(
  tripId: string,
  input: { date: string; startActivityId?: string },
  signal: AbortSignal | undefined,
  expectUserId: string,
): Promise<DayOrderSuggestionDto> {
  const body = await withDeadline(
    (bounded) =>
      apiFetch<unknown>(`/trips/${encodeURIComponent(tripId)}/day-order-suggestions`, {
        method: 'POST',
        json: input,
        signal: bounded,
        expectUserId,
      }),
    signal,
    DAY_ORDER_DEADLINE_MS,
  );
  if (!isSuggestion(body, input.date)) throw unreadable();
  return body;
}

/** The only way a suggestion is written: the server compares `snapshot` under the trip's lock. */
export async function applyDayOrder(
  tripId: string,
  input: ApplyInput,
  expectUserId: string,
): Promise<ApplyOutcome> {
  const body = await withDeadline(
    (signal) =>
      apiFetch<unknown>(`/trips/${encodeURIComponent(tripId)}/day-order-applications`, {
        method: 'POST',
        json: input,
        signal,
        expectUserId,
      }),
    undefined,
    DAY_ORDER_DEADLINE_MS,
  );
  const outcome = record(body) ? body.outcome : null;
  if (outcome !== 'APPLIED' && outcome !== 'ALREADY_IN_PLACE') throw unreadable();
  return outcome;
}
