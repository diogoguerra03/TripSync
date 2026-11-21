import { useContext, useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { spacing, useLayout } from '@/theme';

import { Toast } from './Toast';
import { ToastInternalContext } from './toastContext';
import { useReducedMotion } from './useReducedMotion';

/** Widest a toast gets on wide screens, in dp. */
export const TOAST_MAX_WIDTH = 380;
const OVERLAY_Z = 10_000;

function useAppActive() {
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setActive(state !== 'background'),
    );
    return () => subscription?.remove();
  }, []);
  return active;
}

type ToastViewportProps = {
  /**
   * `root`: the app-wide overlay. `modal`: inside a native modal, which covers the root overlay;
   * while one is mounted the root viewport stays empty, so a toast is only ever drawn once.
   */
  placement?: 'root' | 'modal';
};

/**
 * Draws the toasts as an overlay that takes no space (nothing shifts) and lets touches through
 * everywhere but on a toast. Wide screens: top right, at most `TOAST_MAX_WIDTH`. Narrow screens:
 * full width below the top safe-area inset. Newest last, so what is already on screen stays put.
 */
export function ToastViewport({ placement = 'root' }: ToastViewportProps) {
  const internal = useContext(ToastInternalContext);
  const insets = useSafeAreaInsets();
  const { isWide } = useLayout();
  const reducedMotion = useReducedMotion();
  const appActive = useAppActive();

  const register = internal?.registerModalHost;
  useEffect(() => (placement === 'modal' ? register?.() : undefined), [placement, register]);

  if (!internal) return null;
  if (placement === 'root' && internal.modalHosts > 0) return null;

  const position = isWide
    ? { top: insets.top + spacing.xl, right: spacing.xl + insets.right, width: TOAST_MAX_WIDTH }
    : {
        top: insets.top + spacing.sm,
        left: spacing.lg + insets.left,
        right: spacing.lg + insets.right,
      };

  return (
    <View pointerEvents="box-none" style={styles.overlay} testID={`toast-viewport-${placement}`}>
      <View pointerEvents="box-none" style={[styles.column, position]}>
        {internal.toasts.map((item) => (
          <Toast
            key={item.id}
            item={item}
            timing={internal.timing}
            onDismiss={internal.expire}
            onGone={internal.remove}
            reducedMotion={reducedMotion}
            appActive={appActive}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: OVERLAY_Z, elevation: OVERLAY_Z },
  column: { position: 'absolute', gap: spacing.sm },
});
