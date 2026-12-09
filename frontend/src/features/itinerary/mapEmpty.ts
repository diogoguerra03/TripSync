import type { ActivityDto } from '@/api/activities';

/**
 * Why the map has nothing to draw, when it is not that locations are missing: a day (or trip) with
 * nothing planned, or only cancelled activities (which are never drawn, whatever their location).
 * Undefined keeps the map's own "no map location" guidance.
 */
export function emptyMessage(
  withoutLocation: number,
  activities: readonly ActivityDto[],
  scope: 'day' | 'trip',
  day: string | null,
): string | undefined {
  if (withoutLocation > 0) return undefined;
  const inScope = scope === 'day' ? activities.filter((a) => a.date === day) : activities;
  const where = scope === 'day' ? 'this day' : 'this trip';
  if (inScope.length === 0) return `Nothing is planned for ${where} yet.`;
  if (inScope.every((a) => a.status === 'CANCELLED')) {
    return `Everything planned for ${where} was cancelled. Cancelled activities are not shown on the map.`;
  }
  return undefined;
}
