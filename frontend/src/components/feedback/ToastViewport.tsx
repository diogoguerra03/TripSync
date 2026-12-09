import { useContext, useId, useLayoutEffect } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { spacing, TOP_BAR_HEIGHT, useLayout } from '@/theme';

import { Toast } from './Toast';
import { ToastInternalContext, type ToastInternal } from './toastContext';
import { useReducedMotion } from './useReducedMotion';

/** Widest a toast gets on wide screens, in dp. */
export const TOAST_MAX_WIDTH = 380;
const OVERLAY_Z = 10_000;

/**
 * `aria-atomic` through its legacy name. react-native-web 0.21 drops `aria-atomic` (its
 * createDOMProps reads the wrong variable) but renders `accessibilityAtomic` as `aria-atomic`;
 * React Native's types do not know that prop, hence the object. (`status` and `alert` are atomic
 * by default, so this only states it.)
 */
const ATOMIC = { accessibilityAtomic: true } as object;

type ToastViewportProps = {
  /**
   * `root`: the app-wide overlay. `modal`: inside a native modal, which covers the root overlay;
   * a modal viewport outranks the root one while it is mounted (the root one then draws nothing),
   * so a toast is only ever drawn once.
   */
  placement?: 'root' | 'modal';
};

/**
 * The persistent live regions (web): one polite (`role="status"`), one assertive (`role="alert"`),
 * rendered empty and kept for the whole life of the app. The provider writes each toast's text
 * into one of them after the region has been seen empty, which is what screen readers need in
 * order to announce it (a region created together with its content often is not). The toast cards
 * are not live regions themselves, so nothing is announced twice. Visually hidden, but present in
 * the accessibility tree (not `display: none`).
 */
function LiveRegions({ live }: { live: ToastInternal['live'] }) {
  return (
    <View pointerEvents="none" style={styles.hidden} testID="toast-live-regions">
      <View role="status" aria-live="polite" {...ATOMIC} testID="toast-live-polite">
        {live.polite ? <Text>{live.polite}</Text> : null}
      </View>
      <View role="alert" aria-live="assertive" {...ATOMIC} testID="toast-live-assertive">
        {live.assertive ? <Text>{live.assertive}</Text> : null}
      </View>
    </View>
  );
}

/**
 * Draws the toasts as an overlay that takes no space (nothing shifts) and lets touches through
 * everywhere but on a toast. Wide screens: top right below the top bar's height (never over Profile),
 * at most `TOAST_MAX_WIDTH`. Narrow screens:
 * full width below the top safe-area inset. Newest last, so what is already on screen stays put.
 *
 * It is a pure renderer of the provider's state: the clocks, the timers and the announcements all
 * belong to the provider. Only the viewport the provider names as the owner draws anything (the
 * others render nothing in the same render, so a hand-off never shows a toast twice); the root
 * viewport additionally keeps the live regions (web), owner or not.
 */
export function ToastViewport({ placement = 'root' }: ToastViewportProps) {
  const internal = useContext(ToastInternalContext);
  const insets = useSafeAreaInsets();
  const { isWide } = useLayout();
  const reducedMotion = useReducedMotion();
  const id = useId();

  // Layout effect: the hand-off happens before anything is painted.
  const register = internal?.registerViewport;
  useLayoutEffect(() => register?.(id, placement), [register, id, placement]);

  if (!internal) return null;
  const regions =
    placement === 'root' && Platform.OS === 'web' ? <LiveRegions live={internal.live} /> : null;
  if (internal.owner !== id) return regions;

  const position = isWide
    ? {
        top: insets.top + TOP_BAR_HEIGHT + spacing.md,
        right: spacing.xl + insets.right,
        width: TOAST_MAX_WIDTH,
      }
    : {
        top: insets.top + spacing.sm,
        left: spacing.lg + insets.left,
        right: spacing.lg + insets.right,
      };

  return (
    <>
      {regions}
      <View pointerEvents="box-none" style={styles.overlay} testID={`toast-viewport-${placement}`}>
        <View pointerEvents="box-none" style={[styles.column, position]}>
          {internal.toasts.map((item) => (
            <Toast
              key={item.id}
              item={item}
              onDismiss={internal.dismiss}
              onHold={internal.hold}
              reducedMotion={reducedMotion}
            />
          ))}
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: OVERLAY_Z, elevation: OVERLAY_Z },
  column: { position: 'absolute', gap: spacing.sm },
  hidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    margin: -1,
    overflow: 'hidden',
    padding: 0,
  },
});
