import type { QueryClient } from '@tanstack/react-query';

import type { BookingDto } from '@/api/bookings';

/**
 * The bookings cache of one user's trip. Like `checklistCache`, every function takes the user the
 * request was made for, and updaters only change entries that exist, so an answer that arrives
 * after sign-out or an account change cannot bring the previous user's data back. It lives in
 * memory only, and no key carries anything but ids.
 */
export const bookingKeys = {
  trip: (userId: string | null, tripId: string) => ['bookings', userId, 'trip', tripId] as const,
  /** The titles of the trip's live expenses, for the link picker. Never an amount. */
  expenseOptions: (userId: string | null, tripId: string) =>
    ['booking-expenses', userId, tripId] as const,
};

/** Keys of the writes in the mutation cache: what is running survives a screen being rebuilt. */
export const bookingWriteKeys = {
  trip: (userId: string | null, tripId: string) => ['booking-write', userId, tripId] as const,
  target: (userId: string | null, tripId: string, target: string) =>
    ['booking-write', userId, tripId, target] as const,
};

/** What a write is about: one at a time per target. */
export const targets = {
  create: 'new',
  booking: (bookingId: string) => `booking:${bookingId}`,
};

function patch(
  client: QueryClient,
  owner: string,
  tripId: string,
  change: (bookings: BookingDto[]) => BookingDto[],
) {
  client.setQueryData<BookingDto[]>(bookingKeys.trip(owner, tripId), (old) =>
    old ? change(old) : undefined,
  );
}

const cmp = (a: string | null, b: string | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1;

/** The server's order: date, time (the ones without last), creation, id. */
export function inServerOrder(a: BookingDto, b: BookingDto): number {
  return (
    cmp(a.startDate, b.startDate) ||
    cmp(a.startTime, b.startTime) ||
    Math.sign(Date.parse(a.createdAt) - Date.parse(b.createdAt)) ||
    cmp(a.id, b.id)
  );
}

/** New, or replaced unless the cache already has a newer version of it. */
export function putBooking(
  client: QueryClient,
  owner: string,
  tripId: string,
  booking: BookingDto,
): void {
  patch(client, owner, tripId, (bookings) =>
    bookings.some((b) => b.id === booking.id)
      ? bookings
          .map((b) => (b.id === booking.id && booking.version >= b.version ? booking : b))
          .sort(inServerOrder)
      : [...bookings, booking].sort(inServerOrder),
  );
}

export function removeBooking(
  client: QueryClient,
  owner: string,
  tripId: string,
  bookingId: string,
): void {
  patch(client, owner, tripId, (bookings) => bookings.filter((b) => b.id !== bookingId));
}

/**
 * After something that changes who may delete (ownership transferred) or who is on the trip: a read
 * on its way may predate it, so it is cancelled, and the list is read again.
 */
export async function refreshBookings(
  client: QueryClient,
  owner: string | null,
  tripId: string,
): Promise<void> {
  const queryKey = bookingKeys.trip(owner, tripId);
  await client.cancelQueries({ queryKey, exact: true });
  await client.invalidateQueries({ queryKey, exact: true });
}

/**
 * A linked record changed (an activity edited or deleted, an expense edited or deleted): what the
 * bookings show about it is old. They are marked stale and read again the next time they are looked
 * at; nothing is fetched now. The expense titles of the picker go the same way.
 */
export function markBookingsStale(client: QueryClient, owner: string | null, tripId: string): void {
  for (const queryKey of [
    bookingKeys.trip(owner, tripId),
    bookingKeys.expenseOptions(owner, tripId),
  ]) {
    void client.invalidateQueries({ queryKey, exact: true, refetchType: 'none' });
  }
}

/**
 * Forgets a trip's bookings (deleted, left, access lost, or joined again). Only an entry no screen
 * is reading is removed, see `dropItinerary`.
 */
export function dropBookings(client: QueryClient, owner: string | null, tripId: string): void {
  client.removeQueries({ queryKey: bookingKeys.trip(owner, tripId), type: 'inactive' });
  client.removeQueries({ queryKey: bookingKeys.expenseOptions(owner, tripId), type: 'inactive' });
}
