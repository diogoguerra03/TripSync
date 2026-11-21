import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { Text } from '@/components/Text';
import { spacing } from '@/theme';

import { formatDateRange, formatParticipants } from './format';
import type { TripWithStatus } from './types';

/**
 * A trip summary: a 16:9 destination image on top and a separate white content section below.
 * Nothing is ever drawn over the photo. Cards of the same width have the same height whatever their
 * text: the image keeps its aspect ratio and every text line is truncated to one line with a fixed
 * line height.
 *
 * `trip.status` comes from `useTrips` (computed once, after hydration); the card does not derive it.
 * The card fills the width its parent gives it: sizing is the grid's job (see `TripGrid`).
 */
export function TripCard({ trip }: { trip: TripWithStatus }) {
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = trip.coverImage != null && !imageFailed;
  const dates = formatDateRange(trip.startDate, trip.endDate);
  const participants = formatParticipants(trip.participantsCount);
  const { status } = trip;
  const statusLabel = status === 'upcoming' ? 'Upcoming' : 'Past';

  return (
    <Card
      role="article"
      accessible
      accessibilityLabel={`${trip.destination}, ${trip.country}. ${dates}. ${participants}. ${statusLabel}.`}
    >
      <View style={[styles.cover, { backgroundColor: trip.coverColor }]}>
        {showImage ? (
          <Image
            source={trip.coverImage}
            style={styles.image}
            resizeMode="cover"
            alt=""
            accessibilityIgnoresInvertColors
            onError={() => setImageFailed(true)}
          />
        ) : (
          // Only when there is no photo, so this is never text over a photo.
          <Text
            variant="display"
            color="onPrimary"
            style={styles.initial}
            aria-hidden
            importantForAccessibility="no-hide-descendants"
          >
            {trip.destination.charAt(0).toUpperCase()}
          </Text>
        )}
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text variant="heading" numberOfLines={1} style={styles.title}>
            {trip.destination}
          </Text>
          <Badge label={statusLabel} tone={status === 'upcoming' ? 'accent' : 'neutral'} />
        </View>
        <Text color="muted" numberOfLines={1}>
          {trip.country}
        </Text>
        <View style={styles.meta}>
          <Text variant="label" numberOfLines={1}>
            {dates}
          </Text>
          <Text variant="caption" color="muted" numberOfLines={1}>
            {participants}
          </Text>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  cover: { width: '100%', aspectRatio: 16 / 9, alignItems: 'center', justifyContent: 'center' },
  // Explicit size: on web, Image otherwise keeps the bundled file's natural size.
  image: { width: '100%', height: '100%' },
  initial: { opacity: 0.85, fontSize: 56, lineHeight: 64 },
  // Fixed line heights keep the height constant: 16 + 16 padding, a 26 title row, 4 + 24 country,
  // 4 + 8 + 20 dates, 2 + 18 travelers = 138.
  body: { padding: spacing.lg, gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1 },
  meta: { marginTop: spacing.sm, gap: 2 },
});
