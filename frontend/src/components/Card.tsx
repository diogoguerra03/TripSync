import { StyleSheet, View, type ViewProps } from 'react-native';

import { colors, radii, shadows, spacing } from '@/theme';

type CardProps = ViewProps & {
  /**
   * Inner padding: `dense` 12 (a list of cards inside), `default` 16, `spacious` 24 (a form with
   * room around it). None by default, for cards whose rows or picture reach the edges.
   */
  padding?: 'dense' | 'default' | 'spacious';
};

export function Card({ style, padding, ...props }: CardProps) {
  return <View {...props} style={[styles.card, padding && styles[padding], style]} />;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...shadows.sm,
  },
  dense: { padding: spacing.md },
  default: { padding: spacing.lg },
  spacious: { padding: spacing.xl },
});
