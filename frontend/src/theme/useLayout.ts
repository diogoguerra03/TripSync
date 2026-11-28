import { useSyncExternalStore } from 'react';
import { useWindowDimensions } from 'react-native';

import { spacing } from './spacing';

export const SIDEBAR_WIDTH = 248;
export const MAX_CONTENT_WIDTH = 1120;
/** The widest a working view (the itinerary beside its map) gets: only very large screens reach it. */
export const WORKSPACE_MAX_WIDTH = 1920;
/** The widest a form gets: the trip and activity dialogs, and the Profile. */
export const FORM_MAX_WIDTH = 600;
/** The widest a short form or a question gets: sign in, account setup, confirmations. */
export const COMPACT_MAX_WIDTH = 440;
/** Window width from which the sidebar replaces the bottom tab bar. */
const WIDE_BREAKPOINT = 768;
/** Window height assumed on the server and during hydration (a typical phone). */
const FALLBACK_HEIGHT = 844;

const subscribe = () => () => {};

/**
 * False while rendering on the server (static export) and during web hydration, true afterwards.
 * Always true on native, where there is no hydration.
 */
export function useIsReady() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/**
 * Responsive layout switches. The server has no window, so the static HTML is always the mobile
 * layout; the first client render must match it, and only afterwards can we switch to the wide
 * layout. Every component that depends on the window size must read it from here, not from
 * `useWindowDimensions`, to avoid hydration mismatches.
 */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const isReady = useIsReady();
  const isWide = isReady && width >= WIDE_BREAKPOINT;
  return {
    /** True when the sidebar navigation is used (wide web / tablet). */
    isWide,
    /** False only on the server and during web hydration, when `isWide` is not known yet. */
    isReady,
    /** Window height; a fixed phone-sized fallback until `isReady`, so server and first render match. */
    windowHeight: isReady ? height : FALLBACK_HEIGHT,
    /** Horizontal page padding. */
    padding: isWide ? spacing.xl : spacing.lg,
  };
}
