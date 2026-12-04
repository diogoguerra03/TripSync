import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

function subscribe(changed: () => void) {
  if (Platform.OS === 'web') {
    // Tests set the web platform without a DOM.
    if (typeof document === 'undefined') return () => {};
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }
  const subscription = AppState.addEventListener('change', changed);
  return () => subscription.remove();
}

const read = () =>
  Platform.OS === 'web'
    ? typeof document === 'undefined' || document.visibilityState !== 'hidden'
    : AppState.currentState !== 'background' && AppState.currentState !== 'inactive';

/** Whether the app (native) or the browser tab (web) is the one being looked at. */
export function useAppVisible(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}
