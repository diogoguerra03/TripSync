import { useCallback, useEffect, useState } from 'react';

import { fetchHealth } from './health';

export type ApiHealthStatus = 'checking' | 'online' | 'offline';

/** A health check that takes longer than this counts as offline. */
const HEALTH_TIMEOUT_MS = 5000;

/** Pings the backend health endpoint on mount and whenever `recheck` is called. */
export function useApiHealth() {
  const [status, setStatus] = useState<ApiHealthStatus>('checking');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    fetchHealth(controller.signal)
      .then(() => !cancelled && setStatus('online'))
      .catch(() => !cancelled && setStatus('offline'));
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt]);

  const recheck = useCallback(() => {
    setStatus('checking');
    setAttempt((n) => n + 1);
  }, []);

  return { status, recheck };
}
