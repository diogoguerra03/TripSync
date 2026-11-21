import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, radii, spacing } from '@/theme';

import { getPasswordRequirements } from './validation';

/**
 * Live list of password rules. Each row carries its status as text for screen readers (not only
 * colour/icon). There is deliberately no live region: announcing on every keystroke would be noisy,
 * and users can read the list on demand.
 */
export function PasswordChecklist({ password }: { password: string }) {
  const rules = getPasswordRequirements(password);
  return (
    <View style={styles.panel}>
      <Text variant="label" id="password-requirements-title">
        Your password must contain:
      </Text>
      <View role="list" aria-labelledby="password-requirements-title" style={styles.list}>
        {rules.map((rule) => (
          <View
            key={rule.id}
            role="listitem"
            accessible
            accessibilityLabel={`${rule.label}, requirement ${rule.met ? 'met' : 'not met'}`}
            style={styles.row}
          >
            <Icon
              name={rule.met ? 'checkmark-circle' : 'ellipse-outline'}
              size={20}
              color={rule.met ? colors.ok : colors.muted}
            />
            <Text variant="caption" style={styles.label}>
              {rule.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: spacing.sm,
    padding: spacing.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
  },
  list: { gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  label: { flex: 1, flexShrink: 1 },
});
