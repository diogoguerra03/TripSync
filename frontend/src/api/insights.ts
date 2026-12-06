import { ApiError, apiFetch } from './client';

/** The server's codes (`InsightRules`), each with the one severity it is sent with. */
export const INSIGHT_SEVERITY = {
  BUDGET_EXCEEDED: 'WARNING',
  ACTIVITY_OUTSIDE_TRIP_DATES: 'WARNING',
  CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY: 'WARNING',
  BOOKING_DATE_MISMATCH: 'WARNING',
  OVERLAPPING_ACTIVITIES: 'WARNING',
  NIGHTS_WITHOUT_ACCOMMODATION: 'INFO',
  EMPTY_DAYS: 'INFO',
  ACTIVITIES_WITHOUT_LOCATION: 'INFO',
  LONG_DISTANCE_BETWEEN_ACTIVITIES: 'INFO',
} as const;

export type InsightCode = keyof typeof INSIGHT_SEVERITY;
export type InsightSeverity = 'WARNING' | 'INFO';

type Common = {
  severity: InsightSeverity;
  date: string | null;
  dates: string[];
  activityIds: string[];
  bookingIds: string[];
};

export type InsightDto = Common &
  (
    | {
        code: 'BUDGET_EXCEEDED';
        details: {
          currency: string;
          budgetMinor: number;
          spentMinor: number;
          overByMinor: number;
        };
      }
    | {
        code: 'BOOKING_DATE_MISMATCH';
        details: {
          activityDate: string;
          bookingStartDate: string;
          bookingEndDate: string | null;
        };
      }
    | {
        code: 'OVERLAPPING_ACTIVITIES';
        details: { firstEndsAt: string; secondStartsAt: string; overlapMinutes: number };
      }
    | {
        code: 'LONG_DISTANCE_BETWEEN_ACTIVITIES';
        details: { distanceMeters: number; thresholdMeters: number; basis: 'STRAIGHT_LINE' };
      }
    | {
        code:
          | 'ACTIVITY_OUTSIDE_TRIP_DATES'
          | 'CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY'
          | 'NIGHTS_WITHOUT_ACCOMMODATION'
          | 'EMPTY_DAYS'
          | 'ACTIVITIES_WITHOUT_LOCATION';
        details: null;
      }
  );

export type InsightsDto = { insights: InsightDto[]; total: number; truncated: boolean };

/** The most the server lists; `total` counts also what it left out. */
export const MAX_INSIGHTS = 200;
/** Far above what one insight can name; anything beyond is not the server's answer. */
const MAX_REFERENCES = 1_000;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isDate = (value: unknown) => typeof value === 'string' && DATE.test(value);
const isDateTime = (value: unknown) => typeof value === 'string' && DATE_TIME.test(value);
const isInteger = (value: unknown) => Number.isSafeInteger(value);
const isCount = (value: unknown) => isInteger(value) && (value as number) >= 0;
const isList = (value: unknown, item: (v: unknown) => boolean) =>
  Array.isArray(value) && value.length <= MAX_REFERENCES && value.every(item);
const isId = (value: unknown) => typeof value === 'string' && value !== '';

/** What each code needs to be said truthfully: its references and its details. */
function fits(code: InsightCode, i: Record<string, unknown>): boolean {
  const details = i.details;
  const activities = (i.activityIds as unknown[]).length;
  const bookings = (i.bookingIds as unknown[]).length;
  switch (code) {
    case 'BUDGET_EXCEEDED':
      return (
        record(details) &&
        typeof details.currency === 'string' &&
        /^[A-Z]{3}$/.test(details.currency) &&
        isCount(details.budgetMinor) &&
        isCount(details.spentMinor) &&
        isCount(details.overByMinor)
      );
    case 'BOOKING_DATE_MISMATCH':
      return (
        activities === 1 &&
        bookings === 1 &&
        record(details) &&
        isDate(details.activityDate) &&
        isDate(details.bookingStartDate) &&
        (details.bookingEndDate === null || isDate(details.bookingEndDate))
      );
    case 'OVERLAPPING_ACTIVITIES':
      return (
        activities === 2 &&
        record(details) &&
        isDateTime(details.firstEndsAt) &&
        isDateTime(details.secondStartsAt) &&
        isCount(details.overlapMinutes)
      );
    case 'LONG_DISTANCE_BETWEEN_ACTIVITIES':
      return (
        activities === 2 &&
        record(details) &&
        isCount(details.distanceMeters) &&
        isCount(details.thresholdMeters) &&
        details.basis === 'STRAIGHT_LINE'
      );
    case 'CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY':
      return activities === 1 && bookings >= 1 && details === null;
    case 'ACTIVITY_OUTSIDE_TRIP_DATES':
    case 'ACTIVITIES_WITHOUT_LOCATION':
      return activities >= 1 && isDate(i.date) && details === null;
    case 'NIGHTS_WITHOUT_ACCOMMODATION':
    case 'EMPTY_DAYS':
      return (i.dates as unknown[]).length >= 1 && details === null;
  }
}

function isInsight(value: unknown): value is InsightDto {
  if (!record(value)) return false;
  const { code } = value;
  return (
    typeof code === 'string' &&
    Object.prototype.hasOwnProperty.call(INSIGHT_SEVERITY, code) &&
    value.severity === INSIGHT_SEVERITY[code as InsightCode] &&
    (value.date === null || isDate(value.date)) &&
    isList(value.dates, isDate) &&
    isList(value.activityIds, isId) &&
    isList(value.bookingIds, isId) &&
    fits(code as InsightCode, value)
  );
}

function isInsights(value: unknown): value is InsightsDto {
  if (!record(value)) return false;
  const { insights, total, truncated } = value;
  return (
    Array.isArray(insights) &&
    insights.length <= MAX_INSIGHTS &&
    insights.every(isInsight) &&
    isCount(total) &&
    typeof truncated === 'boolean' &&
    (total as number) >= insights.length &&
    truncated === (total as number) > insights.length
  );
}

/** GET: what is worth a look in the trip. Read-only. */
export async function getInsights(
  tripId: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<InsightsDto> {
  const body = await apiFetch<unknown>(`/trips/${encodeURIComponent(tripId)}/insights`, {
    signal,
    expectUserId,
  });
  if (!isInsights(body)) {
    throw new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
  }
  return body;
}
