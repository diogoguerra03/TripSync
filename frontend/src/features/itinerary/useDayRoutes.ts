import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useReducer, useState } from 'react';

import type { ActivityDto } from '@/api/activities';
import type { RouteMode } from '@/api/routes';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import {
  changeRoutes,
  NO_ROUTES,
  routeKeys,
  startCalculation,
  type DayRoutesState,
  type RouteWait,
} from './routeCache';
import {
  isRetriable,
  routeLines,
  routeSignature,
  routesView,
  type RouteLine,
  type RoutesView,
  ROUTE_FRESH_MS,
} from './routeLogic';

/** The whole seconds left of a wait, kept current while there are any. */
export function useSecondsLeft(retry: RouteWait | null): number {
  const [now, setNow] = useState(() => Date.now());
  // A clock last read before the wait began says nothing about it.
  const left = retry ? Math.max(0, Math.ceil((retry.until - Math.max(now, retry.from)) / 1000)) : 0;
  const until = retry?.until ?? null;
  useEffect(() => {
    if (until === null || left === 0) return;
    const remaining = Math.max(0, until - Date.now());
    // Every second near the end; a long wait does not need that.
    const step = remaining > 90_000 ? 30_000 : Math.min(1000, remaining);
    const timer = setTimeout(() => setNow(Date.now()), step);
    return () => clearTimeout(timer);
  }, [until, now, left]);
  return left;
}

/**
 * Whether a calculation is old enough to be refreshed. Only reads the clock: nothing is asked for.
 * It renders again once, when that happens.
 */
function useExpired(receivedAt: number | null): boolean {
  const [seen, setSeen] = useState(() => Date.now());
  const expired = receivedAt !== null && seen - receivedAt >= ROUTE_FRESH_MS;
  useEffect(() => {
    if (receivedAt === null || expired) return;
    let timer: ReturnType<typeof setTimeout>;
    // At most a minute apart: a timer does not count the time a device or tab was asleep.
    const arm = () => {
      const remaining = Math.max(0, receivedAt + ROUTE_FRESH_MS - Date.now());
      timer = setTimeout(
        () => (Date.now() - receivedAt >= ROUTE_FRESH_MS ? setSeen(Date.now()) : arm()),
        Math.min(remaining, 60_000),
      );
    };
    arm();
    return () => clearTimeout(timer);
  }, [receivedAt, expired]);
  return expired;
}

export type DayRoutes = {
  state: DayRoutesState;
  view: RoutesView;
  /** Route lines of this day to draw: only current ones, only while routes are shown. */
  lines: RouteLine[];
  loading: boolean;
  /** Seconds the server asked to wait before another calculation. */
  wait: number;
  /** There is something a new calculation would change. */
  needsUpdate: boolean;
  /** What is shown was received more than `ROUTE_FRESH_MS` ago. */
  expired: boolean;
  /** Why the last calculation gave nothing, while that is still about this itinerary. */
  problem: string | null;
  show: () => void;
  hide: () => void;
  update: () => void;
  setMode: (mode: RouteMode) => void;
  /** `null` returns the leg to the day's mode. */
  setLegMode: (key: string, mode: RouteMode | null) => void;
  resetLegModes: () => void;
};

/**
 * The routes of the day being looked at. Reading this never asks the server for anything: only
 * `show` and `update` do, and they are only for the user's own presses.
 */
export function useDayRoutes(
  userId: string | null,
  tripId: string,
  date: string | null,
  stops: readonly ActivityDto[],
): DayRoutes {
  const client = useQueryClient();
  const { data } = useQuery<DayRoutesState>({
    queryKey: routeKeys.day(userId, tripId, date ?? ''),
    queryFn: skipToken,
    gcTime: Infinity,
  });
  // An entry removed and made again under a mounted screen is only seen after a render.
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const state = data ?? NO_ROUTES;
  const signature = routeSignature(stops);
  // Made at every render: titles and the like change without the routes changing.
  const view = routesView(stops, state, state.result);
  const drawn = state.shown ? routeLines(view) : [];
  // The same lines are the same array, so that the map is not drawn again for nothing.
  const drawnKey = drawn.map((line) => `${line.key}:${line.mode}`).join(' ');
  // `drawn` is new every time: what it holds is said by its key and the calculation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines = useMemo(() => drawn, [drawnKey, state.result]);
  const { data: accountWait } = useQuery<RouteWait>({
    queryKey: routeKeys.wait(userId),
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const dayWait = useSecondsLeft(state.retry);
  const wait = Math.max(dayWait, useSecondsLeft(accountWait ?? null));
  // A failure is about what was asked: not about an itinerary that has changed since.
  const problem =
    state.problem && (state.problem.signature ?? signature) === signature
      ? state.problem.message
      : null;
  const expired = useExpired(state.result?.receivedAt ?? null);
  const needsUpdate =
    state.result === null ||
    expired ||
    view.stale ||
    view.modeChanged ||
    state.problem !== null ||
    view.legs.some((l) => isRetriable(l.leg));

  const day = userId !== null && date !== null ? { userId, tripId, date } : null;
  const act = (action: (known: NonNullable<typeof day>) => void) => {
    if (!day) return;
    action(day);
    rerender();
  };
  const change = (next: (state: DayRoutesState) => Partial<DayRoutesState>) =>
    act((known) => changeRoutes(client, known, next));
  const calculate = () =>
    act((known) =>
      startCalculation(client, {
        ...known,
        stops,
        onUnavailable: () => dropUnavailableTrip(client, known.userId, known.tripId),
      }),
    );

  return {
    state,
    view,
    lines,
    loading: state.pending !== null,
    wait,
    needsUpdate,
    expired,
    problem,
    show() {
      // What was already calculated is shown again without asking; Update routes asks.
      if (state.result) change(() => ({ shown: true }));
      else calculate();
    },
    // A running calculation goes on: showing the routes again takes it up, without asking twice.
    hide: () => change(() => ({ shown: false })),
    update: calculate,
    setMode: (mode) => change(() => ({ mode })),
    setLegMode: (key, mode) =>
      change((current) => {
        const overrides = { ...current.overrides };
        if (mode === null) delete overrides[key];
        else overrides[key] = mode;
        return { overrides };
      }),
    resetLegModes: () => change(() => ({ overrides: {} })),
  };
}
