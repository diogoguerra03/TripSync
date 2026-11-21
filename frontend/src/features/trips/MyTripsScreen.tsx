import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { Icon } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { colors, spacing } from '@/theme';

import { TripGrid } from './TripGrid';
import type { TripWithStatus } from './types';
import { useTrips, type TripsResult } from './useTrips';

function NewTripButton() {
  // Not wired yet: creating trips needs auth and the trips API.
  return <Button label="New trip" disabled accessibilityHint="Creating trips is coming soon" />;
}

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
export function MyTripsView({ upcoming, past, isLoading, error, refetch }: TripsResult) {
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
        description="Plan your first adventure and invite your friends along."
        action={<NewTripButton />}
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
      action={!isLoading && !error && hasTrips ? <NewTripButton /> : undefined}
    >
      {content}
    </Screen>
  );
}

export function MyTripsScreen() {
  return <MyTripsView {...useTrips()} />;
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
});
