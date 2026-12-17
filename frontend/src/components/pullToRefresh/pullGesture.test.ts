import { PULL_SLOP, PULL_THRESHOLD, MIN_REFRESH_MS, PullController } from './pullGesture';
import { singleFlight } from './refreshRunner';

/** Finger travel that, after damping, is a pull of `px`. */
const finger = (px: number) => PULL_SLOP + px * 2;

function setup(refresh: () => Promise<unknown> = () => Promise.resolve()) {
  const fn = jest.fn(refresh);
  return { fn, c: new PullController(fn) };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('PullController', () => {
  it('cancels a release below the threshold and refreshes nothing', () => {
    const { c, fn } = setup();
    c.begin(100, 100, 0, true);
    expect(c.move(100, 100 + finger(PULL_THRESHOLD - 10), 0)).toBe(true);
    expect(c.getSnapshot().phase).toBe('pulling');
    expect(c.getSnapshot().armed).toBe(false);
    c.end();
    expect(fn).not.toHaveBeenCalled();
    expect(c.getSnapshot().phase).toBe('idle');
  });

  it('refreshes exactly once when released above the threshold', async () => {
    const { c, fn } = setup();
    c.begin(100, 100, 0, true);
    c.move(100, 100 + finger(PULL_THRESHOLD + 5), 0);
    expect(c.getSnapshot().armed).toBe(true);
    c.end();
    c.end();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(c.getSnapshot().phase).toBe('refreshing');
    await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
    expect(c.getSnapshot().phase).toBe('idle');
  });

  it('ignores a new pull while a refresh runs, then accepts one again', async () => {
    let finish!: () => void;
    const { c, fn } = setup(() => new Promise<void>((r) => (finish = r)));
    const pull = () => {
      c.begin(0, 0, 0, true);
      c.move(0, finger(PULL_THRESHOLD + 5), 0);
      c.end();
    };
    pull();
    pull();
    pull();
    expect(fn).toHaveBeenCalledTimes(1);
    finish();
    await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
    expect(c.getSnapshot().phase).toBe('idle');
    pull();
    expect(fn).toHaveBeenCalledTimes(2);
    finish();
    await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
  });

  it('recovers when the refresh fails', async () => {
    const { c, fn } = setup(() => Promise.reject(new Error('offline')));
    c.begin(0, 0, 0, true);
    c.move(0, finger(PULL_THRESHOLD + 5), 0);
    c.end();
    await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
    expect(c.getSnapshot().phase).toBe('idle');
    c.begin(0, 0, 0, true);
    c.move(0, finger(PULL_THRESHOLD + 5), 0);
    c.end();
    expect(fn).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
  });

  describe('gesture isolation', () => {
    it('does not start when the page is scrolled', () => {
      const { c, fn } = setup();
      c.begin(0, 0, 40, true);
      expect(c.move(0, 300, 40)).toBe(false);
      c.end();
      expect(fn).not.toHaveBeenCalled();
    });

    it('does not start on a target that is not eligible', () => {
      const { c, fn } = setup();
      c.begin(0, 0, 0, false);
      expect(c.move(0, 300, 0)).toBe(false);
      c.end();
      expect(fn).not.toHaveBeenCalled();
    });

    it('leaves an upward scroll alone', () => {
      const { c } = setup();
      c.begin(0, 200, 0, true);
      expect(c.move(0, 200 - 40, 0)).toBe(false);
      expect(c.move(0, 400, 0)).toBe(false); // the touch was given up
    });

    it('leaves a mostly horizontal swipe alone', () => {
      const { c, fn } = setup();
      c.begin(0, 0, 0, true);
      expect(c.move(60, 30, 0)).toBe(false);
      expect(c.move(60, 400, 0)).toBe(false);
      c.end();
      expect(fn).not.toHaveBeenCalled();
    });

    it('gives up when the page starts to scroll mid-pull', () => {
      const { c, fn } = setup();
      c.begin(0, 0, 0, true);
      c.move(0, finger(PULL_THRESHOLD + 5), 0);
      expect(c.move(0, finger(PULL_THRESHOLD + 20), 3)).toBe(false);
      c.end();
      expect(fn).not.toHaveBeenCalled();
      expect(c.getSnapshot().phase).toBe('idle');
    });

    it('does not claim small movements (taps and jitter)', () => {
      const { c } = setup();
      c.begin(0, 0, 0, true);
      expect(c.move(2, PULL_SLOP - 1, 0)).toBe(false);
      expect(c.getSnapshot().phase).toBe('idle');
    });

    it('lets the page scroll again when the finger comes back above its start', () => {
      const { c } = setup();
      c.begin(0, 100, 0, true);
      expect(c.move(0, 100 + finger(30), 0)).toBe(true);
      expect(c.move(0, 100 + PULL_SLOP - 5, 0)).toBe(false);
      expect(c.getSnapshot().phase).toBe('idle');
    });

    it('cancel() drops a pull in progress', () => {
      const { c, fn } = setup();
      c.begin(0, 0, 0, true);
      c.move(0, finger(PULL_THRESHOLD + 5), 0);
      c.cancel();
      c.end();
      expect(fn).not.toHaveBeenCalled();
    });
  });

  it('follows the finger with damping and a ceiling', () => {
    const { c } = setup();
    c.begin(0, 0, 0, true);
    c.move(0, finger(20), 0);
    expect(c.getSnapshot().distance).toBeCloseTo(20);
    c.move(0, 5000, 0);
    expect(c.getSnapshot().distance).toBeLessThanOrEqual(104);
    expect(c.getSnapshot().progress).toBe(1);
  });
});

describe('singleFlight', () => {
  it('shares one run between callers and never rejects', async () => {
    jest.useRealTimers();
    let calls = 0;
    const run = singleFlight(async () => {
      calls += 1;
      throw new Error('boom');
    });
    await expect(Promise.all([run(), run(), run()])).resolves.toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(calls).toBe(1);
    await run();
    expect(calls).toBe(2);
  });
});
