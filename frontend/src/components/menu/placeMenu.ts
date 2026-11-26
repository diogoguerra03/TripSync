/** Where something is, in window coordinates. */
export type Rect = { x: number; y: number; width: number; height: number };

export type Viewport = {
  width: number;
  height: number;
  /** Parts of the window covered by the system (notch, status and navigation bars). */
  insets: { top: number; bottom: number; left: number; right: number };
};

export type Align = 'start' | 'end';

export type Placement = {
  left: number;
  top: number;
  width: number;
  /** The height there is for the menu: it scrolls when it needs more. */
  maxHeight: number;
  side: 'below' | 'above';
};

/** Between the trigger and its menu. */
export const MENU_GAP = 6;
/** Between the menu and the edge of the window. */
export const MENU_MARGIN = 8;

/**
 * Where a menu goes: right below its trigger, its left edges (`start`) or right edges (`end`)
 * aligned; above when it does not fit below and does above; on the side with more room, shortened,
 * when it fits neither. It is always pushed back inside the window.
 */
export function placeMenu(
  anchor: Rect,
  menu: { width: number; height: number },
  viewport: Viewport,
  align: Align,
): Placement {
  const { insets } = viewport;
  const minLeft = insets.left + MENU_MARGIN;
  const maxRight = viewport.width - insets.right - MENU_MARGIN;
  const width = Math.min(menu.width, Math.max(maxRight - minLeft, 0));
  const wanted = align === 'start' ? anchor.x : anchor.x + anchor.width - width;
  const left = Math.max(minLeft, Math.min(wanted, maxRight - width));

  const minTop = insets.top + MENU_MARGIN;
  const maxBottom = viewport.height - insets.bottom - MENU_MARGIN;
  const below = maxBottom - (anchor.y + anchor.height + MENU_GAP);
  const above = anchor.y - MENU_GAP - minTop;
  const side = menu.height <= below || (menu.height > above && below >= above) ? 'below' : 'above';
  const maxHeight = Math.max(side === 'below' ? below : above, 0);
  const height = Math.min(menu.height, maxHeight);
  const next =
    side === 'below' ? anchor.y + anchor.height + MENU_GAP : anchor.y - MENU_GAP - height;
  // A trigger partly off the window must not take its menu with it.
  const top = Math.max(minTop, Math.min(next, maxBottom - height));
  return { left, top, width, maxHeight, side };
}

/** Whether the trigger has been scrolled (or resized) out of the window altogether. */
export function isOutOfView(anchor: Rect, viewport: Viewport): boolean {
  // A trigger that was never measured has no size and says nothing.
  if (anchor.width === 0 && anchor.height === 0) return false;
  return anchor.y + anchor.height <= 0 || anchor.y >= viewport.height;
}
