import { Pressable, StyleSheet, View } from 'react-native';

import { useApiHealth, type ApiHealthStatus } from '@/api/useApiHealth';
import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

const dotColor: Record<ApiHealthStatus, string> = {
  checking: colors.muted,
  online: colors.ok,
  offline: colors.error,
};

/**
 * Small unobtrusive badge showing backend reachability. Tap to re-check. Its text sits in a polite
 * live region, so a change of status is announced without moving focus.
 */
export function ApiStatus() {
  const { status, recheck } = useApiHealth();

  return (
    <View accessibilityLiveRegion="polite" style={styles.live}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Checks the connection again"
        onPress={recheck}
        style={styles.badge}
      >
        <View style={[styles.dot, { backgroundColor: dotColor[status] }]} aria-hidden />
        <Text variant="caption" color="muted">
          API: {status}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  live: { alignSelf: 'flex-start' },
  badge: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    cursor: 'pointer',
  },
  dot: { width: 8, height: 8, borderRadius: radii.pill },
});
