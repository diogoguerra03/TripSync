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
};

/** A trip plus its derived status; computed once by `useTrips`, never stored on the server. */
export type TripWithStatus = Trip & { status: TripStatus };

/** What the details screen shows: a card's trip plus the description and who owns it. */
export type TripDetails = Trip & { description: string | null; ownerId: string };
