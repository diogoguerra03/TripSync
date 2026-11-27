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
  /**
   * An empty list inside a card or a section: quiet lines of text where the list would be, with no
   * icon, no tall padding and no announcement (it is there as the page is, not a change to hear).
   */
  compact?: boolean;
};

/** Shared empty / loading / error / "coming soon" message block. */
export function EmptyState({
  title,
  description,
  loading,
  icon,
  action,
  compact,
}: EmptyStateProps) {
  if (compact) {
    return (
      <View style={styles.compact}>
        <Text color="muted">{title}</Text>
        {description ? (
          <Text variant="caption" color="muted">
            {description}
          </Text>
        ) : null}
        {action}
      </View>
    );
  }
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
  compact: { gap: spacing.xs, alignItems: 'flex-start' },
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
