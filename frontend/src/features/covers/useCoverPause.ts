import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

import { ApiError } from '@/api/client';

type Pause = { until: number; message: string };
/** What was refused: only searching, or choosing a cover. */
type Scope = 'search' | 'choice';

/**
 * A `Retry-After` outlives the dialog it was learnt in. Kept in memory, per client and account:
 * nothing of it is written anywhere.
 */
const pauses = new WeakMap<QueryClient, Map<string, Pause>>();

function pauseOf(client: QueryClient, key: string): Pause | null {
  const pause = pauses.get(client)?.get(key);
  return pause && pause.until > Date.now() ? pause : null;
}

function useScope(userId: string | null, scope: Scope) {
  const client = useQueryClient();
  const key = `${scope}:${userId ?? ''}`;
  const [pause, setPause] = useState<Pause | null>(() => pauseOf(client, key));
  useEffect(() => {
    if (pause === null) return;
    const timer = setTimeout(() => setPause(null), Math.max(0, pause.until - Date.now()));
    return () => clearTimeout(timer);
  }, [pause]);

  /** @returns whether the error said how long to wait */
  const note = useCallback(
    (error: unknown, message: string) => {
      if (!(error instanceof ApiError) || !error.retryAfterSeconds) return false;
      const next = { until: Date.now() + error.retryAfterSeconds * 1000, message };
      const known = pauses.get(client) ?? new Map<string, Pause>();
      pauses.set(client, known.set(key, next));
      setPause(next);
      return true;
    },
    [client, key],
  );

  return { message: pause?.message ?? null, note };
}

/**
 * After a refusal that says how long to wait, nothing of that kind is sent until then. The server
 * stops searches before it stops choices, to leave room to choose from what was found: so a refused
 * search holds searching only, while a refused choice holds both.
 */
export function useCoverPause(userId: string | null) {
  const search = useScope(userId, 'search');
  const choice = useScope(userId, 'choice');
  return {
    searchPaused: search.message ?? choice.message,
    choicePaused: choice.message,
    noteSearch: search.note,
    noteChoice: choice.note,
  };
}
