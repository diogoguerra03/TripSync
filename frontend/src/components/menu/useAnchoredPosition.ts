import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isOutOfView, placeMenu, type Align, type Rect, type Viewport } from './placeMenu';

export const MENU_WIDTH = 208;

type Measurable = {
  measureInWindow?: (done: (x: number, y: number, width: number, height: number) => void) => void;
};

export type AnchorOptions = {
  /** The element the menu hangs from (a View). */
  anchor: RefObject<unknown>;
  align: Align;
  /** The menu's height until it has been laid out and says its own. */
  estimatedHeight: number;
  /** The trigger left the window: the menu has nothing to hang from. */
  onGone: () => void;
};

/** Where the element is now; a zero rectangle for one that cannot say. */
function measureRect(ref: RefObject<unknown>, done: (rect: Rect) => void) {
  const node = ref.current as Measurable | null;
  if (typeof node?.measureInWindow !== 'function') {
    done({ x: 0, y: 0, width: 0, height: 0 });
    return;
  }
  node.measureInWindow((x, y, width, height) => done({ x, y, width, height }));
}

const same = (a: Rect | null, b: Rect) =>
  a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * Follows the trigger of a menu: measures it after every render (data can move it) and whenever
 * `measure` is called (scrolling), and says where the menu goes. Until the first measurement the
 * menu is kept off screen, so it is never seen in the wrong place.
 *
 * The window size is read directly (not through `useLayout`): a menu only exists after a press, so
 * there is nothing for the static export to disagree with.
 */
export function useAnchoredPosition({ anchor, align, estimatedHeight, onGone }: AnchorOptions) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [rect, setRect] = useState<Rect | null>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const measure = useCallback(() => {
    measureRect(anchor, (next) => {
      if (mounted.current) setRect((old) => (same(old, next) ? old : next));
    });
  }, [anchor]);

  // No dependencies on purpose: a render may have moved the trigger (or resized the window).
  useLayoutEffect(() => {
    measure();
  });

  const viewport: Viewport = { width, height, insets };
  const gone = rect !== null && isOutOfView(rect, viewport);
  useEffect(() => {
    if (gone) onGone();
  }, [gone, onGone]);

  const place =
    rect === null
      ? null
      : placeMenu(
          rect,
          { width: MENU_WIDTH, height: contentHeight ?? estimatedHeight },
          viewport,
          align,
        );
  const onContentLayout = useCallback((event: LayoutChangeEvent) => {
    // The 2 is the border of the box around the content.
    setContentHeight(Math.ceil(event.nativeEvent.layout.height) + 2);
  }, []);

  return {
    /** Where the menu's box goes. */
    box: place
      ? { left: place.left, top: place.top, width: place.width, maxHeight: place.maxHeight }
      : { left: -10_000, top: 0, width: MENU_WIDTH },
    onContentLayout,
    measure,
  };
}
