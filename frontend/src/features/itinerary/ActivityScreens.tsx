import { useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ActivityDto } from '@/api/activities';
import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import type { TripDto } from '@/api/trips';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { ModalSheet } from '@/components/ModalSheet';
import { useLockTabBar } from '@/components/tabBarLock';
import { useAuth } from '@/features/auth/AuthProvider';
import { parseIsoParts } from '@/features/trips/dates';
import { useTrip, type TripResult } from '@/features/trips/useTrip';
import { spacing } from '@/theme';

import { ActivityForm } from './ActivityForm';
import { itineraryHref, parseView, type ItineraryView } from './hrefs';
import { dropItinerary } from './itineraryCache';
import { useActivities } from './useActivities';

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function useParams() {
  const params = useLocalSearchParams<{
    id: string;
    activityId?: string;
    date?: string;
    day?: string;
    view?: string;
  }>();
  const date = first(params.date);
  return {
    tripId: first(params.id) as string,
    activityId: first(params.activityId) ?? '',
    date: date && parseIsoParts(date) ? date : null,
    day: first(params.day) ?? null,
    view: parseView(params.view),
  };
}

/** Forgets the itinerary once this dialog knows the trip is not accessible any more. */
function useForgetWhenLost(tripId: string, lost: boolean) {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  useEffect(() => {
    if (lost) dropItinerary(queryClient, userId, tripId);
  }, [lost, queryClient, tripId, userId]);
}

/** The dialog while there is nothing to fill in yet (or nothing to show at all). */
function Waiting({
  title,
  tripId,
  day,
  view,
  lost,
  children,
}: {
  title: string;
  tripId: string;
  day: string | null;
  view: ItineraryView;
  lost: boolean;
  children: ReactNode;
}) {
  const close = () => {
    if (lost) router.navigate('/');
    else router.dismissTo(itineraryHref(tripId, day, view));
  };
  return (
    <ModalSheet title={title} onClose={close}>
      {lost ? (
        <EmptyState
          title="Trip not found"
          description={TRIP_UNAVAILABLE_MESSAGE}
          action={<Button label="Back to My Trips" onPress={close} />}
        />
      ) : (
        <View style={styles.stack}>
          {children}
          <Button label="Close" variant="secondary" onPress={close} />
        </View>
      )}
    </ModalSheet>
  );
}

function LoadProblem({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <LoadError title={title} description="Check your connection and try again." onRetry={onRetry} />
  );
}

/** The trip as first shown, so the form never goes away once it is open. */
function useShownTrip(result: TripResult): TripDto | undefined {
  const [shown, setShown] = useState(result.trip);
  if (!shown && result.trip) setShown(result.trip);
  return result.trip ?? shown;
}

/**
 * The "Add activity" dialog, over the trip's page (a transparent modal in the trip's stack). Keyed
 * by account and trip: nothing typed carries over to another user.
 */
export function NewActivityScreen() {
  useLockTabBar();
  const { tripId, date, day, view } = useParams();
  const userId = useAuth().user?.id ?? null;
  return (
    <NewActivity key={`${userId}:${tripId}`} tripId={tripId} date={date} day={day} view={view} />
  );
}

function NewActivity({
  tripId,
  date,
  day,
  view,
}: {
  tripId: string;
  date: string | null;
  day: string | null;
  view: ItineraryView;
}) {
  const focused = useIsFocused();
  const [writeLost, setWriteLost] = useState(false);
  const result = useTrip(tripId, { enabled: focused && !writeLost });
  const trip = useShownTrip(result);
  const lost = writeLost || result.unavailable;
  useForgetWhenLost(tripId, lost);

  if (trip) {
    return (
      <ActivityForm
        trip={trip}
        first={null}
        initialDate={date}
        returnDay={day}
        returnView={view}
        lost={lost}
        onUnavailable={() => setWriteLost(true)}
      />
    );
  }
  return (
    <Waiting title="Add activity" tripId={tripId} day={day} view={view} lost={lost}>
      {result.error ? (
        <LoadProblem title="Could not load this trip" onRetry={result.refetch} />
      ) : (
        <EmptyState loading title="Loading trip" />
      )}
    </Waiting>
  );
}

export function EditActivityScreen() {
  useLockTabBar();
  const { tripId, activityId, day, view } = useParams();
  const userId = useAuth().user?.id ?? null;
  return (
    <EditActivity
      key={`${userId}:${tripId}:${activityId}`}
      tripId={tripId}
      activityId={activityId}
      day={day}
      view={view}
    />
  );
}

function EditActivity({
  tripId,
  activityId,
  day,
  view,
}: {
  tripId: string;
  activityId: string;
  day: string | null;
  view: ItineraryView;
}) {
  const focused = useIsFocused();
  // Set once a read or a write of the activities finds the trip gone: nothing more is asked.
  const [gone, setGone] = useState(false);
  const tripResult = useTrip(tripId, { enabled: focused && !gone });
  const trip = useShownTrip(tripResult);
  const list = useActivities(tripId, {
    enabled: focused && !gone && !tripResult.unavailable,
  });
  if (list.unavailable && !gone) setGone(true);
  const lost = gone || tripResult.unavailable || list.unavailable;
  // Declared after the reads above: by the time it runs they have stopped.
  useForgetWhenLost(tripId, lost);

  const current = list.activities?.find((a) => a.id === activityId);
  const [shown, setShown] = useState<ActivityDto | undefined>(current);
  if (!shown && current) setShown(current);

  if (trip && shown) {
    return (
      <ActivityForm
        trip={trip}
        first={shown}
        latest={current}
        gone={!lost && list.verified && !current}
        initialDate={shown.date}
        returnDay={day}
        returnView={view}
        lost={lost}
        onUnavailable={() => setGone(true)}
      />
    );
  }
  let content = <EmptyState loading title="Loading activity" />;
  if (list.verified && !current) {
    content = (
      <EmptyState
        title="Activity not found"
        description="It may have been deleted by another member."
      />
    );
  } else if (list.failed || list.refreshFailed) {
    content = <LoadProblem title="Could not load this activity" onRetry={list.refetch} />;
  } else if (!trip && tripResult.error) {
    content = <LoadProblem title="Could not load this trip" onRetry={tripResult.refetch} />;
  }
  return (
    <Waiting title="Edit activity" tripId={tripId} day={day} view={view} lost={lost}>
      {content}
    </Waiting>
  );
}

const styles = StyleSheet.create({ stack: { gap: spacing.md } });
