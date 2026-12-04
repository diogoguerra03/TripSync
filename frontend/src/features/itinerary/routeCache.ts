import type { QueryClient } from '@tanstack/react-query';

import { listActivities, type ActivityDto } from '@/api/activities';
import { ApiError } from '@/api/client';
import { calculateRoutes, type DayRoutesDto, type RouteMode } from '@/api/routes';
import { isTripUnavailable } from '@/api/describeError';

import { dayOf, groupActivities } from './grouping';
import { itineraryKeys } from './itineraryCache';
import {
  answers,
  CHANGED_WHILE_CALCULATING_MESSAGE,
  describeRouteError,
  legRetryAfter,
  routeRequest,
  routeSignature,
  routeStops,
  type CalculatedRoutes,
} from './routeLogic';

/**
 * The routes of one day of one user's trip: the choices, what was calculated and what is being
 * asked. Kept in the query cache, in memory only, so that signing out, changing account and losing
 * a trip forget them like everything else. Nothing ever fetches these entries: a calculation costs
 * provider credits and only ever starts from `startCalculation`, called because the user asked.
 */
export const routeKeys = {
  trip: (userId: string | null, tripId: string) => ['routes', userId, tripId] as const,
  day: (userId: string | null, tripId: string, date: string) =>
    ['routes', userId, tripId, date] as const,
  /** Beside the trips, under a name no trip id can have: the server's limits are per account. */
  wait: (userId: string | null) => ['routes', userId, '#wait'] as const,
};

/** The server asked not to be asked again until `until`, said at `from` (epoch ms). */
export type RouteWait = { from: number; until: number };

export type DayRoutesState = {
  mode: RouteMode;
  /** By `pairKey`: legs that differ from the day's mode. */
  overrides: Record<string, RouteMode>;
  shown: boolean;
  result: CalculatedRoutes | null;
  pending: { id: number; signature: string } | null;
  /**
   * Why the last calculation gave no result. `signature` is the itinerary it is about, or `null`
   * when it is about the itinerary having changed, which is said whatever it looks like now.
   */
  problem: { message: string; signature: string | null } | null;
  /** The wait its refused legs were given. A refused request waits for the whole account. */
  retry: RouteWait | null;
};

export const NO_ROUTES: DayRoutesState = {
  mode: 'WALK',
  overrides: {},
  shown: false,
  result: null,
  pending: null,
  problem: null,
  retry: null,
};

export type RouteDay = { userId: string; tripId: string; date: string };

const keyOf = ({ userId, tripId, date }: RouteDay) => routeKeys.day(userId, tripId, date);

const read = (client: QueryClient, day: RouteDay) =>
  client.getQueryData<DayRoutesState>(keyOf(day)) ?? NO_ROUTES;

/** A change the user makes. Creates the entry. */
export function changeRoutes(
  client: QueryClient,
  day: RouteDay,
  change: (state: DayRoutesState) => Partial<DayRoutesState>,
): void {
  // Kept for as long as the app is open, also while another day is being looked at.
  client.setQueryDefaults(['routes'], { gcTime: Infinity });
  const state = read(client, day);
  client.setQueryData<DayRoutesState>(keyOf(day), { ...state, ...change(state) });
}

/** Forgets a trip's routes (deleted, left, access lost, or joined again). */
export function dropRoutes(client: QueryClient, owner: string | null, tripId: string): void {
  client.removeQueries({ queryKey: routeKeys.trip(owner, tripId) });
}

let requests = 0;

type Calculation = RouteDay & {
  stops: readonly ActivityDto[];
  /** The server says the trip is not there for this account. */
  onUnavailable: () => void;
};

const waitingOut = (wait: RouteWait | null | undefined) =>
  wait !== null && wait !== undefined && Date.now() < wait.until;

const stopsOn = (activities: readonly ActivityDto[], date: string) =>
  routeStops(dayOf(groupActivities(activities, date, date), date));

/**
 * Asks the server for a day's routes, once. Nothing is sent while a calculation of the day is
 * running (hidden or not), or before a time the server asked to wait until. The answer is only kept
 * if the entry still waits for this very request: not once it was removed (signed out, another
 * account, the trip gone), which also abandons the request.
 */
export function startCalculation(client: QueryClient, calculation: Calculation): void {
  const { stops, onUnavailable, ...day } = calculation;
  const state = read(client, day);
  const accountWait = client.getQueryData<RouteWait>(routeKeys.wait(day.userId));
  if (state.pending || waitingOut(state.retry) || waitingOut(accountWait)) {
    changeRoutes(client, day, () => ({ shown: true }));
    return;
  }
  requests += 1;
  const id = requests;
  const signature = routeSignature(stops);
  const choices = { mode: state.mode, overrides: state.overrides };
  changeRoutes(client, day, () => ({
    shown: true,
    pending: { id, signature },
    problem: null,
    retry: null,
  }));

  const controller = new AbortController();
  const cache = client.getQueryCache();
  const query = cache.find({ queryKey: keyOf(day), exact: true });
  // Signed out, another account, or the trip is gone: the request is of no use to anyone.
  const stopWatching = cache.subscribe((event) => {
    if (event.type === 'removed' && event.query === query) controller.abort();
  });

  const waiting = () =>
    client.getQueryData<DayRoutesState>(keyOf(day))?.pending?.id === id &&
    !controller.signal.aborted;
  const settle = (change: Partial<DayRoutesState>) =>
    changeRoutes(client, day, () => ({ pending: null, ...change }));
  const itinerary = itineraryKeys.trip(day.userId, day.tripId);
  const readItineraryAgain = () => client.invalidateQueries({ queryKey: itinerary });
  const after = (seconds: number | null | undefined): RouteWait | null => {
    const from = Date.now();
    return seconds ? { from, until: from + seconds * 1000 } : null;
  };

  const keep = (response: DayRoutesDto) =>
    settle({
      result: { response, signature, receivedAt: Date.now() },
      retry: after(legRetryAfter(response)),
    });
  /** Nothing of the answer is kept, but a wait its refused legs were given still holds. */
  const discard = (response: DayRoutesDto) =>
    settle({
      result: null,
      retry: after(legRetryAfter(response)),
      problem: { message: CHANGED_WHILE_CALCULATING_MESSAGE, signature: null },
    });
  /**
   * The answer is about other versions than the ones asked from: some edit happened meanwhile,
   * which may be one routes do not depend on. Only a fresh read of the itinerary can tell.
   */
  const checkAgainstServer = async (response: DayRoutesDto) => {
    let activities: ActivityDto[] | null = null;
    try {
      // Straight to the server, not through the itinerary's query: whatever else cancels that (a
      // live update, a write) would hand back what was cached before the change. It also reads
      // while no screen is looking at the itinerary.
      activities = await listActivities(day.tripId, controller.signal, day.userId);
    } catch (error) {
      if (waiting() && isTripUnavailable(error)) {
        settle({ shown: false, result: null });
        onUnavailable();
        return;
      }
    }
    if (!waiting()) return;
    const now = activities ? stopsOn(activities, day.date) : null;
    if (now && routeSignature(now) === signature && answers(response, now, choices)) keep(response);
    else discard(response);
    // The screen is behind the server by at least one edit.
    void readItineraryAgain();
  };

  calculateRoutes(day.tripId, routeRequest(day.date, stops, choices), controller.signal, day.userId)
    .then(
      (response) => {
        if (!waiting()) return;
        if (answers(response, stops, choices)) return keep(response);
        return checkAgainstServer(response);
      },
      (error: unknown) => {
        if (!waiting()) return;
        const failure = error instanceof ApiError ? error : null;
        // The session layer deals with these.
        if (failure?.kind === 'session_changed' || failure?.kind === 'session_expired') {
          settle({});
          return;
        }
        if (failure?.status === 404) {
          settle({ shown: false, result: null });
          onUnavailable();
          return;
        }
        const changed = failure?.status === 409;
        const refused = after(failure?.retryAfterSeconds);
        // The longer of two waits stands.
        if (refused) {
          client.setQueryData<RouteWait>(routeKeys.wait(day.userId), (old) =>
            old && old.until > refused.until ? old : refused,
          );
        }
        settle({
          // What was calculated before is no longer known to be right.
          ...(changed ? { result: null } : null),
          problem: { message: describeRouteError(error), signature: changed ? null : signature },
        });
        if (changed) void readItineraryAgain();
      },
    )
    .finally(stopWatching);
}
