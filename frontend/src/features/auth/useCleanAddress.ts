import { useEffect } from 'react';

/**
 * Web: takes a one-time code out of the address bar and this history entry. `null`: not yet (the
 * address is still needed).
 */
export function useCleanAddress(path: string | null) {
  useEffect(() => {
    if (path === null) return;
    // After the router, which writes the address of the screen it has just mounted.
    const timer = setTimeout(() => {
      if (window.location.pathname === path) {
        window.history.replaceState(window.history.state, '', path);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [path]);
}
