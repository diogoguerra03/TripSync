import { Link } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { Text } from '@/components/Text';
import { CoverCredit, CoverImage, useCoverPhoto } from '@/features/covers/CoverPhoto';
import { focusRing, radii, spacing } from '@/theme';

import { formatDateRange, TRIP_STATUS_LABEL } from './format';
import type { TripWithStatus } from './types';

/**
 * A trip summary: a 16:9 cover (the chosen photograph, else a color with the destination's initial)
 * and a separate white content section below. Cards of the same width have the same height whatever their text: the
 * cover keeps its aspect ratio and every text line is truncated to one line with a fixed line
 * height.
 *
 * `trip.status` comes from `useTrips` (computed once, after hydration); the card does not derive it.
 * The card fills the width its parent gives it: sizing is the grid's job (see `TripGrid`).
 *
 * The whole card is a link to the trip's details (on web a real `<a href>`: open in a new tab,
 * copy the address, browser history). It is named by its summary and says where it leads. The
 * photograph's credit has links of its own, so it lies over the cover as a sibling of that link.
 */
export function TripCard({ trip }: { trip: TripWithStatus }) {
  const dates = formatDateRange(trip.startDate, trip.endDate);
  const destination = `${trip.destinationCity}, ${trip.country}`;
  const initial = (Array.from(trip.destinationCity.trim())[0] ?? '').toUpperCase();
  const { status } = trip;
  const statusLabel = TRIP_STATUS_LABEL[status];

  const [focused, setFocused] = useState(false);
  const photo = useCoverPhoto(trip.cover, 'card');

  const card = (
    <Link href={`/trips/${encodeURIComponent(trip.id)}`} asChild>
      {/* Link's Slot needs a plain style object (no array/function) on its child. */}
      <Pressable
        accessibilityRole="link"
        accessible
        accessibilityLabel={`${trip.name}. ${destination}. ${dates}. ${statusLabel}.`}
        accessibilityHint="Opens the trip details"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={StyleSheet.flatten([
          styles.link,
          focused && Platform.OS !== 'web' && styles.linkFocused,
        ])}
      >
        <Card>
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
            {photo.uri ? <CoverImage uri={photo.uri} onError={photo.fail} /> : null}
          </View>
          <View style={styles.body}>
            <View style={styles.titleRow}>
              <Text variant="heading" numberOfLines={1} style={styles.title}>
                {trip.name}
              </Text>
              <Badge label={statusLabel} tone={status === 'past' ? 'neutral' : 'accent'} />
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
      </Pressable>
    </Link>
  );

  return (
    <View>
      {card}
      {photo.uri && trip.cover ? (
        // The cover's own box, laid over it: only the credit in it takes presses.
        <View pointerEvents="box-none" style={styles.creditArea}>
          <CoverCredit cover={trip.cover} overlay />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  link: { borderRadius: radii.lg, cursor: 'pointer' },
  linkFocused: focusRing,
  cover: { width: '100%', aspectRatio: 16 / 9, alignItems: 'center', justifyContent: 'center' },
  initial: { opacity: 0.85, fontSize: 56, lineHeight: 64 },
  creditArea: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    aspectRatio: 16 / 9,
    padding: spacing.sm,
    justifyContent: 'flex-end',
    alignItems: 'flex-start',
  },
  // Fixed line heights keep the height constant: 16 + 16 padding, a 26 title row, 4 + 24
  // destination, 4 + 8 + 20 dates = 118.
  body: { padding: spacing.lg, gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1 },
  meta: { marginTop: spacing.sm, gap: 2 },
});
