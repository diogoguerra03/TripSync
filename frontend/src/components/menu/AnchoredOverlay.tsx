import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { boxStyles, type AnchoredOverlayProps } from './overlayTypes';
import { useAnchoredPosition } from './useAnchoredPosition';

/** iOS: how long to wait for the Modal to report it has gone before going on regardless. */
export const DISMISS_FALLBACK_MS = 400;

/**
 * Native: the menu floats in a transparent Modal over the whole screen, so no card or scroll view
 * can clip it and the page does not move. Android Back and a press outside close it (and the page
 * under it cannot be scrolled meanwhile). Web: see `AnchoredOverlay.web`.
 *
 * Both system bars are translucent so the Modal covers the window the trigger was measured in.
 */
export function AnchoredOverlay({
  anchor,
  align,
  estimatedHeight,
  onClose,
  onGone = onClose,
  children,
}: AnchoredOverlayProps) {
  // iOS: what waits for the Modal to be gone. While there is something, the Modal is hidden.
  const [waiting, setWaiting] = useState<{ run: () => void } | null>(null);
  const ran = useRef(false);
  const { box, onContentLayout } = useAnchoredPosition({
    anchor,
    align,
    estimatedHeight,
    onGone,
  });

  /** Runs what was waiting, once: on the Modal's report, or after a while without one. */
  const finish = () => {
    if (!waiting || ran.current) return;
    ran.current = true;
    onClose();
    waiting.run();
  };
  const latestFinish = useRef(finish);
  useEffect(() => {
    latestFinish.current = finish;
  });
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => latestFinish.current(), DISMISS_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const dismiss = (after?: () => void) => {
    if (waiting) return;
    // iOS cannot present a dialog or a screen while this Modal is still on its way out.
    if (!after || Platform.OS !== 'ios') {
      onClose();
      after?.();
      return;
    }
    setWaiting({ run: after });
  };

  return (
    <Modal
      testID="menu-modal"
      transparent
      visible={waiting === null}
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={() => dismiss()}
      onDismiss={() => latestFinish.current()}
    >
      <View style={styles.fill} onAccessibilityEscape={() => dismiss()}>
        <Pressable
          testID="menu-backdrop"
          accessibilityRole="button"
          accessibilityLabel="Close menu"
          onPress={() => dismiss()}
          style={StyleSheet.absoluteFill}
        />
        <View style={[boxStyles.box, styles.floating, box]}>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled">
            <View onLayout={onContentLayout}>{children(dismiss)}</View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  floating: { position: 'absolute' },
});
