import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors, radii, spacing, type ColorName } from '@/theme';

/**
 * What a badge says about its subject. Only `warning` asks for attention; the others describe:
 * `neutral` a state that is merely so (Pending, Former member), `brand` what belongs to the trip or
 * to you (Owner, Active), `success` something done (Accepted).
 */
export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning';

const tones: Record<BadgeTone, { background: string; text: ColorName }> = {
  neutral: { background: colors.statusNeutralSoft, text: 'statusNeutralStrong' },
  brand: { background: colors.statusBrandSoft, text: 'statusBrandStrong' },
  success: { background: colors.statusSuccessSoft, text: 'statusSuccessStrong' },
  warning: { background: colors.warningSoft, text: 'warning' },
};

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const { background, text } = tones[tone];
  return (
    <View style={[styles.badge, { backgroundColor: background }]}>
      <Text variant="caption" color={text} style={styles.label}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
  },
  label: { fontWeight: '600' },
});
