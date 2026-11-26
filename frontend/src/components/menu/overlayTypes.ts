import type { ReactNode, RefObject } from 'react';
import { StyleSheet } from 'react-native';

import { colors, radii, shadows } from '@/theme';

import type { Align } from './placeMenu';

export type AnchoredOverlayProps = {
  /** The element the menu hangs from (a View). */
  anchor: RefObject<unknown>;
  align: Align;
  estimatedHeight: number;
  onClose: () => void;
  /** The trigger left the window (the menu is about to be closed because of it). */
  onGone?: () => void;
  /**
   * The menu. `dismiss` closes it; given `after`, which opens something else (a dialog, a screen),
   * it is run once the menu is really gone.
   */
  children: (dismiss: (after?: () => void) => void) => ReactNode;
};

export const boxStyles = StyleSheet.create({
  box: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    overflow: 'hidden',
    ...shadows.md,
  },
});
