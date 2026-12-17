import { router } from 'expo-router';
import { Platform, Pressable, StyleSheet } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, spacing } from '@/theme';

/** "Change password" as a row of the Account card; it opens the dialog. */
export function ChangePasswordRow() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Change password"
      onPress={() => router.push('/account/change-password')}
      {...(Platform.OS === 'web' ? { dataSet: { focus: 'inset' } } : {})}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Icon name="key-outline" size={20} color={colors.muted} />
      <Text variant="label" style={styles.label}>
        Change password
      </Text>
      <Icon name="chevron-forward" size={18} color={colors.muted} />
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
  label: { flex: 1 },
  pressed: { backgroundColor: colors.surfaceMuted },
});
