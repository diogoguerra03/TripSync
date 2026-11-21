import { StyleSheet, View } from 'react-native';

import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { Text } from '@/components/Text';
import { spacing } from '@/theme';

import { formatDateRange } from './format';
import type { TripWithStatus } from './types';

/**
 * A trip summary: a 16:9 colored cover with the destination's initial on top and a separate white
 * content section below. Cards of the same width have the same height whatever their text: the
 * cover keeps its aspect ratio and every text line is truncated to one line with a fixed line
 * height.
 *
 * `trip.status` comes from `useTrips` (computed once, after hydration); the card does not derive it.
 * The card fills the width its parent gives it: sizing is the grid's job (see `TripGrid`).
 */
export function TripCard({ trip }: { trip: TripWithStatus }) {
  const dates = formatDateRange(trip.startDate, trip.endDate);
  const destination = `${trip.destinationCity}, ${trip.country}`;
  const initial = (Array.from(trip.destinationCity.trim())[0] ?? '').toUpperCase();
  const { status } = trip;
  const statusLabel = status === 'upcoming' ? 'Upcoming' : 'Past';

  return (
    <Card
      role="article"
      accessible
      accessibilityLabel={`${trip.name}. ${destination}. ${dates}. ${statusLabel}.`}
    >
      <View style={[styles.cover, { backgroundColor: trip.coverColor }]}>
        <Text
          variant="display"
          color="onPrimary"
          style={styles.initial}
          aria-hidden
          importantForAccessibility="no-hide-descendants"
        >
          {initial}
        </Text>
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text variant="heading" numberOfLines={1} style={styles.title}>
            {trip.name}
          </Text>
          <Badge label={statusLabel} tone={status === 'upcoming' ? 'accent' : 'neutral'} />
        </View>
        <Text color="muted" numberOfLines={1}>
          {destination}
        </Text>
        <View style={styles.meta}>
          <Text variant="label" numberOfLines={1}>
            {dates}
          </Text>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  cover: { width: '100%', aspectRatio: 16 / 9, alignItems: 'center', justifyContent: 'center' },
  initial: { opacity: 0.85, fontSize: 56, lineHeight: 64 },
  // Fixed line heights keep the height constant: 16 + 16 padding, a 26 title row, 4 + 24
  // destination, 4 + 8 + 20 dates = 118.
  body: { padding: spacing.lg, gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1 },
  meta: { marginTop: spacing.sm, gap: 2 },
});
