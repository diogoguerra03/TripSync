import { colors } from './colors';
import { duration, easing, MOTION_CSS, PRESS_IN_MS, PRESS_SCALE } from './motion';

describe('motion tokens', () => {
  it('defines the durations once, from instant to sheet', () => {
    expect(duration).toEqual({ instant: 0, fast: 120, normal: 200, navigation: 250, sheet: 280 });
  });

  it('keeps every animated duration within 120-300 ms, and a press at once', () => {
    for (const [name, ms] of Object.entries(duration)) {
      if (name !== 'instant') expect(ms).toBeGreaterThanOrEqual(120);
      expect(ms).toBeLessThanOrEqual(300);
    }
    expect(PRESS_IN_MS).toBeLessThanOrEqual(90);
    expect(PRESS_SCALE).toBe(0.97);
  });

  it('has valid béziers (x within 0-1)', () => {
    for (const [x1, , x2] of Object.values(easing)) {
      expect(x1).toBeGreaterThanOrEqual(0);
      expect(x2).toBeLessThanOrEqual(1);
    }
  });

  it('exposes the same tokens to CSS and zeroes them for reduced motion', () => {
    for (const [name, ms] of Object.entries(duration)) {
      expect(MOTION_CSS).toContain(`--motion-${name}: ${ms}ms;`);
    }
    const reduced = MOTION_CSS.slice(MOTION_CSS.indexOf('prefers-reduced-motion'));
    for (const name of ['fast', 'normal', 'navigation', 'sheet']) {
      expect(reduced).toContain(`--motion-${name}: 0ms;`);
    }
  });
});

describe('the amber of the theme', () => {
  it('is called a warning', () => {
    expect(colors.warning).toBe('#9A4A07');
    expect(colors.warningSoft).toBe('#FFF0E0');
  });
});
