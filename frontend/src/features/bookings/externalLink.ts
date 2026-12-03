import { Linking, Platform } from 'react-native';

import { openableUrl } from './logic';

/**
 * Opens a booking's link, and only when it is a valid https address (checked again here, whatever
 * the server stored). The browser gets no `opener` and no referrer.
 */
export function openExternal(url: string | null): boolean {
  const safe = openableUrl(url);
  if (safe === null) return false;
  if (Platform.OS === 'web') {
    window.open(safe, '_blank', 'noopener,noreferrer');
  } else {
    void Linking.openURL(safe).catch(() => {});
  }
  return true;
}
