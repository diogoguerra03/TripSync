import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ViewStyle } from 'react-native';

/**
 * Web: renders the node in `document.body`, outside the screens. A screen of the tabs is moved by
 * its transition (a transform), which makes it a stacking context: a layer inside it can never be
 * drawn above what the navigator draws after it (the floating bar, the offline notice). Nothing
 * during the static export (no document).
 */
export function toBody(node: ReactNode): ReactNode {
  if (typeof document === 'undefined') return null;
  return createPortal(node, document.body);
}

/** A layer in `body`, pinned to the window (`fixed` is a web value React Native's types do not list). */
export const BODY_LAYER = { position: 'fixed' as ViewStyle['position'] };
