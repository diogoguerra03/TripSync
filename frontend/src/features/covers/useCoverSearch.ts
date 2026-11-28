import { useEffect, useRef, useState } from 'react';

import type { TripCoverDto } from '@/api/coverData';
import { searchCovers } from '@/api/covers';
import { codePointLength, isAllowedLine, normalizeLine } from '@/features/trips/validation';

import { describeCoverError, isForbidden, isTripLost } from './messages';

export const COVER_QUERY_MIN = 2;
export const COVER_QUERY_MAX = 100;

/** As the server reads a query: spaces unified, ends trimmed, runs of spaces made one. */
export const normalizeCoverQuery = (text: string) => normalizeLine(text).replace(/ {2,}/g, ' ');

export const isCoverQuery = (query: string) =>
  codePointLength(query) >= COVER_QUERY_MIN &&
  codePointLength(query) <= COVER_QUERY_MAX &&
  isAllowedLine(query);

type State = {
  /** What the results are for; null before the first search. */
  query: string | null;
  items: TripCoverDto[];
  /** The last page received. */
  page: number;
  totalPages: number;
  loading: 'first' | 'more' | null;
  failure: string | null;
};

const IDLE: State = {
  query: null,
  items: [],
  page: 0,
  totalPages: 0,
  loading: null,
  failure: null,
};

/** Each photograph once: pages can repeat one when the provider's order moves between requests. */
const unique = (items: TripCoverDto[]) => [...new Map(items.map((i) => [i.photoId, i])).values()];

type Options = {
  userId: string | null;
  tripId: string;
  pausedBecause: string | null;
  /** @returns whether it is now waiting, and says so itself */
  onRefused: (error: unknown, message: string) => boolean;
  onTripLost: () => void;
  onForbidden: () => void;
};

/**
 * Search on request only: nothing is asked when the dialog opens, while typing, again by itself or
 * on focus. State lives in the dialog (which is remade for another account or trip), so nothing is
 * cached or written anywhere. A newer search abandons the older one, whose answer is never used.
 */
export function useCoverSearch(options: Options) {
  const [state, setState] = useState<State>(IDLE);
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  /** The request on its way, so that a second press for the same thing sends nothing. */
  const running = useRef<string | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  useEffect(
    () => () => {
      sequence.current++;
      controller.current?.abort();
    },
    [],
  );

  async function run(query: string, page: number) {
    const key = `${page}:${query}`;
    const { userId, tripId, pausedBecause } = latest.current;
    if (userId === null || pausedBecause !== null || running.current === key) return;
    running.current = key;
    const mine = ++sequence.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setState((s) =>
      page === 1 ? { ...IDLE, query, loading: 'first' } : { ...s, loading: 'more', failure: null },
    );
    try {
      const result = await searchCovers(tripId, { query, page }, abort.signal, userId);
      if (mine !== sequence.current) return;
      setState((s) => ({
        query,
        items: unique(page === 1 ? result.items : [...s.items, ...result.items]),
        page,
        totalPages: result.totalPages,
        loading: null,
        failure: null,
      }));
    } catch (error) {
      if (mine !== sequence.current) return;
      const message = describeCoverError(error, 'search');
      const waiting = latest.current.onRefused(error, message);
      setState((s) => ({ ...s, loading: null, failure: waiting ? null : message }));
      if (isTripLost(error)) latest.current.onTripLost();
      else if (isForbidden(error)) latest.current.onForbidden();
    } finally {
      if (mine === sequence.current) running.current = null;
    }
  }

  return {
    ...state,
    hasMore: state.page > 0 && state.page < state.totalPages,
    search: (query: string) => void run(query, 1),
    more: () => {
      if (state.query !== null && state.loading === null) void run(state.query, state.page + 1);
    },
  };
}
