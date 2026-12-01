import { StyleSheet, View } from 'react-native';

import { colors, radii } from '@/theme';

/** A drawn proportion. It says nothing by itself: the figures are written beside it. */
export function ProportionBar({ ratio, over = false }: { ratio: number; over?: boolean }) {
  return (
    <View style={styles.track}>
      {ratio > 0 ? (
        <View style={[styles.fill, over && styles.over, { width: `${ratio * 100}%` }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
  },
  // A sliver stays visible.
  fill: { height: '100%', minWidth: 2, borderRadius: radii.pill, backgroundColor: colors.primary },
  over: { backgroundColor: colors.accentStrong },
});
