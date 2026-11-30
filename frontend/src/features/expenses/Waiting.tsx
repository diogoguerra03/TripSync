import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { ModalSheet } from '@/components/ModalSheet';
import { spacing } from '@/theme';

/** A money dialog while there is nothing to fill in or show yet. */
export function Waiting({
  title,
  lost,
  onClose,
  children,
}: {
  title: string;
  /** The trip is not there for this account: the way out is My Trips. */
  lost: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const close = () => {
    if (lost) router.navigate('/');
    else onClose();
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
