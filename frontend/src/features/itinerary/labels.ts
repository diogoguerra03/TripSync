import type { ComponentProps } from 'react';

import type { ActivityCategory, ActivityStatus } from '@/api/activities';
import type { Icon } from '@/components/Icon';

type IconName = ComponentProps<typeof Icon>['name'];

export const CATEGORY: Record<ActivityCategory, { label: string; icon: IconName }> = {
  TRANSPORT: { label: 'Transport', icon: 'car-outline' },
  ACCOMMODATION: { label: 'Accommodation', icon: 'bed-outline' },
  FOOD_AND_DRINK: { label: 'Food and drink', icon: 'restaurant-outline' },
  SIGHTSEEING: { label: 'Sightseeing', icon: 'camera-outline' },
  LEISURE: { label: 'Leisure', icon: 'happy-outline' },
  SHOPPING: { label: 'Shopping', icon: 'bag-handle-outline' },
  NATURE: { label: 'Nature', icon: 'leaf-outline' },
  NIGHTLIFE: { label: 'Nightlife', icon: 'moon-outline' },
  OTHER: { label: 'Other', icon: 'ellipsis-horizontal-circle-outline' },
};

export const STATUS_LABEL: Record<ActivityStatus, string> = {
  PLANNED: 'Planned',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export const countLabel = (n: number) => `${n} ${n === 1 ? 'activity' : 'activities'}`;

/**
 * The count of what is on the plan, and then how many were cancelled. A day with one cancelled
 * activity is "0 activities · 1 cancelled", never "1 activity" over an empty-looking day.
 */
export const dayCountLabel = (active: number, cancelled: number) =>
  cancelled > 0 ? `${countLabel(active)} · ${cancelled} cancelled` : countLabel(active);

const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * The location as worth showing under a title: none when it only repeats the title ("Belém Tower"
 * at "Belém Tower"), and without the title in front when it starts with it ("Belém Tower, Avenida
 * Brasília" says "Avenida Brasília"). Any other location is kept as it is.
 */
export function distinctLocation(title: string, location: string | null): string | null {
  if (!location) return null;
  const name = plain(title);
  if (!name) return location;
  if (plain(location) === name) return null;
  const comma = location.indexOf(',');
  if (comma > 0 && plain(location.slice(0, comma)) === name) {
    const rest = location.slice(comma + 1).trim();
    return rest || null;
  }
  return location;
}
