import type { ImageSourcePropType } from 'react-native';

export type TripStatus = 'upcoming' | 'past';

export type Trip = {
  id: string;
  destination: string;
  country: string;
  /** Calendar dates as ISO `YYYY-MM-DD` (no time zone). */
  startDate: string;
  endDate: string;
  participantsCount: number;
  /** Optional cover image (bundled asset now, remote `{ uri }` once the API provides one). */
  coverImage?: ImageSourcePropType;
  /** Fallback background when there is no (or a broken) cover image. */
  coverColor: string;
};

/** A trip plus its derived status; computed once by `useTrips`, never stored on the server. */
export type TripWithStatus = Trip & { status: TripStatus };
