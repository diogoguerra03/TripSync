import { Link } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { CoverCredit, CoverImage, useCoverPhoto } from '@/features/covers/CoverPhoto';
import { coverHref } from '@/features/covers/hrefs';
import { useCachedActivityCount } from '@/features/itinerary/useCachedActivityCount';
import { colors, focusRing, MIN_TOUCH, radii, spacing, useIsReady, useLayout } from '@/theme';

import { getTripStatus } from './dates';
import { formatDateRange, formatDuration, TRIP_STATUS_LABEL } from './format';
import type { Section } from './sections';
import type { TripDetails } from './types';

type IconName = ComponentProps<typeof Icon>['name'];

type Props = {
  trip: TripDetails;
  isOwner: boolean;
  /** The trip is busy (or being handed over): editing waits. */
  busy: boolean;
  editHref: ComponentProps<typeof Link>['href'];
  onOpen: (section: Section) => void;
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The trip at a glance: where, when and how long, what it is about, and the way to the rest. */
export function TripOverview({ trip, isOwner, busy, editHref, onOpen }: Props) {
  const { isWide } = useLayout();
  const isReady = useIsReady();
  // Same definition as the cards on My Trips (`getTripStatus`); the clock is read after hydration.
  const status = isReady ? getTripStatus(trip.startDate, trip.endDate, new Date()) : null;
  const duration = formatDuration(trip.startDate, trip.endDate);
  const activities = useCachedActivityCount(trip.id);
  const members = trip.memberCount === null ? null : plural(trip.memberCount, 'member', 'members');
  // A saved cover that cannot be shown is still there to be changed or removed.
  const coverAction = trip.cover || trip.coverUnreadable ? 'Change cover' : 'Add cover';

  return (
    <>
      <Card accessibilityLabel="Trip summary">
        <TripBanner trip={trip} wide={isWide} />
        <View style={styles.summary}>
          <View style={styles.destination}>
            <Text variant="heading" accessibilityRole="header" aria-level={2} style={styles.grow}>
              {`${trip.destinationCity}, ${trip.country}`}
            </Text>
            {status ? (
              <Badge
                label={TRIP_STATUS_LABEL[status]}
                tone={status === 'past' ? 'neutral' : 'accent'}
              />
            ) : null}
          </View>
          <View style={styles.facts}>
            <Fact
              icon="calendar-outline"
              label="Dates"
              value={formatDateRange(trip.startDate, trip.endDate)}
            />
            {duration ? <Fact icon="time-outline" label="Duration" value={duration} /> : null}
            {members ? <Fact icon="people-outline" label="Travellers" value={members} /> : null}
          </View>
          {isOwner ? (
            <View style={styles.coverAction}>
              <TextLink
                href={coverHref(trip.id)}
                text={coverAction}
                label={coverAction}
                disabled={busy}
              />
            </View>
          ) : null}
        </View>
      </Card>

      <Card padding="default" style={styles.about}>
        <SectionHeader
          title="About this trip"
          action={
            isOwner && trip.description ? (
              <TextLink href={editHref} text="Edit" label="Edit description" disabled={busy} />
            ) : null
          }
        />
        {trip.description ? (
          <Text selectable>{trip.description}</Text>
        ) : (
          <View style={styles.emptyDescription}>
            <Text color="muted">No description yet</Text>
            {isOwner ? (
              <TextLink
                href={editHref}
                text="Add a description"
                label="Add a description"
                disabled={busy}
              />
            ) : null}
          </View>
        )}
      </Card>

      <View style={[styles.shortcuts, isWide && styles.shortcutsWide]}>
        <Shortcut
          icon="map-outline"
          title="Itinerary"
          detail={
            activities === null
              ? 'Plan your trip day by day'
              : plural(activities, 'activity', 'activities')
          }
          wide={isWide}
          onPress={() => onOpen('itinerary')}
        />
        <Shortcut
          icon="people-outline"
          title="Members"
          detail={members ?? "See who's coming"}
          wide={isWide}
          onPress={() => onOpen('members')}
        />
      </View>
    </>
  );
}

/**
 * The head of the summary: the chosen photograph with its credit, else the route banner. A
 * photograph that does not load gives way to the banner in the same box, so nothing moves.
 */
function TripBanner({ trip, wide }: { trip: TripDetails; wide: boolean }) {
  const photo = useCoverPhoto(trip.cover, wide ? 'wideBanner' : 'banner');
  if (!trip.cover) return <TravelBanner />;
  return (
    <View
      testID="cover-banner"
      style={[styles.cover, wide ? styles.coverWide : styles.coverNarrow]}
    >
      {photo.uri ? (
        <>
          <CoverImage uri={photo.uri} alt={trip.cover.altText} onError={photo.fail} />
          <View style={styles.coverCredit}>
            <CoverCredit cover={trip.cover} overlay />
          </View>
        </>
      ) : (
        <TravelBanner fill />
      )}
    </View>
  );
}

/** The cover of a trip with no picture: a small route, in the brand's own colours. Decorative. */
function TravelBanner({ fill }: { fill?: boolean }) {
  return (
    <View aria-hidden style={[styles.banner, fill && styles.bannerFill]}>
      <Icon name="location-outline" size={22} color={colors.primary} />
      <View style={styles.route} />
      <Icon name="airplane" size={28} color={colors.primary} />
      <View style={styles.route} />
      <Icon name="flag-outline" size={22} color={colors.accentStrong} />
    </View>
  );
}

function Fact({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Icon name={icon} size={20} color={colors.primary} />
      <View style={styles.factText}>
        <Text variant="caption" color="muted">
          {label}
        </Text>
        <Text variant="label">{value}</Text>
      </View>
    </View>
  );
}

function TextLink({
  href,
  text,
  label,
  disabled,
}: {
  href: ComponentProps<typeof Link>['href'];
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
      <Text variant="label" color={disabled ? 'muted' : 'primary'}>
        {text}
      </Text>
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

function Shortcut({
  icon,
  title,
  detail,
  wide,
  onPress,
}: {
  icon: IconName;
  title: string;
  detail: string;
  wide: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      // The label replaces what is written inside (and the web has no hint), so it says both.
      accessibilityLabel={`Go to ${title}, ${detail}`}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.shortcut,
        wide && styles.shortcutWide,
        pressed && styles.shortcutPressed,
        focused && Platform.OS !== 'web' && styles.focused,
      ]}
    >
      <View style={styles.shortcutIcon}>
        <Icon name={icon} size={20} color={colors.primary} />
      </View>
      <View style={styles.factText}>
        <Text variant="label">{title}</Text>
        <Text variant="caption" color="muted">
          {detail}
        </Text>
      </View>
      <Icon name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  banner: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    backgroundColor: colors.primarySoft,
  },
  bannerFill: { flex: 1, height: 'auto', alignSelf: 'stretch' },
  // Rounded here: the card does not clip, and the photograph would square off its top corners.
  cover: {
    width: '100%',
    overflow: 'hidden',
    borderTopLeftRadius: radii.lg - 1,
    borderTopRightRadius: radii.lg - 1,
    backgroundColor: colors.primarySoft,
  },
  coverWide: { aspectRatio: 21 / 9, maxHeight: 360 },
  coverNarrow: { aspectRatio: 16 / 9, maxHeight: 280 },
  coverCredit: {
    position: 'absolute',
    left: spacing.sm,
    right: spacing.sm,
    bottom: spacing.sm,
    alignItems: 'flex-start',
  },
  coverAction: { alignItems: 'flex-start', marginTop: -spacing.sm, marginBottom: -spacing.sm },
  route: {
    flex: 1,
    maxWidth: 96,
    borderTopWidth: 2,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    opacity: 0.4,
  },
  summary: { padding: spacing.lg, gap: spacing.lg },
  destination: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
  fact: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minWidth: 130 },
  factText: { flexGrow: 1, flexShrink: 1, gap: 2 },
  about: { gap: spacing.sm },
  emptyDescription: { gap: spacing.xs, alignItems: 'flex-start' },
  textLink: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    justifyContent: 'center',
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  shortcuts: { gap: spacing.md },
  shortcutsWide: { flexDirection: 'row' },
  shortcut: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    cursor: 'pointer',
  },
  shortcutWide: { flex: 1 },
  shortcutPressed: { backgroundColor: colors.surfaceMuted },
  focused: focusRing,
  shortcutIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
