import type { TripCoverDto } from '@/api/coverData';

/** Derived from the dates (see `getTripStatus`), never stored. */
export type TripStatus = 'upcoming' | 'active' | 'past';

export type Trip = {
  id: string;
  name: string;
  destinationCity: string;
  /** ISO 3166-1 alpha-2 code as the API stores it. */
  countryCode: string;
  /** English country name for display (falls back to the code). */
  country: string;
  /** Calendar dates as ISO `YYYY-MM-DD` (no time zone). */
  startDate: string;
  endDate: string;
  /** Background of the cover; chosen from the trip id so a trip always looks the same. */
  coverColor: string;
  /** The photograph chosen for it, if any; the color shows without one. */
  cover?: TripCoverDto;
};

/** A trip plus its derived status; computed once by `useTrips`, never stored on the server. */
export type TripWithStatus = Trip & { status: TripStatus };

/** What the details screen shows: a card's trip plus the description, who owns it and my role. */
export type TripDetails = Trip & {
  description: string | null;
  ownerId: string;
  /** The signed-in user's role as the server reports it; null when the answer did not say. */
  role: 'OWNER' | 'MEMBER' | null;
  /** Members including the owner; null when the answer did not say. */
  memberCount: number | null;
  /** A cover is saved that cannot be shown (see `TripDto.coverUnreadable`). */
  coverUnreadable: boolean;
};
