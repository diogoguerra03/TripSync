import type { ReactElement, ReactNode, RefObject } from 'react';
import type { RefreshControlProps } from 'react-native';

export type PullToRefreshOptions = {
  /** Reads the screen's data again. Resolves when done, never needs to reject. */
  onRefresh?: () => Promise<unknown>;
  /** Phones only: a wide screen has no pull (it keeps its Refresh button). */
  enabled: boolean;
  /** The page's ScrollView (web reads its DOM node). */
  scroller: RefObject<unknown>;
};

export type PullToRefresh = {
  /** Native: the platform's own control, for the ScrollView. */
  refreshControl?: ReactElement<RefreshControlProps>;
  /** Web: the indicator, drawn over the top of the page. */
  overlay?: ReactNode;
};
