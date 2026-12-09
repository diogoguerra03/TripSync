import { useEffect } from 'react';
import { Platform } from 'react-native';

import { focusRing, focusRingInset, MOTION_CSS } from '@/theme';

const ring = (style: typeof focusRing) =>
  `outline: ${style.outlineWidth}px ${style.outlineStyle} ${style.outlineColor};` +
  ` outline-offset: ${style.outlineOffset}px;`;

/**
 * One focus ring for every control reached with the keyboard. `:focus-visible` leaves pointer
 * presses alone, and dialogs (focusable only from code, tabindex -1) are not matched. Text inputs
 * draw their own (see TextField), so the browser's `outline: auto`, which ignores a width of 0,
 * is switched off for them. The rules have no specificity (`:where`), so a component that
 * draws its own ring, such as an inset one inside a clipping card, wins.
 */
export const FOCUS_RING_CSS = `
:where(a[href], button, [role="button"], [role="link"], [role="tab"], [role="radio"], [tabindex="0"]):where(:focus-visible) { ${ring(focusRing)} }
:where([role="menuitem"], [role="menuitemradio"]):where(:focus-visible) { ${ring(focusRingInset)} }
:where([data-focus="inset"]):where(:focus-visible) { ${ring(focusRingInset)} }
:where(input, textarea):where(:focus-visible) { outline: none; }
`;

/** Web: adds the page-wide style sheet: the focus ring, and the motion tokens as CSS variables. */
export function useFocusRingStyles() {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const style = document.createElement('style');
    style.textContent = FOCUS_RING_CSS + MOTION_CSS;
    document.head.appendChild(style);
    return () => style.remove();
  }, []);
}
