import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { spacing } from '@/theme';

import { TripCard } from './TripCard';
import type { TripWithStatus } from './types';

const GAP = spacing.lg;
/** Narrowest a card gets before the grid drops to fewer columns. */
const MIN_CARD_WIDTH = 280;

export function columnsFor(width: number): 1 | 2 | 3 {
  if (width >= 3 * MIN_CARD_WIDTH + 2 * GAP) return 3;
  if (width >= 2 * MIN_CARD_WIDTH + GAP) return 2;
  return 1;
}

/**
 * Responsive grid of trip cards: 1, 2 or 3 equal columns chosen from the grid's own measured width
 * (not the window), so it follows the content column on any screen. Cards have a fixed width and
 * rows are left-aligned, so an incomplete last row never stretches.
 *
 * Hydration: the grid is never server-rendered with real sizes. The first render is a single
 * full-width column, hidden (opacity 0) until `onLayout` reports the real width.
 */
export function TripGrid({ trips }: { trips: TripWithStatus[] }) {
  const [width, setWidth] = useState<number | null>(null);
  const columns = width === null ? 1 : columnsFor(width);
  const cardWidth = width === null ? '100%' : Math.floor((width - GAP * (columns - 1)) / columns);

  return (
    <View
      style={[styles.grid, width === null && styles.unmeasured]}
      onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}
    >
      {trips.map((trip) => (
        <View
          key={trip.id}
          style={{ width: cardWidth, maxWidth: '100%', flexGrow: 0, flexShrink: 0 }}
        >
          <TripCard trip={trip} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    alignItems: 'flex-start',
    gap: GAP,
  },
  unmeasured: { opacity: 0 },
});
