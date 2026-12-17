import { createElement, useEffect, useMemo, useState } from 'react';
import { RefreshControl } from 'react-native';

import { colors } from '@/theme';

import { singleFlight } from './refreshRunner';
import type { PullToRefresh, PullToRefreshOptions } from './types';

/** What a refresh does now and whether the screen is still there (read by callbacks, not by renders). */
class Latest {
  fn?: () => Promise<unknown>;
  alive = true;
  setFn(fn?: () => Promise<unknown>) {
    this.fn = fn;
  }
  setAlive(alive: boolean) {
    this.alive = alive;
  }
}

/**
 * Native: the platform's own pull-to-refresh (`RefreshControl`): the gesture, the indicator and the
 * reduced-motion behaviour belong to iOS and Android. It only activates at the top of the scroll
 * view, so it never fights ordinary scrolling. The app adds the guard against a second refresh and
 * the TripSync colours.
 */
export function usePullToRefresh({ onRefresh, enabled }: PullToRefreshOptions): PullToRefresh {
  const [refreshing, setRefreshing] = useState(false);
  const [latest] = useState(() => new Latest());
  useEffect(() => {
    latest.setFn(onRefresh);
  }, [latest, onRefresh]);
  useEffect(() => {
    latest.setAlive(true);
    return () => latest.setAlive(false);
  }, [latest]);
  const [run] = useState(() => singleFlight(() => latest.fn?.() ?? Promise.resolve()));

  return useMemo(() => {
    if (!enabled || !onRefresh) return {};
    return {
      refreshControl: createElement(RefreshControl, {
        refreshing,
        onRefresh: () => {
          setRefreshing(true);
          void run().then(() => {
            if (latest.alive) setRefreshing(false);
          });
        },
        tintColor: colors.primary,
        colors: [colors.primary],
        progressBackgroundColor: colors.surface,
      }),
    };
  }, [enabled, onRefresh, refreshing, run, latest]);
}
