import { Link } from 'expo-router';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { StatusChip } from '@/components/StatusChip';
import { Text } from '@/components/Text';
import { usePressFeedback } from '@/components/usePressFeedback';
import { CoverCredit, CoverImage, useCoverPhoto } from '@/features/covers/CoverPhoto';
import { coverHref } from '@/features/covers/hrefs';
import { colors, focusRing, MIN_TOUCH, radii, spacing, useIsReady, useLayout } from '@/theme';

import { CoverPlaceholder } from './CoverPlaceholder';
import { getTripStatus } from './dates';
import { formatDateRange, formatDuration, TRIP_STATUS_LABEL } from './format';
import type { Section } from './sections';
import { TripSectionLinks } from './TripSectionLinks';
import type { TripDetails } from './types';

type IconName = ComponentProps<typeof Icon>['name'];
type Href = ComponentProps<typeof Link>['href'];

type Props = {
  trip: TripDetails;
  isOwner: boolean;
  /** The trip is busy (or being handed over): editing waits. */
  busy: boolean;
  editHref: Href;
  /** Opens another section of the trip, as its tabs and bar do. */
  onSection: (section: Section) => void;
};

/** Height of the cover band of a trip without a picture. */
const PLACEHOLDER_HEIGHT = 88;

/**
 * The trip at a glance, in one card: its cover (with the owner's way to change it), when and for
 * how long, who goes, and what it is about.
 *
 * Below it, the ways into the other sections (on phones two of them are otherwise under More).
 *
 * What is not here is deliberate. The destination is the page's own subtitle, so it is not
 * repeated. Counts of activities, bookings or spending are not shown either: Overview asks for none of that data, and a number that appears only after another
 * section was opened (or that reads 0 before it is known) would be worse than no number.
 */
export function TripOverview({ trip, isOwner, busy, editHref, onSection }: Props) {
  const isReady = useIsReady();
  // Same definition as the cards on My Trips (`getTripStatus`); the clock is read after hydration.
  const status = isReady ? getTripStatus(trip.startDate, trip.endDate, new Date()) : null;
  const duration = formatDuration(trip.startDate, trip.endDate);
  // A trip of one has nobody to count; only when the server said.
  const travellers =
    trip.memberCount !== null && trip.memberCount > 1 ? `${trip.memberCount} travellers` : null;
  // A saved cover that cannot be shown is still there to be changed or removed.
  const coverAction = trip.cover || trip.coverUnreadable ? 'Change cover' : 'Add cover';
  const action = isOwner ? (
    <CoverAction href={coverHref(trip.id)} label={coverAction} disabled={busy} />
  ) : null;

  return (
    <>
      <Card accessibilityLabel="Trip summary">
        <TripCover trip={trip}>{action}</TripCover>
        <View style={styles.body}>
          <View style={styles.facts}>
            <View style={styles.dates}>
              <Fact
                icon="calendar-outline"
                value={formatDateRange(trip.startDate, trip.endDate)}
                detail={duration}
              />
              {status ? (
                <StatusChip
                  status={status}
                  defaultStatus="upcoming"
                  label={TRIP_STATUS_LABEL[status]}
                  tone={status === 'active' ? 'brand' : 'neutral'}
                />
              ) : null}
            </View>
            {travellers ? <Fact icon="people-outline" value={travellers} /> : null}
          </View>
          {trip.description ? (
            <View style={styles.about}>
              <Text selectable>{trip.description}</Text>
              {isOwner ? (
                <TextLink
                  href={editHref}
                  icon="create-outline"
                  text="Edit description"
                  label="Edit description"
                  disabled={busy}
                />
              ) : null}
            </View>
          ) : isOwner ? (
            <TextLink
              href={editHref}
              icon="add"
              text="Add a description"
              label="Add a description"
              disabled={busy}
            />
          ) : null}
        </View>
      </Card>
      <TripSectionLinks onOpen={onSection} />
    </>
  );
}

/**
 * The head of the card: the chosen photograph with its credit, else the trip's soft tone with its
 * quiet route. The tone is always underneath the photograph, so a photograph that does not load
 * gives way to it in the same box and nothing moves. The owner's cover action sits inside it.
 */
function TripCover({ trip, children }: { trip: TripDetails; children: ReactNode }) {
  const { isWide } = useLayout();
  const photo = useCoverPhoto(trip.cover, isWide ? 'wideBanner' : 'banner');
  // A cover that was chosen keeps its box whether or not the photograph shows, so one that fails
  // to load changes nothing around it. Without a cover the card gets a slimmer band.
  if (trip.cover) {
    return (
      <View
        testID="cover-banner"
        style={[styles.cover, isWide ? styles.coverWide : styles.coverNarrow]}
      >
        <CoverPlaceholder color={trip.coverColor} align="start" />
        {photo.uri ? (
          <CoverImage uri={photo.uri} alt={trip.cover.altText} onError={photo.fail} />
        ) : null}
        {/* The action first, then the credit: the order they are read and tabbed in is the order
            they are seen in (the action is at the top, the credit at the bottom). */}
        {children ? <View style={styles.actionOnPhoto}>{children}</View> : null}
        {photo.uri ? (
          <View style={styles.coverCredit}>
            <CoverCredit cover={trip.cover} overlay />
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={styles.band}>
      <CoverPlaceholder color={trip.coverColor} align="start" />
      {children ? <View style={styles.actionOnBand}>{children}</View> : null}
    </View>
  );
}

function Fact({ icon, value, detail }: { icon: IconName; value: string; detail?: string | null }) {
  return (
    <View style={styles.fact}>
      <Icon name={icon} size={20} color={colors.primary} />
      <Text variant="label" style={styles.factText}>
        {value}
        {detail ? (
          <Text variant="label" color="muted" style={styles.regular}>
            {` · ${detail}`}
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

/**
 * Changing the cover, as a small pill on the cover itself. The pill is drawn 32 px tall, inside a
 * real 44 px target; it has a light backing so it reads over any photograph.
 */
function CoverAction({ href, label, disabled }: { href: Href; label: string; disabled: boolean }) {
  const [focused, setFocused] = useState(false);
  const press = usePressFeedback(!disabled);
  const control = (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      // Link's Slot needs a plain style object (no array or function) on its child.
      style={StyleSheet.flatten([
        styles.coverActionTarget,
        focused && Platform.OS !== 'web' && styles.focused,
      ])}
    >
      <Animated.View style={[styles.coverActionPill, press.style]}>
        <Icon name="image-outline" size={16} color={disabled ? colors.muted : colors.primary} />
        <Text variant="label" color={disabled ? 'muted' : 'onPrimarySoft'}>
          {label}
        </Text>
      </Animated.View>
    </Pressable>
  );
  // While disabled there is no Link at all: on the web a disabled link keeps its `href`, and a
  // click would still follow it, reloading the page and losing what is under way.
  return disabled ? (
    control
  ) : (
    <Link href={href} asChild>
      {control}
    </Link>
  );
}

function TextLink({
  href,
  icon,
  text,
  label,
  disabled,
}: {
  href: Href;
  icon: IconName;
  text: string;
  label: string;
  disabled: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const control = (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      // Link's Slot needs a plain style object (no array or function) on its child.
      style={StyleSheet.flatten([
        styles.textLink,
        focused && Platform.OS !== 'web' && styles.focused,
      ])}
    >
      <Icon name={icon} size={18} color={disabled ? colors.muted : colors.primary} />
      <Text variant="label" color={disabled ? 'muted' : 'primary'}>
        {text}
      </Text>
    </Pressable>
  );
  return disabled ? (
    control
  ) : (
    <Link href={href} asChild>
      {control}
    </Link>
  );
}

const styles = StyleSheet.create({
  // The card clips its children, so the photograph and the band follow its rounded corners.
  cover: { width: '100%', overflow: 'hidden', backgroundColor: colors.primarySoft },
  coverNarrow: { aspectRatio: 5 / 2, maxHeight: 180 },
  coverWide: { aspectRatio: 4, maxHeight: 240 },
  band: { width: '100%', height: PLACEHOLDER_HEIGHT, overflow: 'hidden' },
  coverCredit: {
    position: 'absolute',
    left: spacing.sm,
    right: spacing.sm,
    bottom: spacing.sm,
    alignItems: 'flex-start',
  },
  actionOnPhoto: { position: 'absolute', top: 2, right: 2 },
  actionOnBand: {
    position: 'absolute',
    top: (PLACEHOLDER_HEIGHT - MIN_TOUCH) / 2,
    right: 2,
  },
  coverActionTarget: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xs,
    borderRadius: radii.pill,
    cursor: 'pointer',
  },
  coverActionPill: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
  },
  body: { padding: spacing.lg, gap: spacing.md },
  facts: { gap: spacing.sm },
  dates: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.md,
    rowGap: spacing.xs,
  },
  fact: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
  factText: { flexShrink: 1 },
  regular: { fontWeight: '400' },
  about: { gap: spacing.xs, alignItems: 'flex-start' },
  textLink: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  focused: focusRing,
});
