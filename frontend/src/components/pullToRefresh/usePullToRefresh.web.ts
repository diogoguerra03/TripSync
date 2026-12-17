import {
  createElement,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentRef,
} from 'react';
import type { ScrollView } from 'react-native';

import { isPullTarget, PullController } from './pullGesture';
import { PullIndicator } from './PullIndicator.web';
import { singleFlight } from './refreshRunner';
import type { PullToRefresh, PullToRefreshOptions } from './types';

type Scroller = ComponentRef<typeof ScrollView> & { getScrollableNode?: () => unknown };

const COARSE = '(pointer: coarse)';

/** Touch screens only: a mouse or a trackpad never pulls (a wide screen has its Refresh button). */
function subscribeCoarse(notify: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(COARSE);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}
const coarseNow = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(COARSE).matches
    : false;
/** (The static export has no window: false there, and during hydration.) */
const useCoarsePointer = () => useSyncExternalStore(subscribeCoarse, coarseNow, () => false);

/**
 * Web on a phone: a pull from the top of the page. It listens on the page's own scroll element
 * (not the window), starts only when that element is scrolled to its very top, and claims a
 * touch only once it is clearly a downward pull: sideways swipes, upward scrolls, fields, maps,
 * drag handles and horizontal strips are left alone. While it claims a touch it stops the
 * browser's own pull-to-refresh (`preventDefault`), and `overscroll-behavior-y: contain` on the
 * page's element keeps a pull that is not ours from chaining to the browser: only this element,
 * nothing global.
 */
export function usePullToRefresh({
  onRefresh,
  enabled,
  scroller,
}: PullToRefreshOptions): PullToRefresh {
  // The controller outlives renders; it always calls the latest `onRefresh`.
  const [controller] = useState(() => new PullController(singleFlight(() => Promise.resolve())));
  useEffect(() => {
    controller.setRefresh(singleFlight(() => onRefresh?.() ?? Promise.resolve()));
  }, [controller, onRefresh]);
  const active = enabled && Boolean(onRefresh);
  const touch = useCoarsePointer();

  useEffect(() => {
    if (!active || !touch) return;
    const node = (scroller.current as Scroller | null)?.getScrollableNode?.() as
      HTMLElement | undefined;
    if (!node) return;
    const previous = node.style.overscrollBehaviorY;
    node.style.overscrollBehaviorY = 'contain';

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return controller.cancel();
      const touch = event.touches[0];
      controller.begin(
        touch.clientX,
        touch.clientY,
        node.scrollTop,
        isPullTarget(event.target, node),
      );
    };
    const onMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) return controller.cancel();
      const touch = event.touches[0];
      const claim = controller.move(touch.clientX, touch.clientY, node.scrollTop);
      if (claim && event.cancelable) event.preventDefault();
    };
    const onEnd = () => controller.end();
    const onCancel = () => controller.cancel();

    node.addEventListener('touchstart', onStart, { passive: true });
    // Not passive: a pull must be able to stop the page and the browser from also reacting.
    node.addEventListener('touchmove', onMove, { passive: false });
    node.addEventListener('touchend', onEnd);
    node.addEventListener('touchcancel', onCancel);
    return () => {
      node.style.overscrollBehaviorY = previous;
      node.removeEventListener('touchstart', onStart);
      node.removeEventListener('touchmove', onMove);
      node.removeEventListener('touchend', onEnd);
      node.removeEventListener('touchcancel', onCancel);
      controller.cancel();
    };
  }, [active, touch, controller, scroller]);

  return useMemo(
    () => (active && touch ? { overlay: createElement(PullIndicator, { controller }) } : {}),
    [active, touch, controller],
  );
}
