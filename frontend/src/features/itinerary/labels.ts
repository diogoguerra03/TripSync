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
