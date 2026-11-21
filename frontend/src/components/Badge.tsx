import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors, radii, spacing, type ColorName } from '@/theme';

type BadgeTone = 'accent' | 'neutral';

const tones: Record<BadgeTone, { background: string; text: ColorName }> = {
  accent: { background: colors.accentSoft, text: 'accentStrong' },
  neutral: { background: colors.surfaceMuted, text: 'muted' },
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
