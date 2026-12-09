import type { ActivityDto } from '@/api/activities';
import { addDays, daysBetween, formatIsoParts, parseIsoParts } from '@/features/trips/dates';

/** The server allows at most this many days; a longer (unexpected) range is cut here. */
const MAX_DAYS = 366;

/** Every day of the trip as `yyyy-MM-dd`, first and last included. Plain calendar arithmetic. */
export function tripDays(startDate: string, endDate: string): string[] {
  const start = parseIsoParts(startDate);
  const end = parseIsoParts(endDate);
  if (!start || !end) return [];
  const count = Math.min(daysBetween(start, end) + 1, MAX_DAYS);
  return Array.from({ length: Math.max(count, 0) }, (_, i) => formatIsoParts(addDays(start, i)));
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byPosition = (a: ActivityDto, b: ActivityDto) =>
  a.position - b.position || compareText(a.id, b.id);
const byStart = (a: ActivityDto, b: ActivityDto) =>
  compareText(a.startTime ?? '', b.startTime ?? '') || byPosition(a, b);

/** One day's activities: the timed ones by start time, then the untimed ones. */
export type DayActivities = { date: string; timed: ActivityDto[]; untimed: ActivityDto[] };

export type Itinerary = {
  /** Only the days of the trip that have something; ask with `dayOf` for any day. */
  days: Map<string, DayActivities>;
  unscheduled: ActivityDto[];
  /** Dated before or after the trip (its dates moved), by date. */
  outside: DayActivities[];
};

export function dayOf(itinerary: Itinerary, date: string): DayActivities {
  return itinerary.days.get(date) ?? { date, timed: [], untimed: [] };
}

/**
 * Splits the activities by where they are shown. The order is the server's (date, start time,
 * position, id), computed here again so that an activity just written lands in its place.
 */
export function groupActivities(
  activities: readonly ActivityDto[],
  startDate: string,
  endDate: string,
): Itinerary {
  const inside = new Set(tripDays(startDate, endDate));
  const dated = new Map<string, DayActivities>();
  const unscheduled: ActivityDto[] = [];
  for (const activity of activities) {
    if (activity.date === null) {
      unscheduled.push(activity);
      continue;
    }
    let day = dated.get(activity.date);
    if (!day) {
      day = { date: activity.date, timed: [], untimed: [] };
      dated.set(activity.date, day);
    }
    (activity.startTime ? day.timed : day.untimed).push(activity);
  }
  for (const day of dated.values()) {
    day.timed.sort(byStart);
    day.untimed.sort(byPosition);
  }
  unscheduled.sort(byPosition);
  const outside = [...dated.values()]
    .filter((day) => !inside.has(day.date))
    .sort((a, b) => compareText(a.date, b.date));
  outside.forEach((day) => dated.delete(day.date));
  return { days: dated, unscheduled, outside };
}

export const countOf = (day: DayActivities) => day.timed.length + day.untimed.length;

/** Cancelled activities of a day: kept, and shown dimmed, but they are not on the plan. */
export const cancelledOf = (day: DayActivities) =>
  [...day.timed, ...day.untimed].filter((a) => a.status === 'CANCELLED').length;

/** What is still planned or done: every activity that is not cancelled. */
export const activeOf = (day: DayActivities) => countOf(day) - cancelledOf(day);

/**
 * The group an activity can be moved within by hand, in its current order: the untimed ones of its
 * day (a day outside the trip's dates too) or the unscheduled ones. Null for a timed activity.
 */
export function manualGroup(itinerary: Itinerary, activity: ActivityDto): ActivityDto[] | null {
  if (activity.startTime) return null;
  if (activity.date === null) return itinerary.unscheduled;
  const day =
    itinerary.days.get(activity.date) ?? itinerary.outside.find((d) => d.date === activity.date);
  return day?.untimed ?? null;
}

/** Whether the activities that can be moved by hand on `date` are exactly these, in this order. */
export function isOrderedAs(
  activities: readonly ActivityDto[],
  date: string | null,
  activityIds: readonly string[],
): boolean {
  const ids = activities
    .filter((a) => a.date === date && !a.startTime)
    .sort(byPosition)
    .map((a) => a.id);
  return ids.length === activityIds.length && ids.every((id, i) => id === activityIds[i]);
}

/** Whether an end time falls on the day after the start. */
export function isOvernight(startTime: string | null, endTime: string | null): boolean {
  return Boolean(startTime && endTime && endTime < startTime);
}
