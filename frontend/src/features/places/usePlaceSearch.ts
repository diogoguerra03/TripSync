import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { ApiError } from '@/api/client';
import { searchPlaces, type PlaceSearchResult } from '@/api/places';
import { codePointLength, isAllowedLine, normalizeLine } from '@/features/trips/validation';

export const SEARCH_MIN = 3;
export const SEARCH_MAX = 100;
export const SEARCH_DEBOUNCE_MS = 350;
const CACHE_MS = 5 * 60_000;
/** The app is in English; there is no language preference yet. */
export const SEARCH_LANGUAGE = 'en';

export const placeKeys = {
  search: (userId: string | null, tripId: string, language: string, query: string) =>
    ['places', userId, tripId, language, query] as const,
};

/** As the server reads a query: spaces unified, ends trimmed, runs of spaces made one. */
export const normalizeQuery = (text: string) => normalizeLine(text).replace(/ {2,}/g, ' ');

export const isSearchable = (query: string) =>
  codePointLength(query) >= SEARCH_MIN &&
  codePointLength(query) <= SEARCH_MAX &&
  isAllowedLine(query);

export type SearchFailure = { message: string; canRetry: boolean };

type Answer =
  { ok: true; result: PlaceSearchResult } | { ok: false; failure: SearchFailure; lost: boolean };

const MANUAL = 'You can still type the location yourself.';

const wait = (seconds: number | undefined) =>
  !seconds
    ? 'in a moment'
    : seconds < 90
      ? `in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
      : 'later';

/** What to say about a failed search. Never the server's or the provider's own words. */
export function describeSearchFailure(error: unknown): SearchFailure {
  if (error instanceof ApiError) {
    if (error.code === 'place_search_throttled') {
      return {
        message: `You've searched a lot just now. Try again ${wait(error.retryAfterSeconds)}. ${MANUAL}`,
        canRetry: true,
      };
    }
    if (error.code === 'place_search_busy') {
      return { message: `Place search is busy. Try again in a moment. ${MANUAL}`, canRetry: true };
    }
    if (error.code === 'place_search_quota_exhausted') {
      return { message: `Place search has reached today's limit. ${MANUAL}`, canRetry: false };
    }
    if (error.kind === 'network' || error.kind === 'timeout') {
      return {
        message: `Couldn't reach TripSync. Check your connection. ${MANUAL}`,
        canRetry: true,
      };
    }
    if (error.kind === 'session_expired') {
      return { message: 'Your session has expired. Please sign in again.', canRetry: false };
    }
    if (error.status === 400) {
      return { message: `That text can't be searched. ${MANUAL}`, canRetry: false };
    }
  }
  return { message: `Place search is unavailable right now. ${MANUAL}`, canRetry: true };
}

/** The trip itself is not there for this account (a server without search answers another 404). */
const isTripLost = (error: unknown) =>
  error instanceof ApiError && error.status === 404 && error.detail === 'Trip not found.';

type Pause = { until: number; message: string };

/**
 * A `Retry-After` outlives the dialog it was learnt in. Kept in memory, per client and account:
 * nothing of it is written anywhere.
 */
const pauses = new WeakMap<QueryClient, Map<string, Pause>>();

function pauseOf(client: QueryClient, userId: string | null): Pause | null {
  const pause = pauses.get(client)?.get(userId ?? '');
  return pause && pause.until > Date.now() ? pause : null;
}

function rememberPause(client: QueryClient, userId: string | null, pause: Pause) {
  const known = pauses.get(client) ?? new Map<string, Pause>();
  pauses.set(client, known.set(userId ?? '', pause));
}

function useDebounced(value: string, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

type Options = {
  userId: string | null;
  tripId: string;
  /** The text as typed. */
  text: string;
  /** False while the dialog is covered, closing or saving: nothing is asked then. */
  active: boolean;
  onTripLost: () => void;
};

/**
 * Search as you type: debounced, one request per distinct query (kept five minutes, per account
 * and trip), the previous one aborted. Nothing is ever asked again by itself. A failure is therefore
 * kept as an answer, not as a query error, which React Query would fetch again whenever the query
 * is switched back on; only `retry` repeats it. After a refusal that carries `Retry-After`, nothing
 * new is sent until that time has passed.
 */
export function usePlaceSearch({ userId, tripId, text, active, onTripLost }: Options) {
  const query = normalizeQuery(text);
  const debounced = useDebounced(query, SEARCH_DEBOUNCE_MS);
  const settled = debounced === query && isSearchable(query);
  const client = useQueryClient();
  /** After a refusal with `Retry-After`: until when, and why (still true for what is typed next). */
  const [pause, setPause] = useState<Pause | null>(() => pauseOf(client, userId));
  useEffect(() => {
    if (pause === null) return;
    const timer = setTimeout(() => setPause(null), Math.max(0, pause.until - Date.now()));
    return () => clearTimeout(timer);
  }, [pause]);

  const search = useQuery({
    queryKey: placeKeys.search(userId, tripId, SEARCH_LANGUAGE, debounced),
    queryFn: async ({ signal }): Promise<Answer> => {
      try {
        const result = await searchPlaces(
          tripId,
          { query: debounced, language: SEARCH_LANGUAGE },
          signal,
          userId as string,
        );
        return { ok: true, result };
      } catch (error) {
        // Abandoned: let React Query forget it.
        if (signal.aborted) throw error;
        const failure = describeSearchFailure(error);
        if (error instanceof ApiError && error.retryAfterSeconds) {
          const refused = {
            until: Date.now() + error.retryAfterSeconds * 1000,
            message: failure.message,
          };
          rememberPause(client, userId, refused);
          setPause(refused);
        }
        return { ok: false, failure, lost: isTripLost(error) };
      }
    },
    enabled: active && userId !== null && settled && pause === null,
    // Never stale: a stale answer would be asked again by itself whenever the query is switched back
    // on (a pause ending, a save failing). It is forgotten five minutes after it was last shown.
    staleTime: Infinity,
    gcTime: CACHE_MS,
    // Offline it fails and says so, instead of waiting and being sent on its own later.
    networkMode: 'always',
    retry: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Only the answer to the text as it is now: never an older one's, even while typing pauses.
  const answer = settled ? search.data : undefined;
  const lost = answer?.ok === false && answer.lost;
  // Once per loss, whatever identity the callback has by then.
  const report = useRef(onTripLost);
  useEffect(() => {
    report.current = onTripLost;
  });
  useEffect(() => {
    if (lost) report.current();
  }, [lost]);

  return {
    query,
    result: answer?.ok ? answer.result : null,
    failure: answer?.ok === false && !search.isFetching ? answer.failure : null,
    /** Why nothing is being asked right now, or null. */
    pausedBecause: pause?.message ?? null,
    retry: () => {
      if (pause === null && active) void search.refetch();
    },
  };
}
