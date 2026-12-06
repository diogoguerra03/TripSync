import type { ActivityDto } from '@/api/activities';
import type { DayOrderSuggestionDto } from '@/api/dayOrder';
import { isOrderedAs } from '@/features/itinerary/grouping';
import { formatDistance } from '@/features/itinerary/routeLogic';

/**
 * Whether the day is still the one the suggestion was made from: the same activities with the same
 * versions, and those without a time in the same order (an order does not move a version). The
 * server decides again when applying; this only stops offering what is already known to be old.
 */
export function matchesDay(
  suggestion: DayOrderSuggestionDto,
  activities: readonly ActivityDto[],
): boolean {
  const day = activities.filter((a) => a.date === suggestion.date);
  const versions = new Map(suggestion.snapshot.map((e) => [e.activityId, e.version]));
  return (
    day.length === versions.size &&
    day.every((a) => versions.get(a.id) === a.version) &&
    isOrderedAs(activities, suggestion.date, suggestion.currentIds)
  );
}

/** The activities that may be asked to come first: planned, without a time, on that day. */
export const startChoices = (activities: readonly ActivityDto[], date: string): ActivityDto[] =>
  activities
    .filter((a) => a.date === date && !a.startTime && a.status === 'PLANNED')
    .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));

/** The main figure: "About 2.4 km shorter". The percentage is supporting information. */
export const savingTitle = (savedMeters: number) => `About ${formatDistance(savedMeters)} shorter`;

/** "38% less · 6.3 km now, 3.9 km suggested". */
export const savingDetail = (savedPercent: number, currentMeters: number, proposedMeters: number) =>
  `${Math.round(savedPercent)}% less · ${formatDistance(currentMeters)} now, ${formatDistance(proposedMeters)} suggested`;
