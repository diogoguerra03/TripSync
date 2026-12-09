/**
 * Motion tokens: the one place where how long and how an animation runs is decided.
 *
 * Durations are in milliseconds. Most transitions sit between 120 and 280 ms: short enough never
 * to delay feedback, long enough to be read as motion. Every animation must also respect the
 * reduced-motion preference (see `useMotion`): with it, durations are 0 and nothing translates or
 * scales.
 */
export const duration = {
  /** No animation: reduced motion, or a state that must appear at once. */
  instant: 0,
  /** Press feedback released, small state changes (a chip, a toggle, an exit that must not linger). */
  fast: 120,
  /** The default: a toast, a fade, a disclosure. */
  normal: 200,
  /** A change of screen or section. */
  navigation: 250,
  /** A sheet or a dialog that moves a long way. */
  sheet: 280,
} as const;

/** How fast a press is shown, in ms: the control must answer the finger within one frame or two. */
export const PRESS_IN_MS = 80;

/** A control under the finger is drawn at this scale. */
export const PRESS_SCALE = 0.97;

/** How far a section slides while it fades in, in px. */
export const SECTION_DISTANCE = 12;

/** How far a whole screen slides when entering or leaving a trip, in px. */
export const SCREEN_DISTANCE = 32;

/** Cubic béziers as `[x1, y1, x2, y2]`: the same curves for CSS and `Easing.bezier`. */
export const easing = {
  /** Things that move from one resting place to another. */
  standard: [0.2, 0, 0, 1],
  /** Things that arrive: they start fast and settle. */
  enter: [0, 0, 0, 1],
  /** Things that leave: they start slowly and are gone. */
  exit: [0.3, 0, 1, 1],
} as const;

export type EasingName = keyof typeof easing;

const css = (name: EasingName) => `cubic-bezier(${easing[name].join(', ')})`;

/** The same tokens as CSS custom properties, for the web style sheet. */
export const MOTION_CSS = `
:root {
  --motion-instant: ${duration.instant}ms;
  --motion-fast: ${duration.fast}ms;
  --motion-normal: ${duration.normal}ms;
  --motion-navigation: ${duration.navigation}ms;
  --motion-sheet: ${duration.sheet}ms;
  --ease-standard: ${css('standard')};
  --ease-enter: ${css('enter')};
  --ease-exit: ${css('exit')};
}
@media (prefers-reduced-motion: reduce) {
  :root {
    --motion-fast: 0ms;
    --motion-normal: 0ms;
    --motion-navigation: 0ms;
    --motion-sheet: 0ms;
  }
}
`;
