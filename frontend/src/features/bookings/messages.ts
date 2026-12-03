import { ApiError } from '@/api/client';
import { describeError } from '@/api/describeError';

const BY_CODE: Record<string, string> = {
  booking_not_found: 'That booking was deleted by someone else.',
  booking_changed: 'Someone else changed this booking. Check it, then try again.',
  booking_limit_reached: 'This trip has reached its limit of 200 bookings.',
};

/** Why something was refused: nothing was written. Never repeats anything the user typed. */
export function describeBookingError(error: unknown): string {
  if (error instanceof ApiError && error.kind === 'http') {
    const known = error.code ? BY_CODE[error.code] : undefined;
    if (known) return known;
    if (error.status === 403)
      return 'Only the trip owner or the person who added it can delete a booking.';
    if (error.status === 422)
      return 'Some details were not accepted. Check the fields and try again.';
  }
  return describeError(error);
}

export const CREATE_UNCERTAIN =
  "We couldn't confirm the booking was created. Check your bookings before creating it again.";
export const SAVE_UNCERTAIN = "We couldn't confirm your changes were saved. They are still here.";
export const DELETE_UNCERTAIN = "We couldn't confirm the deletion. Check before trying again.";
export const STATUS_UNCERTAIN =
  "We couldn't confirm the status change. The booking shows what could be read.";
export const UNLINK_UNCERTAIN =
  "We couldn't confirm the link was removed. Check before trying again.";

export const PRIVACY_NOTICE =
  'The confirmation reference, link and notes are shared with everyone on this trip.';
