import * as Router from 'expo-router';

/**
 * Whether the screen this runs in is the one on top. Expo Router keeps the screens under the current one
 * mounted (the Login screen stays beneath Register after a cold load), and each would otherwise run its own
 * challenge. Outside a navigator (tests, a bare component) there is nothing to ask: it counts as focused.
 */
export function useScreenFocused(): boolean {
  const useIsFocused = Router.useIsFocused;
  if (typeof useIsFocused !== 'function') return true;
  try {
    // The function never changes between renders, so the order of hooks does.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useIsFocused();
  } catch {
    return true; // no navigation context
  }
}
