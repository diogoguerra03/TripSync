import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { ModalSheet } from '@/components/ModalSheet';
import { spacing } from '@/theme';

import { dropChecklists } from './checklistCache';
import { checklistsHref } from './hrefs';

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function useDialogParams() {
  const params = useLocalSearchParams<{ id: string; checklistId?: string; itemId?: string }>();
  return {
    tripId: first(params.id) as string,
    listId: first(params.checklistId) ?? '',
    itemId: first(params.itemId) ?? '',
  };
}

export const leaveChecklistDialog = (tripId: string) => router.dismissTo(checklistsHref(tripId));

/** Forgets the checklists once a dialog knows the trip is not accessible any more. */
export function useForgetWhenLost(tripId: string, userId: string | null, lost: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (lost) dropChecklists(queryClient, userId, tripId);
  }, [lost, queryClient, tripId, userId]);
}

/** A dialog while there is nothing to fill in yet, or nothing to show at all. */
export function DialogMessage({
  title,
  tripId,
  lost,
  children,
}: {
  title: string;
  tripId: string;
  lost: boolean;
  children?: ReactNode;
}) {
  const close = () => {
    if (lost) router.navigate('/');
    else leaveChecklistDialog(tripId);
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

const styles = StyleSheet.create({ stack: { gap: spacing.md } });
