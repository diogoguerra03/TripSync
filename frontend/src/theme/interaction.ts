import type { ViewStyle } from 'react-native';

import { colors } from './colors';

/** The keyboard focus indicator, shared by the web style sheet and the components that draw it. */
export const focusRing = {
  outlineColor: colors.primary,
  outlineWidth: 3,
  outlineStyle: 'solid',
  outlineOffset: 2,
} satisfies ViewStyle;

/** For a control inside something that clips (a card row, a menu): drawn within its edges. */
export const focusRingInset = { ...focusRing, outlineOffset: -3 } satisfies ViewStyle;

/** How much a control that cannot be used right now is faded. */
export const DISABLED_OPACITY = 0.5;
