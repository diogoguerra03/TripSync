import { openAuthorizedStream } from '@/api/client';

import { streamFetch } from './streamFetch';

/** One attempt at the event stream of a trip. */
export function openTripStream(
  tripId: string,
  userId: string,
  signal: AbortSignal,
): Promise<Response> {
  return openAuthorizedStream(`/trips/${encodeURIComponent(tripId)}/events`, {
    signal,
    expectUserId: userId,
    fetchImpl: streamFetch,
  });
}
