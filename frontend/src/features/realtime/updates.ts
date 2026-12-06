import type { QueryClient, QueryKey } from '@tanstack/react-query';

import type { TripDto } from '@/api/trips';
import { bookingKeys, bookingWriteKeys } from '@/features/bookings/bookingCache';
import { checklistKeys, checklistWriteKeys } from '@/features/checklists/checklistCache';
import { financeKeys } from '@/features/expenses/financeCache';
import { itineraryKeys, itineraryWriteKeys } from '@/features/itinerary/itineraryCache';
import { memberKeys } from '@/features/members/memberKeys';
import { insightKeys } from '@/features/planning/planningCache';
import { tripKeys } from '@/features/trips/useTrips';

import { isHeld, onRelease } from './localWrites';
import { AREAS, type Area } from './protocol';

export const DEBOUNCE_MS = 500;
export const MAX_WAIT_MS = 2_000;
export const FINANCE_INTERVAL_MS = 5_000;

type Target = { queryKey: QueryKey; exact: boolean; refetch: 'active' | 'none' };

/**
 * What a change of an area makes old. Never `finance-prepare` (a POST), `finance-pending` or
 * `finance-markers` (unsettled submissions are only ever acted on by a person).
 */
export function targetsOf(
  client: QueryClient,
  area: Area,
  userId: string,
  tripId: string,
): Target[] {
  const read = (queryKey: QueryKey): Target => ({ queryKey, exact: true, refetch: 'active' });
  switch (area) {
    case 'trip':
      return [
        read(tripKeys.detail(userId, tripId)),
        // My Trips is under this page: it reads again when it is looked at.
        { queryKey: tripKeys.list(userId), exact: true, refetch: 'none' },
        read(insightKeys.trip(userId, tripId)),
      ];
    case 'members': {
      // The invitation lists are the owner's. Whoever is no longer the owner must not ask.
      const role = client.getQueryData<TripDto>(tripKeys.detail(userId, tripId))?.role;
      return [
        read(memberKeys.list(userId, tripId)),
        {
          queryKey: memberKeys.allInvitations(userId, tripId),
          exact: false,
          refetch: role === 'OWNER' ? 'active' : 'none',
        },
      ];
    }
    case 'itinerary':
      return [read(itineraryKeys.trip(userId, tripId))];
    case 'finance':
      return [
        read(financeKeys.trip(userId, tripId)),
        read(bookingKeys.expenseOptions(userId, tripId)),
        read(insightKeys.trip(userId, tripId)),
      ];
    case 'bookings':
      return [
        read(bookingKeys.trip(userId, tripId)),
        read(bookingKeys.expenseOptions(userId, tripId)),
        read(insightKeys.trip(userId, tripId)),
      ];
    case 'checklists':
      return [read(checklistKeys.trip(userId, tripId))];
  }
}

const writeKeys: Partial<Record<Area, (userId: string, tripId: string) => QueryKey>> = {
  itinerary: itineraryWriteKeys.trip,
  finance: financeKeys.writes,
  bookings: bookingWriteKeys.trip,
  checklists: checklistWriteKeys.trip,
};

/**
 * Turns change events into reads. Events are gathered for `DEBOUNCE_MS` (at most `MAX_WAIT_MS`);
 * an area with a write of this app in flight waits for it; one read per area at a time, so a busy
 * trip cannot keep cancelling its own reads; money is read at most every `FINANCE_INTERVAL_MS`.
 */
export function createUpdates(client: QueryClient, userId: string, tripId: string) {
  const pending = new Set<Area>();
  const running = new Set<Area>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let later: ReturnType<typeof setTimeout> | undefined;
  let financeTimer: ReturnType<typeof setTimeout> | undefined;
  let gatheringSince: number | null = null;
  let financeAt: number | null = null;
  let disposed = false;
  let waiting = false;

  const blocked = (area: Area) => {
    const key = writeKeys[area];
    return (
      isHeld(client, userId, tripId, area) ||
      (key !== undefined && client.isMutating({ mutationKey: key(userId, tripId) }) > 0)
    );
  };

  /** After whatever is on the stack: never from inside a cache notification. */
  function soon() {
    if (disposed || pending.size === 0 || later !== undefined) return;
    later = setTimeout(() => {
      later = undefined;
      // Events still being gathered go with their own timer.
      if (timer === undefined) flush();
    }, 0);
  }

  async function read(area: Area) {
    if (disposed) return;
    if (area === 'finance') financeAt = Date.now();
    try {
      await Promise.all(
        targetsOf(client, area, userId, tripId).map(async ({ queryKey, exact, refetch }) => {
          // A read already on its way may predate the change.
          await client.cancelQueries({ queryKey, exact });
          if (disposed) return;
          await client.invalidateQueries({ queryKey, exact, refetchType: refetch });
        }),
      );
    } catch {
      // The query keeps its error and stays stale: it is read again when next looked at.
    }
  }

  function start(area: Area, after?: Promise<void>): Promise<void> {
    running.add(area);
    const afterwards = async () => {
      // A write may have started while waiting: then this waits for it too.
      if (!blocked(area)) return read(area);
      pending.add(area);
    };
    const work = (after ? after.then(afterwards) : read(area)).finally(() => {
      running.delete(area);
      soon();
    });
    return work;
  }

  function flush() {
    if (disposed || waiting) return;
    gatheringSince = null;
    let trip: Promise<void> | undefined;
    for (const area of AREAS) {
      if (!pending.has(area) || running.has(area) || blocked(area)) continue;
      if (area === 'finance' && financeAt !== null) {
        const wait = financeAt + FINANCE_INTERVAL_MS - Date.now();
        if (wait > 0) {
          clearTimeout(financeTimer);
          financeTimer = setTimeout(flush, wait);
          continue;
        }
      }
      pending.delete(area);
      // The role decides what of the members may be asked: the trip is read first.
      const work = start(area, area === 'members' ? trip : undefined);
      if (area === 'trip') trip = work;
    }
  }

  const stopMutations = client.getMutationCache().subscribe(soon);
  const stopHolds = onRelease(client, soon);

  return {
    /** While nobody is looking nothing is read; what changed is read when somebody is again. */
    hold(on: boolean) {
      if (disposed || waiting === on) return;
      waiting = on;
      if (!on && timer === undefined && pending.size > 0) flush();
    },
    /** From change events: gathered before anything is read. */
    changed(areas: readonly Area[]) {
      if (disposed) return;
      areas.forEach((area) => pending.add(area));
      const now = Date.now();
      gatheringSince ??= now;
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          timer = undefined;
          flush();
        },
        Math.max(0, Math.min(DEBOUNCE_MS, gatheringSince + MAX_WAIT_MS - now)),
      );
    },
    /** Everything may be old: after `ready`, on the polling fallback and on Refresh. */
    resync() {
      if (disposed) return;
      AREAS.forEach((area) => pending.add(area));
      clearTimeout(timer);
      timer = undefined;
      flush();
    },
    dispose() {
      disposed = true;
      pending.clear();
      clearTimeout(timer);
      clearTimeout(later);
      clearTimeout(financeTimer);
      stopMutations();
      stopHolds();
    },
  };
}
