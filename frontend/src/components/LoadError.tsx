import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { spacing } from '@/theme';

type LoadErrorProps = {
  title: string;
  description: string;
  onRetry: () => void;
  retryLabel?: string;
  retryAccessibilityLabel?: string;
  /** Other ways out, below "Try again" (e.g. Close). */
  children?: ReactNode;
};

/**
 * Something could not be read and nothing saved can be shown instead: what failed, and a way to try
 * again. Only for that: lost access and uncertain writes say their own thing.
 */
export function LoadError({
  title,
  description,
  onRetry,
  retryLabel = 'Try again',
  retryAccessibilityLabel,
  children,
}: LoadErrorProps) {
  const retry = (
    <Button
      label={retryLabel}
      accessibilityLabel={retryAccessibilityLabel}
      variant="secondary"
      onPress={onRetry}
    />
  );
  return (
    <EmptyState
      title={title}
      description={description}
      action={
        children ? (
          <View style={styles.actions}>
            {retry}
            {children}
          </View>
        ) : (
          retry
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.md, alignSelf: 'stretch' },
});
