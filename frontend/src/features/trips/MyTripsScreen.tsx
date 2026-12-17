import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SectionHeader } from '@/components/SectionHeader';
import { useToast } from '@/components/feedback';
import { Icon } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { PendingInvitationsView } from '@/features/invitations/PendingInvitations';
import { useMyInvitations } from '@/features/invitations/useMyInvitations';
import { colors, spacing } from '@/theme';

import { TripGrid, unmeasured } from './TripGrid';
import { myTripsRefreshKeys, refetchActive } from './refreshQueries';
import type { TripWithStatus } from './types';
import { useTrips, type TripsResult } from './useTrips';

const openNewTrip = () => router.push('/trips/new');

/**
 * How long a creation notice waits for its trip to show up in the loaded list. After that it is
 * dropped: a notice that appeared much later, after the user went elsewhere or after an unrelated
 * refetch, would be confusing, and it would announce something that is no longer news.
 */
export const CREATED_NOTICE_WAIT_MS = 10_000;
/**
 * With no trips, the longest "No trips yet" waits for the invitations still being read: shown
 * together, the invitations above never push the empty state down (a layout shift). Trips that
 * exist are never held back.
 */
export const EMPTY_WAITS_FOR_INBOX_MS = 1500;

/** One group of trips under its heading. A group with no trips is not drawn at all. */
function Section({ title, trips }: { title: string; trips: TripWithStatus[] }) {
  return trips.length === 0 ? null : <Group title={title} trips={trips} />;
}

/**
 * Its own component, so a group that empties and fills again starts unmeasured again: the heading
 * waits for the grid, because until the grid knows its width its cards are stacked in one column,
 * and a heading drawn below them would jump up when they settle into rows.
 */
function Group({ title, trips }: { title: string; trips: TripWithStatus[] }) {
  const [measured, setMeasured] = useState(false);
  return (
    <View style={[styles.section, !measured && unmeasured]}>
      <SectionHeader title={title} />
      <TripGrid trips={trips} onMeasured={() => setMeasured(true)} />
    </View>
  );
}

/**
 * Presentational part of the screen: everything it shows comes from props, so loading, error,
 * empty and loaded states can each be rendered without a data source.
 */
export function MyTripsView({
  active,
  upcoming,
  past,
  isLoading,
  error,
  isRefreshing,
  refreshFailed,
  refetch,
  inbox,
  inboxLoading = false,
  onRefresh,
}: TripsResult & {
  /** The pending-invitations card: independent of the trips below (it never hides them). */
  inbox?: ReactNode;
  /** The invitations are being read for the first time. */
  inboxLoading?: boolean;
  /** Pull-to-refresh: reads the trips and the invitations again. */
  onRefresh?: () => Promise<unknown>;
}) {
  const hasTrips = active.length + upcoming.length + past.length > 0;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!inboxLoading) return;
    const timer = setTimeout(() => setWaited(true), EMPTY_WAITS_FOR_INBOX_MS);
    return () => clearTimeout(timer);
  }, [inboxLoading]);
  const holding = inboxLoading && !waited && !isLoading && !error && !hasTrips;

  let content;
  if (isLoading || holding) {
    content = <EmptyState loading title="Loading your trips" />;
  } else if (error) {
    content = (
      <LoadError
        title="Could not load your trips"
        description="Check your connection and try again."
        onRetry={refetch}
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
        <Section title="Active now" trips={active} />
        <Section title="Upcoming" trips={upcoming} />
        <Section title="Past trips" trips={past} />
      </>
    );
  }

  return (
    <Screen
      title="My Trips"
      onRefresh={onRefresh}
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
        <Banner
          tone="error"
          message="Showing saved results. We couldn't refresh your trips."
          action={<Button label="Try again" variant="secondary" onPress={refetch} />}
        />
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
    ? [...trips.active, ...trips.upcoming, ...trips.past].find((trip) => trip.id === createdId)
    : undefined;
  const createdName = createdTrip?.name;

  useEffect(() => {
    if (!createdId || createdName === undefined || announced.current.has(createdId)) return;
    announced.current.add(createdId);
    toast.success('Trip created', { description: createdName, id: `trip-created:${createdId}` });
    setCreatedId(null);
  }, [createdId, createdName, toast]);

  const inbox = useMyInvitations();
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const onRefresh = useCallback(
    () => refetchActive(queryClient, myTripsRefreshKeys(userId)),
    [queryClient, userId],
  );
  return (
    <MyTripsView
      onRefresh={onRefresh}
      {...trips}
      inbox={<PendingInvitationsView {...inbox} />}
      inboxLoading={inbox.isLoading}
    />
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
});
