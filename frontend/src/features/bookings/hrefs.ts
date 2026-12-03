/** The bookings are a section of the trip's page (`?section=bookings`); its forms are dialogs. */
const trip = (tripId: string) => `/trips/${encodeURIComponent(tripId)}` as const;

export const bookingsHref = (tripId: string) => `${trip(tripId)}?section=bookings` as const;

export const newBookingHref = (tripId: string) => `${trip(tripId)}/bookings/new` as const;

export const editBookingHref = (tripId: string, bookingId: string) =>
  `${trip(tripId)}/bookings/${encodeURIComponent(bookingId)}` as const;
