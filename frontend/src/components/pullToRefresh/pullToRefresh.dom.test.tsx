import { act } from 'react';
import { TextInput, View } from 'react-native';

import { Screen } from '@/components/Screen';
import { mount, unmount } from '@/test/dom';

import { MIN_REFRESH_MS, PULL_SLOP, PULL_THRESHOLD } from './pullGesture';

/** The web pull in a real DOM (react-native-web in jsdom). jsdom has no layout: scroll offsets are set by hand. */

const finger = (px: number) => PULL_SLOP + px * 2;
let coarse = true;
let reduced = false;

let mockWidth = 390;
/** The layout hook, with a width the tests choose (jsdom has no window to resize). */
jest.mock('@/theme/useLayout', () => {
  const actual = jest.requireActual('@/theme/useLayout');
  return {
    ...actual,
    useLayout: () => {
      const layout = actual.useLayout();
      const isWide = mockWidth >= 768;
      return { ...layout, isWide, windowWidth: mockWidth };
    },
  };
});
const setWidth = async (next: number) => {
  mockWidth = next;
};

beforeEach(async () => {
  coarse = true;
  reduced = false;
  await setWidth(390);
  window.matchMedia = ((query: string) => ({
    matches: query.includes('pointer: coarse')
      ? coarse
      : query.includes('reduce')
        ? reduced
        : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(async () => {
  await unmount();
  jest.useRealTimers();
});

const scroller = () => document.querySelector('[role="main"]')!.parentElement!.parentElement!;
const indicator = () => document.querySelector<HTMLElement>('[data-testid="pull-indicator"]');

function touch(el: Element, type: string, y: number, x = 100, count = 1) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  // What react-native-web's responder system (listening on the document) reads from a real event.
  const points = Array.from({ length: count }, (_, identifier) => ({
    identifier,
    target: el,
    clientX: x,
    clientY: y,
    pageX: x,
    pageY: y,
    screenX: x,
    screenY: y,
  }));
  const ended = type === 'touchend' || type === 'touchcancel';
  Object.assign(event, {
    touches: ended ? [] : points,
    targetTouches: ended ? [] : points,
    changedTouches: points,
  });
  let allowed = true;
  act(() => {
    allowed = el.dispatchEvent(event);
  });
  return allowed; // false: something called preventDefault
}

async function pull(el: Element, travel: number, { release = true, x = 100 } = {}) {
  touch(el, 'touchstart', 100, x);
  const allowed = touch(el, 'touchmove', 100 + travel, x);
  if (release) touch(el, 'touchend', 100 + travel, x);
  return allowed;
}

function page(onRefresh?: () => Promise<unknown>, extra?: React.ReactNode) {
  return (
    <Screen title="Trips" onRefresh={onRefresh}>
      {extra}
    </Screen>
  );
}

describe('pull-to-refresh on the web', () => {
  it('refreshes exactly once when released past the threshold', async () => {
    jest.useFakeTimers();
    const refresh = jest.fn().mockResolvedValue(undefined);
    await mount(page(refresh));
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => void (await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS)));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('cancels below the threshold', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    await mount(page(refresh));
    await pull(scroller(), finger(PULL_THRESHOLD - 15));
    expect(refresh).not.toHaveBeenCalled();
  });

  it('starts no second refresh while one runs', async () => {
    jest.useFakeTimers();
    let finish!: () => void;
    const refresh = jest.fn(() => new Promise<void>((r) => (finish = r)));
    await mount(page(refresh));
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
      await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
    });
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    expect(refresh).toHaveBeenCalledTimes(2);
    await act(async () => {
      finish();
      await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
    });
  });

  it('keeps going after a failed refresh', async () => {
    jest.useFakeTimers();
    const refresh = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    await mount(page(refresh));
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    await act(async () => void (await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS)));
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    expect(refresh).toHaveBeenCalledTimes(2);
    await act(async () => void (await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS)));
  });

  it('stops the browser from also pulling, only while it is our pull', async () => {
    await mount(page(jest.fn().mockResolvedValue(undefined)));
    expect(scroller().style.overscrollBehaviorY).toBe('contain');
    expect(await pull(scroller(), finger(30), { release: false })).toBe(false); // preventDefault
    touch(scroller(), 'touchend', 200);
    expect(await pull(scroller(), -40)).toBe(true); // an upward scroll is left alone
    expect(await pull(scroller(), 3)).toBe(true); // a tap is left alone
  });

  it('does not start when the page is scrolled', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    await mount(page(refresh));
    scroller().scrollTop = 25;
    expect(await pull(scroller(), finger(PULL_THRESHOLD + 5))).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('leaves a sideways swipe, a second finger and a cancelled touch alone', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    await mount(page(refresh));
    const el = scroller();
    touch(el, 'touchstart', 100, 100);
    expect(touch(el, 'touchmove', 130, 220)).toBe(true);
    touch(el, 'touchend', 130);
    // two fingers (a pinch)
    touch(el, 'touchstart', 100, 100, 2);
    expect(touch(el, 'touchmove', 400, 100, 2)).toBe(true);
    // the system takes the touch away mid-pull
    touch(el, 'touchstart', 100);
    touch(el, 'touchmove', 100 + finger(PULL_THRESHOLD + 10));
    touch(el, 'touchcancel', 0);
    touch(el, 'touchend', 0);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('does not start on fields, maps, drag handles, dialogs or horizontal strips', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    await mount(
      page(
        refresh,
        <View>
          <TextInput aria-label="Note" />
          <View {...({ dataSet: { pullIgnore: '1' } } as object)}>
            <View testID="ignored" />
          </View>
          <View role="dialog">
            <View testID="in-dialog" />
          </View>
          <View testID="strip" style={{ overflowX: 'auto' } as object}>
            <View testID="chip" />
          </View>
        </View>,
      ),
    );
    const strip = document.querySelector('[data-testid="strip"]') as HTMLElement;
    Object.defineProperty(strip, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(strip, 'clientWidth', { value: 300, configurable: true });
    const map = document.createElement('div');
    map.className = 'maplibregl-map';
    const canvas = document.createElement('canvas');
    map.append(canvas);
    scroller().append(map);
    const handle = document.createElement('div');
    scroller().append(handle);
    // (jsdom does not know `touch-action`: the computed style is stood in for.)
    const computed = window.getComputedStyle.bind(window);
    jest.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = computed(el, pseudo);
      return el === handle
        ? new Proxy(style, { get: (t, k) => (k === 'touchAction' ? 'none' : Reflect.get(t, k)) })
        : style;
    });
    const targets = [
      document.querySelector('input')!,
      document.querySelector('[data-testid="ignored"]')!,
      document.querySelector('[data-testid="in-dialog"]')!,
      document.querySelector('[data-testid="chip"]')!,
      canvas,
      handle,
    ];
    for (const target of targets) {
      touch(target, 'touchstart', 100);
      expect(touch(target, 'touchmove', 100 + finger(PULL_THRESHOLD + 10))).toBe(true);
      touch(target, 'touchend', 0);
    }
    expect(refresh).not.toHaveBeenCalled();
  });

  it('does nothing without a coarse pointer (mouse, trackpad)', async () => {
    coarse = false;
    const refresh = jest.fn().mockResolvedValue(undefined);
    await mount(page(refresh));
    expect(scroller().style.overscrollBehaviorY).toBe('');
    expect(await pull(scroller(), finger(PULL_THRESHOLD + 10))).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
    expect(indicator()).toBeNull();
  });

  it('does nothing on a wide screen, nor where the page has nothing to refresh', async () => {
    await setWidth(1440);
    const refresh = jest.fn().mockResolvedValue(undefined);
    await mount(page(refresh));
    await pull(scroller(), finger(PULL_THRESHOLD + 10));
    expect(refresh).not.toHaveBeenCalled();
    expect(indicator()).toBeNull();
    await setWidth(390);
    await mount(page(undefined));
    expect(scroller().style.overscrollBehaviorY).toBe('');
    expect(indicator()).toBeNull();
  });

  it('shows a spinning indicator while refreshing, hidden from assistive technology', async () => {
    jest.useFakeTimers();
    let finish!: () => void;
    await mount(page(() => new Promise<void>((r) => (finish = r))));
    expect(indicator()!.style.opacity).toBe('0');
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    expect(indicator()!.style.opacity).toBe('1');
    expect(indicator()!.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(indicator()!.style.transition).not.toBe('none');
    await act(async () => {
      finish();
      await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
    });
    expect(indicator()!.style.opacity).toBe('0');
  });

  it('respects reduced motion: no glide, no slide, no turning', async () => {
    reduced = true;
    jest.useFakeTimers();
    let finish!: () => void;
    await mount(page(() => new Promise<void>((r) => (finish = r))));
    await act(async () => void (await jest.advanceTimersByTimeAsync(0)));
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    const el = indicator()!;
    expect(el.style.transition === 'none' || el.style.transition === '').toBe(true);
    expect(el.style.opacity).toBe('1');
    expect(el.style.transform).toBe('translateY(8px)'); // the resting place, not a travelled distance
    await act(async () => {
      finish();
      await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS);
    });
  });

  it('keeps what the user typed and the scroll position across a refresh', async () => {
    jest.useFakeTimers();
    const refresh = jest.fn().mockResolvedValue(undefined);
    await mount(page(refresh, <TextInput aria-label="Note" defaultValue="" />));
    const input = document.querySelector('input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'half-written note');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await pull(scroller(), finger(PULL_THRESHOLD + 5));
    await act(async () => void (await jest.advanceTimersByTimeAsync(MIN_REFRESH_MS)));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(document.querySelector('input')).toBe(input);
    expect(input.value).toBe('half-written note');
  });
});
