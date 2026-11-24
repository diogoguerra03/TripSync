import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { Icon } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { PendingInvitations } from '@/features/invitations/PendingInvitations';
import { colors, spacing } from '@/theme';

import { TripGrid } from './TripGrid';
import type { TripWithStatus } from './types';
import { useTrips, type TripsResult } from './useTrips';

const openNewTrip = () => router.push('/trips/new');

/**
 * How long a creation notice waits for its trip to show up in the loaded list. After that it is
 * dropped: a notice that appeared much later, after the user went elsewhere or after an unrelated
 * refetch, would be confusing, and it would announce something that is no longer news.
 */
export const CREATED_NOTICE_WAIT_MS = 10_000;

function Section({
  title,
  trips,
  emptyText,
}: {
  title: string;
  trips: TripWithStatus[];
  emptyText: string;
}) {
  return (
    <View style={styles.section}>
      <Text variant="heading" accessibilityRole="header" aria-level={2}>
        {title}
      </Text>
      {trips.length === 0 ? <Text color="muted">{emptyText}</Text> : <TripGrid trips={trips} />}
    </View>
  );
}

/**
 * Presentational part of the screen: everything it shows comes from props, so loading, error,
 * empty and loaded states can each be rendered without a data source.
 */
export function MyTripsView({
  upcoming,
  past,
  isLoading,
  error,
  isRefreshing,
  refreshFailed,
  refetch,
  inbox,
}: TripsResult & {
  /** The pending-invitations card: independent of the trips below (it never hides them). */
  inbox?: ReactNode;
}) {
  const hasTrips = upcoming.length + past.length > 0;

  let content;
  if (isLoading) {
    content = <EmptyState loading title="Loading your trips" />;
  } else if (error) {
    content = (
      <EmptyState
        title="Could not load your trips"
        description="Check your connection and try again."
        action={<Button label="Try again" variant="secondary" onPress={refetch} />}
      />
    );
  } else if (!hasTrips) {
    content = (
      <EmptyState
        icon={<Icon name="airplane-outline" color={colors.primary} size={32} />}
        title="No trips yet"
        description="Your next adventure starts with a name, a place and a few dates."
        action={<Button label="Create your first trip" onPress={openNewTrip} />}
      />
    );
  } else {
    content = (
      <>
        <Section
          title="Upcoming"
          trips={upcoming}
          emptyText="No upcoming trips. Time to plan one!"
        />
        <Section title="Past" trips={past} emptyText="Your past trips will show up here." />
      </>
    );
  }

  return (
    <Screen
      title="My Trips"
      subtitle="Plan, share and relive your journeys."
      action={
        !isLoading && !error && hasTrips ? (
          <Button label="New trip" onPress={openNewTrip} />
        ) : undefined
      }
    >
      {inbox}
      {/* The trips below are the ones saved earlier: say whether they are being refreshed or the
          refresh failed, so they are never mistaken for an up-to-date list. */}
      {isRefreshing ? <Banner tone="info" message="Refreshing your trips..." /> : null}
      {refreshFailed ? (
        <View style={styles.staleBox}>
          <Banner tone="error" message="Showing saved results. We couldn't refresh your trips." />
          <Button label="Retry" variant="secondary" onPress={refetch} />
        </View>
      ) : null}
      {content}
    </Screen>
  );
}

/**
 * After creating a trip the form comes back here with `?created=<id>`. The id is turned into a
 * success toast naming the trip (taken from the loaded list, never from the URL text) and then
 * removed from the URL, so a reload does not repeat it.
 *
 * Exactly one toast per creation: it has a stable id (`trip-created:<id>`, so showing it again
 * while it is on screen only replaces it), and this screen remembers which ids it has already
 * announced, which covers the effect running twice (strict mode), the list refreshing and the
 * screen regaining focus.
 *
 * The notice is also short-lived: it waits at most `CREATED_NOTICE_WAIT_MS` for the trip to be in
 * the list, and is dropped when the screen loses focus, so a refetch that brings the trip in later
 * (or any unrelated one) never toasts.
 */
export function MyTripsScreen() {
  const trips = useTrips();
  const toast = useToast();
  // Untyped route params: this screen only needs to clear its own `created`.
  const navigation = useNavigation() as unknown as {
    setParams: (params: { created: undefined }) => void;
  };
  const { created } = useLocalSearchParams<{ created?: string }>();
  const [createdId, setCreatedId] = useState<string | null>(null);
  // The last id taken from the URL: a lingering parameter must not bring a shown one back.
  const [takenId, setTakenId] = useState<string | null>(null);
  const announced = useRef(new Set<string>());

  // Adjusting state while rendering (instead of in an effect) keeps the id from the first render.
  if (created && created !== takenId) {
    setTakenId(created);
    setCreatedId(created);
  }
  useEffect(() => {
    // The screen's own navigation object, not the global router: right after the form closes the
    // global one can still point at the screen that is being dismissed.
    if (created) navigation.setParams({ created: undefined });
  }, [created, navigation]);

  // Bounded lifetime: give up if the trip does not show up in time...
  useEffect(() => {
    if (!createdId) return;
    const timer = setTimeout(() => setCreatedId(null), CREATED_NOTICE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [createdId]);
  // ...and when the user leaves this screen. The cleanup of a focus effect also runs when strict
  // mode simulates an unmount, and then the effect is straight away run again: only a cleanup that
  // is not followed by one counts as leaving.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        void Promise.resolve().then(() => {
          if (!focused.current) setCreatedId(null);
        });
      };
    }, []),
  );

  const createdTrip = createdId
    ? [...trips.upcoming, ...trips.past].find((trip) => trip.id === createdId)
    : undefined;
  const createdName = createdTrip?.name;

  useEffect(() => {
    if (!createdId || createdName === undefined || announced.current.has(createdId)) return;
    announced.current.add(createdId);
    toast.success('Trip created!', { description: createdName, id: `trip-created:${createdId}` });
    setCreatedId(null);
  }, [createdId, createdName, toast]);

  return <MyTripsView {...trips} inbox={<PendingInvitations />} />;
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  staleBox: { gap: spacing.md },
});
