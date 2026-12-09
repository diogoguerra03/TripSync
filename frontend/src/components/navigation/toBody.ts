import type { ReactNode } from 'react';

/**
 * Native: the node as it is (a sheet there is a `Modal`, which is above everything already). The
 * web version puts it in `document.body`.
 */
export function toBody(node: ReactNode): ReactNode {
  return node;
}

/** Native: nothing to fix; the web version pins a layer to the window. */
export const BODY_LAYER = {};
