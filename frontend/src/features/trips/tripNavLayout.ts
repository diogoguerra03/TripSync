import { FLOATING_NAV_GAP, MIN_TOUCH } from '@/theme';

import type { Section } from './sections';

/** The sections that can be in the bar, in its order. Checklists and Members are always in More. */
export const BAR_SECTIONS: readonly Section[] = ['overview', 'itinerary', 'bookings', 'expenses'];
const ALWAYS_IN_MORE: readonly Section[] = ['checklists', 'members'];

/** The widest the trip bar gets, in px (each item at most about 84 px). */
export const TRIP_NAV_MAX_WIDTH = 5 * 84 + 12;
/** What the bar's own frame takes from its width: padding and border on both sides. */
const FRAME = 2 * 5 + 2;
/**
 * Room an item needs around its label (2 px each side). The widest label at the standard size is
 * about 51 px ("Overview", 600 12 px system font), and an item at 320 px is 56.8 px wide.
 */
const LABEL_PADDING = 4;
/** The fewest sections kept in the bar, beside More. */
const MIN_IN_BAR = 2;

export type TripNavLayout = { bar: Section[]; more: Section[] };

/**
 * Which sections go in the trip bar and which in More. All four fit on any phone at the standard
 * text size (320 px included); a label is never cut or hidden. When they do not fit (large text,
 * a zoomed page, a very narrow window), the last ones move into More, Expenses first, rather than
 * squeezing their labels: "4 items + More", then 3, never fewer than 2.
 *
 * `windowWidth` is the window's width (insets already taken off), `labelWidth` the widest label as
 * it is drawn (0 while not measured: everything is assumed to fit).
 */
export function tripNavLayout(windowWidth: number, labelWidth: number): TripNavLayout {
  const room = Math.min(windowWidth - 2 * FLOATING_NAV_GAP, TRIP_NAV_MAX_WIDTH) - FRAME;
  const slot = Math.max(MIN_TOUCH, labelWidth + LABEL_PADDING);
  const fits =
    labelWidth > 0 && windowWidth > 0 ? Math.floor(room / slot) : BAR_SECTIONS.length + 1;
  const inBar = Math.max(MIN_IN_BAR, Math.min(BAR_SECTIONS.length, fits - 1));
  return {
    bar: BAR_SECTIONS.slice(0, inBar),
    more: [...BAR_SECTIONS.slice(inBar), ...ALWAYS_IN_MORE],
  };
}
