import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';

import { boxStyles, type AnchoredOverlayProps } from './overlayTypes';
import { useAnchoredPosition } from './useAnchoredPosition';

/**
 * Web: the menu floats in `document.body`, fixed to the window, so no card or scroll view can clip
 * it and the page does not move. It has no backdrop: a press elsewhere closes it (see `MenuList`)
 * and still reaches what it was aimed at. It follows its trigger while the page, or any scroll view,
 * scrolls and while the window is resized, and closes if the trigger leaves the window.
 */
export function AnchoredOverlay({
  anchor,
  align,
  estimatedHeight,
  onClose,
  onGone = onClose,
  children,
}: AnchoredOverlayProps) {
  const { box, onContentLayout, measure } = useAnchoredPosition({
    anchor,
    align,
    estimatedHeight,
    onGone,
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    // Capture: scrolling inside any scroll view counts, and those events do not bubble.
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  const dismiss = (after?: () => void) => {
    onClose();
    after?.();
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <View testID="menu-overlay" style={[boxStyles.box, styles.floating, box]}>
      <ScrollView>
        <View onLayout={onContentLayout}>{children(dismiss)}</View>
      </ScrollView>
    </View>,
    document.body,
  );
}

const styles = StyleSheet.create({
  // `fixed` is a web value React Native's types do not list. Being in `body`, the box is above
  // everything inside the app's root, its toasts and dialogs included (they are in the root's own
  // stacking context). A menu is closed before it opens a dialog; a toast can pass under it.
  floating: { position: 'fixed' as ViewStyle['position'], zIndex: 8_000 },
});
