import { useRef, type ComponentRef } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useWebBusy } from '@/components/useWebBusy';
import { colors, MIN_TOUCH, spacing } from '@/theme';

type LogoutRowProps = {
  onPress: () => void;
  /** Signing out is under way. */
  busy: boolean;
};

/**
 * "Log out" as a full row of the Account card. In the error color to be found easily, but quiet:
 * it is not destructive. While busy it ignores presses and, like `Button`, is not disabled, so a
 * keyboard keeps its place.
 */
export function LogoutRow({ onPress, busy }: LogoutRowProps) {
  const node = useRef<ComponentRef<typeof View>>(null);
  useWebBusy(node, busy, false);
  return (
    <Pressable
      ref={node}
      accessibilityRole="button"
      accessibilityLabel="Log out"
      accessibilityState={{ disabled: busy, busy }}
      aria-busy={busy}
      onPress={busy ? undefined : onPress}
      // The card clips: the web draws the focus ring inside the row.
      {...(Platform.OS === 'web' ? { dataSet: { focus: 'inset' } } : {})}
      style={({ pressed }) => [styles.row, pressed && !busy && styles.pressed]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.error} aria-hidden />
      ) : (
        <Icon name="log-out-outline" size={20} color={colors.error} />
      )}
      <Text variant="label" color="error">
        Log out
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TOUCH + spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    cursor: 'pointer',
  },
  pressed: { backgroundColor: colors.errorSoft },
});
