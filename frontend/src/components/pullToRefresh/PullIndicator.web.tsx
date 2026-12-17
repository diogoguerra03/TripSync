import { useEffect, useState, useSyncExternalStore } from 'react';
import { Animated, Easing, StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, duration, shadows, useReducedMotion } from '@/theme';

import { PULL_HOLD, type PullController } from './pullGesture';

const SIZE = 40;
const RING = 22;

/** CSS the React Native styles do not list. */
const web = (style: Record<string, unknown>) => style as unknown as ViewStyle;

/**
 * The circular indicator drawn over the top of a page while it is pulled: it slides down and
 * fades in with the pull, its arc turns with the finger, and once released past the threshold it
 * spins until the refresh is over. It takes no room (it is drawn over the page), takes no touches,
 * and is hidden from assistive technology: the data layer's own status text says what happens.
 * With reduced motion it neither slides, turns nor spins: it appears, shows a still arc and goes.
 */
export function PullIndicator({ controller }: { controller: PullController }) {
  const view = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const reduced = useReducedMotion();
  const [spin] = useState(() => new Animated.Value(0));
  const refreshing = view.phase === 'refreshing';

  useEffect(() => {
    if (!refreshing || reduced) return;
    spin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 800,
        easing: Easing.linear,
        useNativeDriver: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [refreshing, reduced, spin]);

  const pulling = view.phase === 'pulling';
  const visible = view.phase !== 'idle';
  const y = reduced ? (visible ? PULL_HOLD - SIZE : -SIZE) : view.distance - SIZE;
  const turn = refreshing
    ? reduced
      ? '0deg'
      : spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
    : `${view.progress * 270}deg`;
  // Following the finger is immediate; settling or leaving takes a short, token-timed glide.
  const glide =
    pulling || reduced
      ? 'none'
      : `transform ${duration.normal}ms cubic-bezier(0.2, 0, 0, 1), opacity ${duration.normal}ms linear`;

  return (
    <View pointerEvents="none" aria-hidden style={styles.layer} testID="pull-indicator-layer">
      <View
        testID="pull-indicator"
        style={[
          styles.circle,
          web({ transform: `translateY(${y}px)`, transition: glide }),
          { opacity: visible ? (refreshing ? 1 : Math.max(0.25, view.progress)) : 0 },
        ]}
      >
        <Animated.View
          style={[styles.ring, { transform: [{ rotate: turn as unknown as string }] }]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Over the page, under nothing that matters; it never takes a touch.
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 5,
    overflow: 'visible',
  },
  circle: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.md,
  },
  ring: {
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    borderWidth: 3,
    borderColor: colors.border,
    borderTopColor: colors.primary,
    borderRightColor: colors.primary,
  },
});
