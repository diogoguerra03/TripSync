import { Text } from '@/components/Text';

import type { TripMapProps } from './types';

/**
 * Native has no map renderer yet (Phase 6.5B), and nothing of the web one is imported here, so Expo
 * Go keeps working. `TripMap.web.tsx` replaces this file on the web.
 */
export const mapSupported: boolean = false;

export function TripMap(_: TripMapProps) {
  return <Text color="muted">The map is available on the web.</Text>;
}
