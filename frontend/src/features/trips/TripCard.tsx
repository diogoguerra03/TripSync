import { Link } from 'expo-router';
import { useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/Card';
import { Text } from '@/components/Text';
import { usePressFeedback } from '@/components/usePressFeedback';
import { CoverCredit, CoverImage, useCoverPhoto } from '@/features/covers/CoverPhoto';
import { focusRing, radii, spacing, useLayout } from '@/theme';

import { CoverPlaceholder } from './CoverPlaceholder';
import { tripDuration } from './dates';
import { formatDateRange } from './format';
import type { TripWithStatus } from './types';

/** The cover of a photograph is twice as wide as it is tall. */
const COVER_RATIO = 2;
/** On a phone, the cover of a trip without a photograph: only a tone and a drawing, so slim. */
const PLACEHOLDER_HEIGHT_PHONE = 104;

const SPOKEN_STATUS = { active: 'Active now', upcoming: '', past: 'Past' } as const;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * A trip summary: a 2:1 cover (the chosen photograph, else a soft tone with a quiet route drawn on
 * it) and the trip's words below it on the white card: the title (up to two lines), the
 * destination, the dates with the length of the trip, and one quiet line for where the trip stands
 * today and who goes. Cards in a row are as tall as the tallest of them (see `TripGrid`), so a long
 * title never leaves a ragged row, and nothing depends on an image having loaded.
 *
 * The card does not repeat its state as a badge: the section it is in (Active now, Upcoming, Past
 * trips) says it. The state is still in the accessible name, as the card is read on its own.
 *
 * `trip.status` and `trip.timing` come from `useTrips` (computed once, after hydration); the card
 * derives nothing from the clock. The card fills the width its parent gives it.
 *
 * The whole card is a link to the trip's details (on web a real `<a href>`: open in a new tab,
 * copy the address, browser history). It is named by its summary, with the complete title, and says
 * where it leads. The photograph's credit has links of its own, so it lies over the cover as a
 * sibling of that link.
 */
export function TripCard({ trip }: { trip: TripWithStatus }) {
  const dates = formatDateRange(trip.startDate, trip.endDate);
  const length = tripDuration(trip.startDate, trip.endDate);
  const days = length ? plural(length.days, 'day', 'days') : null;
  const destination = `${trip.destinationCity}, ${trip.country}`;
  // Only when the list said, and only when there is someone else: a trip of one needs no count.
  const travellers =
    typeof trip.memberCount === 'number' && trip.memberCount > 1
      ? plural(trip.memberCount, 'traveller', 'travellers')
      : null;
  const timing = trip.timing ?? null;
  const quiet = [timing, travellers].filter(Boolean).join(' · ');
  const spoken = [
    trip.name,
    destination,
    days ? `${dates}, ${days}` : dates,
    timing,
    travellers,
    SPOKEN_STATUS[trip.status],
  ]
    .filter(Boolean)
    .join('. ');

  const [focused, setFocused] = useState(false);
  const photo = useCoverPhoto(trip.cover, 'card');
  const press = usePressFeedback(true);
  // Phone only; decided by whether a photograph was chosen (not whether it loaded), so a photograph
  // that fails never changes the card's height.
  const { isWide } = useLayout();
  const slim = !isWide && !trip.cover;

  const card = (
    <Link href={`/trips/${encodeURIComponent(trip.id)}`} asChild>
      {/* Link's Slot needs a plain style object (no array/function) on its child. */}
      <Pressable
        accessibilityRole="link"
        accessible
        accessibilityLabel={`${spoken}.`}
        accessibilityHint="Opens the trip details"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={StyleSheet.flatten([
          styles.link,
          focused && Platform.OS !== 'web' && styles.linkFocused,
        ])}
      >
        {/* The feedback scales this view, never the link: the target keeps its size and place. */}
        <Animated.View style={[styles.fill, press.style]}>
          <Card style={styles.fill}>
            <View
              style={[styles.cover, slim && styles.coverSlim, { backgroundColor: trip.coverColor }]}
            >
              <CoverPlaceholder color={trip.coverColor} />
              {photo.uri ? <CoverImage uri={photo.uri} onError={photo.fail} /> : null}
            </View>
            <View style={[styles.body, !isWide && styles.bodyPhone]}>
              <Text variant="heading" numberOfLines={2}>
                {trip.name}
              </Text>
              <Text color="muted" numberOfLines={1} style={styles.destination}>
                {destination}
              </Text>
              <View style={[styles.facts, !isWide && styles.factsPhone]}>
                <Text variant="label" numberOfLines={1}>
                  {dates}
                  {days ? (
                    <Text variant="label" color="muted" style={styles.regular}>
                      {` · ${days}`}
                    </Text>
                  ) : null}
                </Text>
                {quiet ? (
                  <Text
                    variant="caption"
                    color={trip.status === 'active' ? 'onPrimarySoft' : 'muted'}
                    numberOfLines={1}
                    style={trip.status === 'active' ? styles.emphasis : undefined}
                  >
                    {quiet}
                  </Text>
                ) : null}
              </View>
            </View>
          </Card>
        </Animated.View>
      </Pressable>
    </Link>
  );

  return (
    <View style={styles.fill}>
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
  fill: { flex: 1 },
  link: { flex: 1, borderRadius: radii.lg, cursor: 'pointer' },
  linkFocused: focusRing,
  cover: { width: '100%', aspectRatio: COVER_RATIO },
  coverSlim: { aspectRatio: undefined, height: PLACEHOLDER_HEIGHT_PHONE },
  creditArea: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    aspectRatio: COVER_RATIO,
    padding: spacing.sm,
    justifyContent: 'flex-end',
    alignItems: 'flex-start',
  },
  // The facts hang at the bottom, so cards of a row line up whatever the title took.
  body: { flex: 1, padding: spacing.lg, gap: spacing.xs },
  bodyPhone: { padding: spacing.md + 2, gap: 2 },
  destination: { fontSize: 14, lineHeight: 20 },
  facts: { marginTop: 'auto', paddingTop: spacing.sm, gap: 2 },
  factsPhone: { paddingTop: spacing.xs },
  regular: { fontWeight: '400' },
  emphasis: { fontWeight: '600' },
});
