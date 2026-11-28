/** The cover dialog of a trip. */
export const coverHref = (tripId: string) => `/trips/${encodeURIComponent(tripId)}/cover` as const;
