import type { ComponentProps } from 'react';

import type { BookingCategory, BookingStatus } from '@/api/bookings';
import type { Icon } from '@/components/Icon';

type IconName = ComponentProps<typeof Icon>['name'];

export const CATEGORY_LABEL: Record<BookingCategory, string> = {
  FLIGHT: 'Flight',
  ACCOMMODATION: 'Accommodation',
  TRAIN: 'Train',
  BUS: 'Bus',
  CAR_RENTAL: 'Car rental',
  RESTAURANT: 'Restaurant',
  ACTIVITY: 'Activity',
  OTHER: 'Other',
};

/** The picture of each category; the words always come with it. */
export const CATEGORY_ICON: Record<BookingCategory, IconName> = {
  FLIGHT: 'airplane-outline',
  ACCOMMODATION: 'bed-outline',
  TRAIN: 'train-outline',
  BUS: 'bus-outline',
  CAR_RENTAL: 'car-outline',
  RESTAURANT: 'restaurant-outline',
  ACTIVITY: 'ticket-outline',
  OTHER: 'bookmark-outline',
};

export const STATUS_LABEL: Record<BookingStatus, string> = {
  PLANNED: 'Planned',
  BOOKED: 'Booked',
  CANCELLED: 'Cancelled',
};

export const STATUS_ICON: Record<BookingStatus, IconName> = {
  PLANNED: 'time-outline',
  BOOKED: 'checkmark-circle-outline',
  CANCELLED: 'close-circle-outline',
};

/** What the two ends of a transport booking are called. */
export const ENDPOINT_WORDS: Record<BookingCategory, { start: string; end: string }> = {
  FLIGHT: { start: 'Departs', end: 'Arrives' },
  TRAIN: { start: 'Departs', end: 'Arrives' },
  BUS: { start: 'Departs', end: 'Arrives' },
  CAR_RENTAL: { start: 'Pick-up', end: 'Return' },
  ACCOMMODATION: { start: 'Check-in', end: 'Check-out' },
  RESTAURANT: { start: 'Starts', end: 'Ends' },
  ACTIVITY: { start: 'Starts', end: 'Ends' },
  OTHER: { start: 'Starts', end: 'Ends' },
};

export const ROUTE_WORDS: Record<BookingCategory, { origin: string; destination: string }> = {
  FLIGHT: { origin: 'Origin', destination: 'Destination' },
  TRAIN: { origin: 'Origin', destination: 'Destination' },
  BUS: { origin: 'Origin', destination: 'Destination' },
  CAR_RENTAL: { origin: 'Pick-up location', destination: 'Return location' },
  ACCOMMODATION: { origin: 'Origin', destination: 'Destination' },
  RESTAURANT: { origin: 'Origin', destination: 'Destination' },
  ACTIVITY: { origin: 'Origin', destination: 'Destination' },
  OTHER: { origin: 'Origin', destination: 'Destination' },
};

/** The nouns for the two ends in a form's field names: "Departure date", "Check-in time". */
export const ENDPOINT_NOUNS: Record<BookingCategory, { start: string; end: string }> = {
  FLIGHT: { start: 'Departure', end: 'Arrival' },
  TRAIN: { start: 'Departure', end: 'Arrival' },
  BUS: { start: 'Departure', end: 'Arrival' },
  CAR_RENTAL: { start: 'Pick-up', end: 'Return' },
  ACCOMMODATION: { start: 'Check-in', end: 'Check-out' },
  RESTAURANT: { start: 'Start', end: 'End' },
  ACTIVITY: { start: 'Start', end: 'End' },
  OTHER: { start: 'Start', end: 'End' },
};
