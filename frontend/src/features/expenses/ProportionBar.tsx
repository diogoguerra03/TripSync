import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { colors, duration, easing, radii, useMotion, useMotionReady } from '@/theme';

type Props = {
  ratio: number;
  over?: boolean;
  /**
   * Eases the fill to a new value when the ratio changes (a checklist item ticked). It never
   * animates the first drawing, a load or a hydration, and not at all with reduced motion.
   */
  animated?: boolean;
};

/** A drawn proportion. It says nothing by itself: the figures are written beside it. */
export function ProportionBar({ ratio, over = false, animated = false }: Props) {
  if (animated) return <AnimatedBar ratio={ratio} over={over} />;
  return (
    <View style={styles.track}>
      {ratio > 0 ? (
        <View style={[styles.fill, over && styles.over, { width: `${ratio * 100}%` }]} />
      ) : null}
    </View>
  );
}

function AnimatedBar({ ratio, over }: { ratio: number; over: boolean }) {
  const motion = useMotion();
  const ready = useMotionReady();
  const [value] = useState(() => new Animated.Value(ratio));
  const last = useRef(ratio);
  useEffect(() => {
    if (last.current === ratio) return;
    last.current = ratio;
    const ms = motion.ms(duration.normal);
    if (ms === 0 || !ready) {
      value.setValue(ratio);
      return;
    }
    const run = Animated.timing(value, {
      toValue: ratio,
      duration: ms,
      easing: Easing.bezier(...easing.standard),
      useNativeDriver: false,
    });
    run.start();
    return () => run.stop();
  }, [ratio, motion, ready, value]);
  const width = value.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
    extrapolate: 'clamp',
  });
  return (
    <View style={styles.track}>
      <Animated.View
        style={[styles.fill, over && styles.over, ratio <= 0 && styles.none, { width }]}
      />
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
  over: { backgroundColor: colors.warning },
  none: { minWidth: 0 },
});
