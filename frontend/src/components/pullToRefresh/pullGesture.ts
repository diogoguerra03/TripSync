/**
 * The pull-to-refresh gesture of the web, free of any DOM: a controller fed with touch positions.
 * It decides whether a touch is a pull (down, from the very top, mostly vertical), how far the
 * indicator follows the finger, and whether a release starts a refresh. It never runs two
 * refreshes at once: a release while one is running does nothing.
 */

/** How far the indicator is pulled (after damping, in px) for a release to refresh. */
export const PULL_THRESHOLD = 64;
/** The indicator never follows the finger further than this. */
export const PULL_MAX = 104;
/** Where the indicator rests while refreshing. */
export const PULL_HOLD = 48;
/** The finger moves this far (px) before it counts as a pull or as something else. */
export const PULL_SLOP = 10;
/** The finger covers this much for each px the indicator moves. */
const DAMPING = 0.5;
/** A refresh shows for at least this long, so a fast answer is not a flash. */
export const MIN_REFRESH_MS = 600;

export type PullPhase = 'idle' | 'pulling' | 'refreshing';

export type PullView = {
  phase: PullPhase;
  /** px the indicator is pulled down (0 when idle). */
  distance: number;
  /** 0..1, how close the pull is to refreshing. */
  progress: number;
  /** The pull is past the threshold: letting go refreshes. */
  armed: boolean;
};

const IDLE: PullView = { phase: 'idle', distance: 0, progress: 0, armed: false };

export function dampen(fingerDistance: number): number {
  return Math.min(PULL_MAX, Math.max(0, fingerDistance) * DAMPING);
}

type Tracking =
  | { kind: 'none' }
  /** Touch began at the top; not yet known to be a pull. */
  | { kind: 'watching'; x: number; y: number }
  | { kind: 'pulling'; y: number };

export class PullController {
  private view: PullView = IDLE;
  private tracking: Tracking = { kind: 'none' };
  private listeners = new Set<() => void>();
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private refresh: () => Promise<unknown>,
    private readonly now: () => number = Date.now,
  ) {}

  /** What a refresh does now (the screen's latest `onRefresh`). */
  setRefresh(refresh: () => Promise<unknown>) {
    this.refresh = refresh;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PullView => this.view;

  get refreshing(): boolean {
    return this.running;
  }

  private set(next: PullView) {
    this.view = next;
    this.listeners.forEach((l) => l());
  }

  /** A finger went down. `eligible` is false where a pull must not start (see `isPullTarget`). */
  begin(x: number, y: number, scrollTop: number, eligible: boolean) {
    if (this.running || !eligible || scrollTop > 0) {
      this.tracking = { kind: 'none' };
      return;
    }
    this.tracking = { kind: 'watching', x, y };
  }

  /** A finger moved. True when the page must not scroll (or the browser pull) for this move. */
  move(x: number, y: number, scrollTop: number): boolean {
    const t = this.tracking;
    if (t.kind === 'none') return false;
    if (scrollTop > 0) {
      this.cancel();
      return false;
    }
    if (t.kind === 'watching') {
      const dx = x - t.x;
      const dy = y - t.y;
      if (Math.abs(dx) < PULL_SLOP && Math.abs(dy) < PULL_SLOP) return false;
      // Up, or more sideways than down: an ordinary scroll or a horizontal swipe. Not ours.
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
        this.tracking = { kind: 'none' };
        return false;
      }
      this.tracking = { kind: 'pulling', y: t.y + PULL_SLOP };
    }
    const pulling = this.tracking as { kind: 'pulling'; y: number };
    const distance = dampen(y - pulling.y);
    if (distance <= 0) {
      // Back above where it started: nothing is pulled, and the page may scroll again.
      this.set(IDLE);
      return false;
    }
    this.set({
      phase: 'pulling',
      distance,
      progress: Math.min(1, distance / PULL_THRESHOLD),
      armed: distance >= PULL_THRESHOLD,
    });
    return true;
  }

  /** The finger lifted: refreshes once when the pull is past the threshold, else cancels. */
  end() {
    const armed = this.tracking.kind === 'pulling' && this.view.armed;
    this.tracking = { kind: 'none' };
    if (!armed || this.running) {
      if (this.view.phase === 'pulling') this.set(IDLE);
      return;
    }
    void this.run();
  }

  /** The touch was taken away (system gesture, a second finger, a scroll). */
  cancel() {
    this.tracking = { kind: 'none' };
    if (this.view.phase === 'pulling') this.set(IDLE);
  }

  private async run() {
    this.running = true;
    const startedAt = this.now();
    this.set({ phase: 'refreshing', distance: PULL_HOLD, progress: 1, armed: false });
    try {
      await this.refresh();
    } catch {
      // The data layer shows its own "couldn't refresh" state; the gesture only recovers.
    }
    const wait = Math.max(0, MIN_REFRESH_MS - (this.now() - startedAt));
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        this.timer = setTimeout(resolve, wait);
      });
    }
    this.running = false;
    this.timer = null;
    this.set(IDLE);
  }
}

const IGNORED =
  'input,textarea,select,[contenteditable="true"],[role="slider"],[role="dialog"],[aria-modal="true"],[data-pull-ignore],.maplibregl-map';

/**
 * Whether a touch that began on `target` (inside `scroller`) may start a pull. Not on a field, a
 * dialog, a map, a drag handle (`touch-action: none`), a horizontally scrolling strip, or inside
 * something that scrolls vertically on its own and is not at its top.
 */
export function isPullTarget(target: EventTarget | null, scroller: HTMLElement): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(IGNORED)) return false;
  for (let el: Element | null = target; el && el !== scroller; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.touchAction === 'none') return false;
    const html = el as HTMLElement;
    const scrollsX = /(auto|scroll)/.test(style.overflowX) && html.scrollWidth > html.clientWidth;
    if (scrollsX) return false;
    const scrollsY = /(auto|scroll)/.test(style.overflowY) && html.scrollHeight > html.clientHeight;
    if (scrollsY && html.scrollTop > 0) return false;
  }
  return true;
}
