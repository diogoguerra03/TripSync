import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors, radii, spacing } from '@/theme';

type EmptyStateProps = {
  title: string;
  description?: string;
  /** Shows a spinner instead of the icon (loading state). */
  loading?: boolean;
  /** Decorative icon; hidden from screen readers. */
  icon?: ReactNode;
  action?: ReactNode;
};

/** Shared empty / loading / error / "coming soon" message block. */
export function EmptyState({ title, description, loading, icon, action }: EmptyStateProps) {
  return (
    <View style={styles.container} accessibilityLiveRegion="polite">
      {loading ? (
        // Decorative: the title already says what is loading, and is what the live region announces.
        <ActivityIndicator color={colors.primary} aria-hidden />
      ) : icon ? (
        <View style={styles.icon} aria-hidden>
          {icon}
        </View>
      ) : null}
      <Text variant="heading" style={styles.center}>
        {title}
      </Text>
      {description ? (
        <Text color="muted" style={[styles.center, styles.description]}>
          {description}
        </Text>
      ) : null}
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xxxl,
    paddingHorizontal: spacing.xl,
  },
  icon: {
    width: 72,
    height: 72,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { textAlign: 'center' },
  description: { maxWidth: 420 },
});
