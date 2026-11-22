import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native';
import { StrictMode, useEffect, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, Platform, View } from 'react-native';

import { FeedbackProvider } from './FeedbackProvider';
import { ToastViewport } from './ToastViewport';
import { useToast } from './toastContext';
import { ANIMATION_MS, type ToastApi } from './toastTypes';
import { LIVE_GAP_MS, LIVE_HOLD_MS, LIVE_WRITE_DELAY_MS } from './useLiveAnnouncer';

/**
 * Persistent live regions, and the ownership of the toasts (one viewport draws them, the provider
 * keeps the clocks). These check the structure and the timing of what is rendered; whether a real
 * screen reader reads the regions aloud can only be checked with one.
 */

let mockAuth: { status: string; user: { id: string } | null } = {
  status: 'signedIn',
  user: { id: 'user-a' },
};
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

/** How many toasts are drawn right now, and the most there ever were at once (see the Toast mock). */
const mockDrawn = { now: 0, most: 0 };
jest.mock('./Toast', () => {
  const react = jest.requireActual('react');
  const actual = jest.requireActual('./Toast');
  return {
    Toast: (props: object) => {
      // Mount and unmount effects of a commit run before anything is painted: the peak is what
      // the screen could ever have shown.
      react.useLayoutEffect(() => {
        mockDrawn.now += 1;
        mockDrawn.most = Math.max(mockDrawn.most, mockDrawn.now);
        return () => {
          mockDrawn.now -= 1;
        };
      }, []);
      return react.createElement(actual.Toast, props);
    },
  };
});

const held: { api?: ToastApi } = {};
const api = new Proxy({} as ToastApi, {
  get: (_, name: keyof ToastApi) => held.api![name],
});
function Grab() {
  const current = useToast();
  useEffect(() => {
    held.api = current;
  });
  return null;
}
const tree = (extra?: ReactNode) => (
  <FeedbackProvider>
    <Grab />
    {extra}
  </FeedbackProvider>
);
const renderTree = (extra?: ReactNode) => render(tree(extra));
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 50) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(Math.min(50, left));
    });
  }
}
const has = (text: string) => screen.queryByText(text) !== null;

beforeEach(() => {
  jest.useFakeTimers();
  mockAuth = { status: 'signedIn', user: { id: 'user-a' } };
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false as never);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  (AccessibilityInfo.announceForAccessibility as jest.Mock).mockClear();
  mockDrawn.now = 0;
  mockDrawn.most = 0;
});
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('persistent live regions (web)', () => {
  const original = Platform.OS;
  beforeEach(() => {
    Platform.OS = 'web';
  });
  afterEach(async () => {
    await cleanup();
    Platform.OS = original;
  });

  const region = (priority: 'polite' | 'assertive') =>
    screen.getByTestId(`toast-live-${priority}`, { includeHiddenElements: true });
  /** What is written inside a region right now. */
  const written = (priority: 'polite' | 'assertive') =>
    within(region(priority))
      .queryAllByText(/./, { includeHiddenElements: true })
      .map((node) => String(node.props.children));
  /** Samples the region over time and returns every distinct text that appeared, in order. */
  async function watch(priority: 'polite' | 'assertive', ms: number) {
    const fills: string[] = [];
    let last = '';
    for (let t = 0; t < ms; t += 20) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(20);
      });
      const now = written(priority).join('');
      if (now && now !== last) fills.push(now);
      last = now;
    }
    return fills;
  }

  it('renders one polite and one assertive region, empty, before any toast exists', async () => {
    await renderTree();
    const polite = region('polite');
    expect(polite.props.role).toBe('status');
    expect(polite.props['aria-live']).toBe('polite');
    expect(polite.props.accessibilityAtomic).toBe(true);
    const assertive = region('assertive');
    expect(assertive.props.role).toBe('alert');
    expect(assertive.props['aria-live']).toBe('assertive');
    expect(assertive.props.accessibilityAtomic).toBe(true);
    expect(written('polite')).toEqual([]);
    expect(written('assertive')).toEqual([]);
  });

  it('writes the text into the region a moment AFTER the toast appears, then empties it again', async () => {
    await renderTree();
    await act(async () => {
      api.success('Trip created!', { description: 'Spring in Lisbon', id: 'tc' });
    });
    // The toast is on screen and the region is still empty: the filling is a change they see.
    expect(has('Trip created!')).toBe(true);
    expect(written('polite')).toEqual([]);
    await advance(LIVE_WRITE_DELAY_MS + 10);
    expect(written('polite')).toEqual(['Trip created!. Spring in Lisbon']);
    expect(written('assertive')).toEqual([]);
    await advance(LIVE_HOLD_MS + 10);
    expect(written('polite')).toEqual([]);
  });

  it('the visible toast is not a live region, so nothing is announced twice', async () => {
    await renderTree();
    await act(async () => {
      api.success('Fine', { id: 'ok' });
      api.error('Broken', { id: 'bad' });
    });
    for (const id of ['ok', 'bad']) {
      const card = screen.getByTestId(`toast-${id}`);
      expect(card.props.role).toBeUndefined();
      expect(card.props['aria-live']).toBeUndefined();
      expect(card.props.accessibilityAtomic).toBeUndefined();
    }
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
  });

  it('errors go to the assertive region, everything else to the polite one', async () => {
    await renderTree();
    await act(async () => {
      api.error('Broken', { id: 'e' });
      api.warning('Careful', { id: 'w' });
    });
    await advance(LIVE_WRITE_DELAY_MS + 10);
    expect(written('assertive')).toEqual(['Broken']);
    expect(written('polite')).toEqual(['Careful']);
  });

  it('messages for one region go one after another, never over each other', async () => {
    await renderTree();
    await act(async () => {
      api.info('First', { id: 'a', persistent: true });
      api.info('Second', { id: 'b', persistent: true });
    });
    expect(await watch('polite', 4_000)).toEqual(['First', 'Second']);
  });

  it('the same message can be announced again later (the region was emptied in between)', async () => {
    await renderTree();
    await act(async () => {
      api.info('Saved', { id: 'same' });
    });
    const first = await watch('polite', 2_500);
    await act(async () => api.dismiss('same'));
    await advance(ANIMATION_MS + 10);
    await act(async () => {
      api.info('Saved', { id: 'same' });
    });
    const second = await watch('polite', 2_500);
    expect([...first, ...second]).toEqual(['Saved', 'Saved']);
  });

  it('announces a toast once: not again for a rerender, an identical replacement, or a viewport hand-off', async () => {
    const view = await renderTree();
    await act(async () => {
      api.info('Once', { id: 'o', persistent: true });
    });
    const fills = await watch('polite', 2_500);
    await view.rerender(tree());
    await act(async () => {
      api.info('Once', { id: 'o', persistent: true });
    });
    await view.rerender(tree(<ToastViewport placement="modal" />));
    await view.rerender(tree());
    fills.push(...(await watch('polite', 3_000)));
    expect(fills).toEqual(['Once']);
    // The regions stay a single pair, whichever viewport draws the toasts.
    expect(
      screen.getAllByTestId('toast-live-polite', { includeHiddenElements: true }),
    ).toHaveLength(1);
  });

  it('announces once under StrictMode (effects run twice)', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {}); // Animated + findNodeHandle in StrictMode
    await render(<StrictMode>{tree()}</StrictMode>);
    await act(async () => {
      api.success('Strict', { id: 's', persistent: true });
    });
    expect(await watch('polite', 3_000)).toEqual(['Strict']);
  });

  it('a toast of the previous user that was still waiting to be announced is never read out', async () => {
    const view = await renderTree();
    await act(async () => {
      api.success('Trip created!', { description: 'A secret trip', id: 'x' });
    });
    mockAuth = { status: 'signedIn', user: { id: 'user-b' } };
    await view.rerender(tree());
    expect(await watch('polite', 2_500)).toEqual([]);
    expect(has('A secret trip')).toBe(false);
  });

  it('leaves no timer behind when it unmounts in the middle of an announcement', async () => {
    const view = await renderTree();
    await act(async () => {
      api.success('Bye', { id: 'bye' });
    });
    await advance(LIVE_WRITE_DELAY_MS + 10);
    await view.unmount();
    await advance(LIVE_HOLD_MS + LIVE_GAP_MS + 200);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('one viewport owns the toasts, and the clocks live in the provider', () => {
  it('keeps the time left when the toast moves to another viewport and back', async () => {
    const view = await renderTree();
    await act(async () => {
      api.success('Moving', { id: 'm', duration: 4_000 });
    });
    await advance(2_500);
    await view.rerender(tree(<ToastViewport placement="modal" />));
    await advance(1_000); // 3.5 s since it was shown
    await view.rerender(tree());
    await advance(400);
    expect(has('Moving')).toBe(true);
    await advance(100 + ANIMATION_MS + 10); // 4 s in all, not 4 s after each move
    expect(has('Moving')).toBe(false);
  });

  it('with two modal viewports the toast is still one toast with one expiry', async () => {
    const view = await renderTree();
    await act(async () => {
      api.success('Solo', { id: 'solo', duration: 4_000 });
    });
    await view.rerender(
      tree(
        <>
          <ToastViewport placement="modal" />
          <ToastViewport placement="modal" />
        </>,
      ),
    );
    expect(screen.getAllByText('Solo')).toHaveLength(1);
    await advance(4_000 + ANIMATION_MS + 10);
    expect(has('Solo')).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('keeps a pause across the move (app in the background): it neither expires nor restarts', async () => {
    let notify!: (state: string) => void;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, handler: never) => {
      notify = handler;
      return { remove: jest.fn() };
    }) as never);
    const view = await renderTree();
    await act(async () => {
      api.success('Paused', { id: 'p', duration: 4_000 });
    });
    await advance(3_000);
    await act(async () => notify('background'));
    await view.rerender(tree(<ToastViewport placement="modal" />));
    await advance(60_000);
    expect(has('Paused')).toBe(true);
    await view.rerender(tree());
    await advance(30_000);
    expect(has('Paused')).toBe(true);
    await act(async () => notify('active'));
    await advance(900);
    expect(has('Paused')).toBe(true);
    await advance(100 + ANIMATION_MS + 10);
    expect(has('Paused')).toBe(false);
  });

  it('a hover that ends with the old viewport (the element is gone) does not hold the toast for ever', async () => {
    const view = await renderTree();
    await act(async () => {
      api.success('Hovered', { id: 'h', duration: 4_000 });
    });
    await advance(3_000);
    await act(async () => {
      fireEvent(screen.getByTestId('toast-card-h'), 'pointerEnter');
    });
    await advance(10_000); // held
    expect(has('Hovered')).toBe(true);
    await view.rerender(tree(<ToastViewport placement="modal" />));
    await advance(1_000 + ANIMATION_MS + 10); // the 1 s that were left
    expect(has('Hovered')).toBe(false);
  });

  it('the latest modal viewport draws; the root and the earlier modal one draw nothing', async () => {
    const view = await renderTree();
    await act(async () => {
      api.info('Who', { id: 'w', persistent: true });
    });
    await view.rerender(
      tree(
        <>
          <View testID="one">
            <ToastViewport placement="modal" />
          </View>
          <View testID="two">
            <ToastViewport placement="modal" />
          </View>
        </>,
      ),
    );
    expect(screen.queryByTestId('toast-viewport-root')).toBeNull();
    expect(screen.getAllByText('Who')).toHaveLength(1);
    expect(within(screen.getByTestId('two')).queryByText('Who')).toBeTruthy();
    expect(within(screen.getByTestId('one')).queryByText('Who')).toBeNull();
    // Removing the latest hands the toasts to the earlier modal one, not to the root.
    await view.rerender(
      tree(
        <View testID="one">
          <ToastViewport placement="modal" />
        </View>,
      ),
    );
    expect(screen.queryByTestId('toast-viewport-root')).toBeNull();
    expect(within(screen.getByTestId('one')).queryByText('Who')).toBeTruthy();
  });

  it('no commit ever draws a toast twice while viewports come and go', async () => {
    const view = await renderTree();
    await act(async () => {
      api.info('Dup', { id: 'd', persistent: true });
    });
    const shapes: ReactNode[] = [
      <ToastViewport key="m1" placement="modal" />,
      <>
        <ToastViewport key="m1" placement="modal" />
        <ToastViewport key="m2" placement="modal" />
      </>,
      null,
      <ToastViewport key="m3" placement="modal" />,
      null,
    ];
    for (const extra of shapes) await view.rerender(tree(extra));
    expect(screen.getAllByText('Dup')).toHaveLength(1);
    expect(mockDrawn.most).toBe(1);
  });

  it('native: moving between viewports does not announce the toast again', async () => {
    const view = await renderTree();
    await act(async () => {
      api.success('Hello', { id: 'n', persistent: true });
    });
    await view.rerender(tree(<ToastViewport placement="modal" />));
    await view.rerender(tree());
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
  });

  it('the progress bar exists in the new viewport and the toast still expires on the old schedule', async () => {
    const view = await renderTree();
    await act(async () => {
      api.success('Bar', { id: 'bar', duration: 4_000 });
    });
    await advance(2_000);
    await view.rerender(tree(<ToastViewport placement="modal" />));
    expect(screen.getByTestId('toast-progress-bar', { includeHiddenElements: true })).toBeTruthy();
    await advance(2_000 + ANIMATION_MS + 10);
    expect(has('Bar')).toBe(false);
  });
});
