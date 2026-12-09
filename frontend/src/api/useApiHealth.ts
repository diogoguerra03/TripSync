import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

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

  // The browser knows at once when the network is gone or back: no need to wait for a check.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const lost = () => setStatus('offline');
    const back = () => {
      setStatus('checking');
      setAttempt((n) => n + 1);
    };
    window.addEventListener('offline', lost);
    window.addEventListener('online', back);
    return () => {
      window.removeEventListener('offline', lost);
      window.removeEventListener('online', back);
    };
  }, []);

  const recheck = useCallback(() => {
    setStatus('checking');
    setAttempt((n) => n + 1);
  }, []);

  return { status, recheck };
}
