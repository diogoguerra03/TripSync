import type { ActivityDto } from '@/api/activities';
import type { BookingDto } from '@/api/bookings';
import type { InsightDto } from '@/api/insights';
import { amountText, CURRENCIES, formatMoney, type Currency } from '@/features/expenses/money';
import { formatDistance } from '@/features/itinerary/routeLogic';
import { parseIsoParts } from '@/features/trips/dates';
import { formatShortDate, MONTH_NAMES } from '@/features/trips/format';

/** What an insight is about, for the day being looked at. */
export type InsightGroups = {
  /** Of the selected day. */
  day: InsightDto[];
  /** Of the whole trip, of several days, or of nothing the day picker can show. */
  trip: InsightDto[];
  /** Other days of the trip that have something of their own, in order. */
  others: { date: string; warnings: number; suggestions: number }[];
};

export const pairOf = (firstId: string, secondId: string) => `${firstId}>${secondId}`;

/**
 * Splits the insights by where they belong. `shownOverlaps` are the pairs a travel row on screen
 * already warns about (`pairOf`): they are not said twice.
 */
export function groupInsights(
  insights: readonly InsightDto[],
  selected: string | null,
  days: readonly string[],
  shownOverlaps: ReadonlySet<string>,
): InsightGroups {
  const inTrip = new Set(days);
  const day: InsightDto[] = [];
  const trip: InsightDto[] = [];
  const others = new Map<string, { date: string; warnings: number; suggestions: number }>();
  for (const insight of insights) {
    if (
      insight.code === 'OVERLAPPING_ACTIVITIES' &&
      shownOverlaps.has(pairOf(insight.activityIds[0], insight.activityIds[1]))
    ) {
      continue;
    }
    if (insight.date === null || !inTrip.has(insight.date)) trip.push(insight);
    else if (insight.date === selected) day.push(insight);
    else {
      const other = others.get(insight.date) ?? {
        date: insight.date,
        warnings: 0,
        suggestions: 0,
      };
      if (insight.severity === 'WARNING') other.warnings += 1;
      else other.suggestions += 1;
      others.set(insight.date, other);
    }
  }
  const warningsFirst = (a: InsightDto, b: InsightDto) =>
    Number(a.severity !== 'WARNING') - Number(b.severity !== 'WARNING');
  return {
    day: day.sort(warningsFirst),
    trip: trip.sort(warningsFirst),
    others: [...others.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "1 warning, 2 suggestions". */
export function severityCount(warnings: number, suggestions: number): string {
  return [
    warnings ? plural(warnings, 'warning') : '',
    suggestions ? plural(suggestions, 'suggestion') : '',
  ]
    .filter(Boolean)
    .join(', ');
}

export const countsOf = (insights: readonly InsightDto[]) => {
  const warnings = insights.filter((i) => i.severity === 'WARNING').length;
  return { warnings, suggestions: insights.length - warnings };
};

/** What other days have, with their warnings named: nothing else of them shows while closed. */
function elsewhere(groups: InsightGroups): string {
  const warnings = groups.others.reduce((sum, o) => sum + o.warnings, 0);
  const suggestions = groups.others.reduce((sum, o) => sum + o.suggestions, 0);
  return groups.others.length ? `Other days: ${severityCount(warnings, suggestions)}` : '';
}

/** Every insight the groups list, counted by severity: what the closed section says. */
export function insightTotals(groups: InsightGroups): { warnings: number; suggestions: number } {
  const own = countsOf([...groups.day, ...groups.trip]);
  return {
    warnings: own.warnings + groups.others.reduce((sum, o) => sum + o.warnings, 0),
    suggestions: own.suggestions + groups.others.reduce((sum, o) => sum + o.suggestions, 0),
  };
}

/** The same in full, for the section's spoken name. */
export function insightSummary(groups: InsightGroups): string {
  const part = (label: string, items: readonly InsightDto[]) => {
    const { warnings, suggestions } = countsOf(items);
    return items.length ? `${label}: ${severityCount(warnings, suggestions)}` : '';
  };
  return [part('This day', groups.day), part('Trip', groups.trip), elsewhere(groups)]
    .filter(Boolean)
    .join(' · ');
}

/** "12 Mar". */
export function dayAndMonth(iso: string): string {
  const parts = parseIsoParts(iso);
  return parts ? `${parts.d} ${MONTH_NAMES[parts.m - 1].slice(0, 3)}` : iso;
}

const listed = (items: string[], most: number) => {
  const shown = items.slice(0, most);
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`;
  return shown.length > 1
    ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
    : (shown[0] ?? '');
};

function money(minor: number, currency: string): string {
  const digits = currency === 'JPY' ? 0 : 2;
  return (CURRENCIES as readonly string[]).includes(currency)
    ? formatMoney(minor, currency as Currency, digits)
    : `${currency} ${amountText(minor, digits)}`;
}

const minutesText = (minutes: number) =>
  minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;

export type InsightContext = {
  activities: ReadonlyMap<string, ActivityDto>;
  /** Undefined while the bookings are not known. */
  bookings: ReadonlyMap<string, BookingDto> | undefined;
};

export type InsightWords = {
  title: string;
  detail: string;
  /** An activity of the itinerary to open from here; null when there is not exactly one to offer. */
  open: string | null;
};

/** What one insight says. A record that is no longer listed is said to be so, never invented. */
export function describeInsight(insight: InsightDto, context: InsightContext): InsightWords {
  const activity = (id: string) => context.activities.get(id);
  const name = (id: string) => {
    const found = activity(id);
    return found ? `“${found.title}”` : 'an activity no longer listed';
  };
  const bookingName = (id: string | undefined) => {
    const found = id ? context.bookings?.get(id) : undefined;
    if (found) return `booking “${found.title}”`;
    return context.bookings ? 'a booking no longer listed' : 'a booking';
  };
  const openable = (id: string | undefined) => (id && activity(id) ? id : null);
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const ids = insight.activityIds;

  switch (insight.code) {
    case 'BUDGET_EXCEEDED': {
      const { currency, budgetMinor, spentMinor, overByMinor } = insight.details;
      return {
        title: `Over budget by ${money(overByMinor, currency)}`,
        detail: `Spent ${money(spentMinor, currency)} of ${money(budgetMinor, currency)}.`,
        open: null,
      };
    }
    case 'ACTIVITY_OUTSIDE_TRIP_DATES': {
      const date = insight.date ? (formatShortDate(insight.date) ?? insight.date) : '';
      return {
        title:
          ids.length === 1
            ? `${capital(name(ids[0]))} is outside the trip dates`
            : `${ids.length} activities are outside the trip dates`,
        detail: `Planned on ${date}.`,
        open: ids.length === 1 ? openable(ids[0]) : null,
      };
    }
    case 'CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY':
      return {
        title: `${capital(bookingName(insight.bookingIds[0]))} is cancelled`,
        detail: `${capital(name(ids[0]))} is still planned.`,
        open: openable(ids[0]),
      };
    case 'BOOKING_DATE_MISMATCH': {
      const { activityDate, bookingStartDate, bookingEndDate } = insight.details;
      const booked =
        bookingEndDate && bookingEndDate !== bookingStartDate
          ? `${dayAndMonth(bookingStartDate)} to ${dayAndMonth(bookingEndDate)}`
          : dayAndMonth(bookingStartDate);
      return {
        title: `${capital(name(ids[0]))} and its booking have different dates`,
        detail: `Activity on ${dayAndMonth(activityDate)}; ${bookingName(insight.bookingIds[0])} on ${booked}.`,
        open: openable(ids[0]),
      };
    }
    case 'OVERLAPPING_ACTIVITIES': {
      const { firstEndsAt, secondStartsAt, overlapMinutes } = insight.details;
      const sameDay = firstEndsAt.slice(0, 10) === secondStartsAt.slice(0, 10);
      const clock = (at: string) =>
        sameDay ? at.slice(11, 16) : `${at.slice(11, 16)} on ${dayAndMonth(at.slice(0, 10))}`;
      return {
        title: `${minutesText(overlapMinutes)} overlap`,
        detail: `${capital(name(ids[0]))} ends at ${clock(firstEndsAt)}; ${name(ids[1])} starts at ${clock(secondStartsAt)}.`,
        open: openable(ids[1]),
      };
    }
    case 'NIGHTS_WITHOUT_ACCOMMODATION':
      return {
        title: `No accommodation booking for ${plural(insight.dates.length, 'night')}`,
        detail: `${listed(insight.dates.map(dayAndMonth), 4)}. Fine if it is arranged elsewhere.`,
        open: null,
      };
    case 'EMPTY_DAYS':
      return {
        title: `Nothing planned on ${plural(insight.dates.length, 'day')}`,
        detail: `${listed(insight.dates.map(dayAndMonth), 4)}. Free days are fine too.`,
        open: null,
      };
    case 'ACTIVITIES_WITHOUT_LOCATION':
      return ids.length === 1
        ? {
            title: `${capital(name(ids[0]))} has no location`,
            detail: 'Add one to see it on the map and compare distances.',
            open: openable(ids[0]),
          }
        : {
            title: `${ids.length} activities have no location`,
            detail: `${capital(listed(ids.map(name), 3))}.`,
            open: null,
          };
    case 'LONG_DISTANCE_BETWEEN_ACTIVITIES':
      return {
        title: `About ${formatDistance(insight.details.distanceMeters)} between two activities`,
        detail: `${capital(name(ids[0]))} to ${name(ids[1])}, in a straight line.`,
        open: openable(ids[1]),
      };
  }
}
