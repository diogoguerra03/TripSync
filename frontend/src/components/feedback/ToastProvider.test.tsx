import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect, useRef } from 'react';
import { AccessibilityInfo, AppState, Platform, Text } from 'react-native';

import { BottomSheet } from '@/components/navigation/BottomSheet';

import { FeedbackProvider } from './FeedbackProvider';
import { ToastViewport } from './ToastViewport';
import { useToast } from './toastContext';
import { ANIMATION_MS, DEFAULT_DURATION, type ToastApi } from './toastTypes';

let mockAuth: { status: string; user: { id: string } | null } = {
  status: 'signedIn',
  user: { id: 'user-a' },
};
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

/** The API of the provider under test, as the latest render saw them. */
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

const tree = (extra?: React.ReactNode) => (
  <FeedbackProvider>
    <Grab />
    {extra}
  </FeedbackProvider>
);
const renderTree = (extra?: React.ReactNode) => render(tree(extra));
/** Advances the clock in small steps, letting React run its effects in between (a toast's exit timer starts in one). */
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 50) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(Math.min(50, left));
    });
  }
}
/** The progress bar is decoration (aria-hidden), so the queries must look at hidden elements too. */
const progress = (id: string, required: boolean) => {
  const query = required ? screen.getByTestId : screen.queryByTestId;
  return query(`toast-progress-${id}`, { includeHiddenElements: true });
};
const has = (text: string) => screen.queryByText(text) !== null;

beforeEach(() => {
  jest.useFakeTimers();
  mockAuth = { status: 'signedIn', user: { id: 'user-a' } };
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false as never);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  (AccessibilityInfo.announceForAccessibility as jest.Mock).mockClear();
});
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useToast', () => {
  it('throws a clear error outside the provider', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    function Bad() {
      useToast();
      return null;
    }
    await expect(render(<Bad />)).rejects.toThrow('useToast must be used within a ToastProvider');
    spy.mockRestore();
  });

  it('show returns the id: the given one, or a generated one', async () => {
    await renderTree();
    let given = '';
    let generated = '';
    await act(async () => {
      given = api.show({ title: 'Hi', variant: 'info', id: 'mine' });
      generated = api.info('Hello');
    });
    expect(given).toBe('mine');
    expect(generated).toBeTruthy();
    expect(generated).not.toBe('mine');
  });
});

describe('a toast', () => {
  it.each([
    ['success', 'Saved'],
    ['error', 'Nope'],
    ['warning', 'Careful'],
    ['info', 'FYI'],
  ] as const)(
    '%s shows its title and description, with an accessible Dismiss button',
    async (variant, title) => {
      await renderTree();
      await act(async () => {
        api[variant](title, { description: 'More detail', id: variant });
      });
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText('More detail')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeTruthy();
      expect(screen.getByTestId(`toast-${variant}`)).toBeTruthy();
    },
  );

  it('the generic show takes any variant', async () => {
    await renderTree();
    await act(async () => {
      api.show({ title: 'Heads up', variant: 'warning' });
    });
    expect(has('Heads up')).toBe(true);
  });

  it('goes away when dismissed with its button, after the exit animation', async () => {
    await renderTree();
    await act(async () => {
      api.success('Saved');
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Dismiss notification' }));
    });
    await advance(ANIMATION_MS + 10);
    expect(has('Saved')).toBe(false);
  });

  it('dismiss(id) and dismissAll() remove toasts', async () => {
    await renderTree();
    await act(async () => {
      api.info('One', { id: 'one' });
      api.info('Two', { id: 'two' });
    });
    await act(async () => api.dismiss('one'));
    await advance(ANIMATION_MS + 10);
    expect(has('One')).toBe(false);
    expect(has('Two')).toBe(true);
    await act(async () => api.dismissAll());
    await advance(ANIMATION_MS + 10);
    expect(has('Two')).toBe(false);
  });

  describe('lifetime', () => {
    it.each(['success', 'info', 'error', 'warning'] as const)(
      '%s expires after its default duration',
      async (variant) => {
        await renderTree();
        await act(async () => {
          api[variant]('Timed');
        });
        const duration = DEFAULT_DURATION[variant];
        await advance(duration - 100);
        expect(has('Timed')).toBe(true);
        await advance(100 + ANIMATION_MS + 10);
        expect(has('Timed')).toBe(false);
      },
    );

    it('default durations are 4.5 s for success and info, 6 s for error and warning', () => {
      expect(DEFAULT_DURATION).toEqual({
        success: 4_500,
        info: 4_500,
        error: 6_000,
        warning: 6_000,
      });
    });

    it('a custom duration is honoured', async () => {
      await renderTree();
      await act(async () => {
        api.success('Quick', { duration: 1_000 });
      });
      await advance(900);
      expect(has('Quick')).toBe(true);
      await advance(100 + ANIMATION_MS + 10);
      expect(has('Quick')).toBe(false);
    });

    it('a persistent toast never expires and has no progress bar', async () => {
      await renderTree();
      await act(async () => {
        api.warning('Stay', { persistent: true, id: 'stay' });
        api.info('Go', { id: 'go' });
      });
      expect(progress('stay', false)).toBeNull();
      expect(progress('go', true)).toBeTruthy();
      await advance(60_000);
      expect(has('Stay')).toBe(true);
      expect(has('Go')).toBe(false);
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: 'Dismiss notification' }));
      });
      await advance(ANIMATION_MS + 10);
      expect(has('Stay')).toBe(false);
    });

    it('pauses while the pointer is over it and goes on afterwards', async () => {
      await renderTree();
      await act(async () => {
        api.success('Hover', { id: 'h', duration: 4_000 });
      });
      await advance(3_000);
      await act(async () => {
        fireEvent(screen.getByTestId('toast-card-h'), 'pointerEnter');
      });
      await advance(30_000);
      expect(has('Hover')).toBe(true);
      await act(async () => {
        fireEvent(screen.getByTestId('toast-card-h'), 'pointerLeave');
      });
      await advance(900);
      expect(has('Hover')).toBe(true);
      await advance(100 + ANIMATION_MS + 10);
      expect(has('Hover')).toBe(false);
    });

    it('pauses while focus is on its Dismiss button', async () => {
      await renderTree();
      await act(async () => {
        api.success('Focus', { id: 'f', duration: 2_000 });
      });
      const button = screen.getByRole('button', { name: 'Dismiss notification' });
      await act(async () => {
        fireEvent(button, 'focus');
      });
      await advance(20_000);
      expect(has('Focus')).toBe(true);
      await act(async () => {
        fireEvent(button, 'blur');
      });
      await advance(2_000 + ANIMATION_MS + 10);
      expect(has('Focus')).toBe(false);
    });

    it('pauses while the app is in the background', async () => {
      let notify!: (state: string) => void;
      const remove = jest.fn();
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, handler: never) => {
        notify = handler;
        return { remove };
      }) as never);
      await renderTree();
      await act(async () => {
        api.success('Away', { duration: 2_000 });
      });
      await advance(1_000);
      await act(async () => notify('background'));
      await advance(30_000);
      expect(has('Away')).toBe(true);
      await act(async () => notify('active'));
      await advance(1_000 + ANIMATION_MS + 10);
      expect(has('Away')).toBe(false);
    });
  });

  describe('stacking', () => {
    it('shows three at a time, the rest wait, and a freed slot goes to the oldest waiting one', async () => {
      await renderTree();
      await act(async () => {
        for (const n of [1, 2, 3, 4, 5]) api.info(`Toast ${n}`, { id: `t${n}`, persistent: true });
      });
      expect([1, 2, 3].map((n) => has(`Toast ${n}`))).toEqual([true, true, true]);
      expect(has('Toast 4')).toBe(false);
      expect(has('Toast 5')).toBe(false);

      await act(async () => api.dismiss('t2'));
      await advance(ANIMATION_MS + 10);
      expect(has('Toast 2')).toBe(false);
      expect(has('Toast 4')).toBe(true);
      expect(has('Toast 5')).toBe(false);
    });

    it('the newest toast is drawn last, so nothing already shown moves', async () => {
      await renderTree();
      await act(async () => {
        api.info('First', { id: 'first' });
        api.info('Second', { id: 'second' });
      });
      const order = screen.getAllByTestId(/^toast-(first|second)$/).map((n) => n.props.testID);
      expect(order).toEqual(['toast-first', 'toast-second']);
    });

    it('a waiting toast starts its clock only once it is on screen', async () => {
      await renderTree();
      await act(async () => {
        for (const n of [1, 2, 3]) api.info(`Long ${n}`, { id: `l${n}`, persistent: true });
        api.success('Waiting', { id: 'w', duration: 1_000 });
      });
      await advance(5_000);
      expect(has('Waiting')).toBe(false); // not shown yet, and not expired either
      await act(async () => api.dismiss('l1'));
      await advance(ANIMATION_MS + 10);
      expect(has('Waiting')).toBe(true);
      await advance(1_000 + ANIMATION_MS + 10);
      expect(has('Waiting')).toBe(false);
    });
  });

  describe('the same id', () => {
    it('shows exactly one toast however often it is requested', async () => {
      await renderTree();
      await act(async () => {
        api.success('Once', { id: 'same' });
        api.success('Once', { id: 'same' });
        api.success('Once', { id: 'same' });
      });
      expect(screen.getAllByText('Once')).toHaveLength(1);
    });

    it('a new request replaces the content and restarts the clock', async () => {
      await renderTree();
      await act(async () => {
        api.info('Old text', { id: 'r' });
      });
      await advance(4_000);
      await act(async () => {
        api.warning('New text', { id: 'r' });
      });
      expect(has('Old text')).toBe(false);
      expect(has('New text')).toBe(true);
      await advance(4_000); // 8 s since the first request, 4 s since the replacement
      expect(has('New text')).toBe(true);
      await advance(2_000 + ANIMATION_MS + 10);
      expect(has('New text')).toBe(false);
    });
  });

  describe('cleanup', () => {
    it('leaves no timer behind after unmounting, with toasts on screen and waiting', async () => {
      const view = await renderTree();
      await act(async () => {
        for (const n of [1, 2, 3, 4]) api.info(`T${n}`, { id: `t${n}` });
        api.dismiss('t1');
      });
      await view.unmount();
      // Whatever React and the animation frames still have queued drains at once; a toast's own
      // clock (4.5 s) or exit timer left behind would still be counted.
      await advance(100);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not update state after unmount', async () => {
      const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const view = await renderTree();
      await act(async () => {
        api.info('Bye', { duration: 1_000 });
      });
      await view.unmount();
      await advance(10_000);
      expect(spy).not.toHaveBeenCalled();
    });
  });
});

describe('announcements', () => {
  it('native: announces title and description once, without moving focus', async () => {
    await renderTree();
    await act(async () => {
      api.success('Trip created!', { description: 'Spring in Lisbon', id: 'x' });
    });
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
      'Trip created!. Spring in Lisbon',
    );
    // The same toast again (same id and text) is not read out twice.
    await act(async () => {
      api.success('Trip created!', { description: 'Spring in Lisbon', id: 'x' });
    });
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
    // Different text is.
    await act(async () => {
      api.success('Trip updated', { id: 'x' });
    });
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(2);
  });

  it('native: a toast without a description announces just the title', async () => {
    await renderTree();
    await act(async () => {
      api.info('Saved');
    });
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Saved');
  });

  describe('web', () => {
    const original = Platform.OS;
    beforeEach(() => {
      Platform.OS = 'web';
    });
    afterEach(() => {
      Platform.OS = original;
    });

    it('the toast card itself is not a live region (the persistent regions announce it, once)', async () => {
      await renderTree();
      await act(async () => {
        api.success('Fine', { id: 'ok' });
        api.error('Broken', { id: 'bad' });
      });
      for (const id of ['ok', 'bad']) {
        const card = screen.getByTestId(`toast-${id}`);
        expect(card.props.role).toBeUndefined();
        expect(card.props['aria-live']).toBeUndefined();
        expect(card.props['aria-atomic']).toBeUndefined();
      }
      expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
    });

    it('the Dismiss button is a real button (reachable by keyboard) and nothing traps focus', async () => {
      await renderTree();
      await act(async () => {
        api.info('Keys', { id: 'k' });
      });
      const button = screen.getByRole('button', { name: 'Dismiss notification' });
      expect(button.props.focusable).not.toBe(false);
      expect(screen.getByTestId('toast-k').props.tabIndex).toBeUndefined();
    });
  });
});

describe('reduced motion', () => {
  it('native: no progress bar, and a toast still shows and expires', async () => {
    (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(true);
    await renderTree();
    await act(async () => {
      api.success('Calm', { id: 'c' });
    });
    expect(progress('c', false)).toBeNull();
    await advance(DEFAULT_DURATION.success + ANIMATION_MS + 10);
    expect(has('Calm')).toBe(false);
  });

  it('native: follows the setting changing while the app runs', async () => {
    let listener!: (reduced: boolean) => void;
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((
      _: string,
      handler: (reduced: boolean) => void,
    ) => {
      listener = handler;
      return { remove: jest.fn() };
    }) as never);
    await renderTree();
    await act(async () => {
      api.success('Live', { id: 'l', duration: 60_000 });
    });
    expect(progress('l', true)).toBeTruthy();
    await act(async () => listener(true));
    expect(progress('l', false)).toBeNull();
  });

  describe('web (prefers-reduced-motion)', () => {
    const original = Platform.OS;
    const realWindow = (globalThis as { window?: unknown }).window;
    beforeEach(() => {
      Platform.OS = 'web';
    });
    afterEach(async () => {
      await cleanup();
      Platform.OS = original;
      (globalThis as { window?: unknown }).window = realWindow;
    });

    it('asks the media query inside an effect and drops the progress bar', async () => {
      const query = {
        matches: true,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      };
      const matchMedia = jest.fn(() => query);
      (globalThis as { window?: unknown }).window = { matchMedia };
      await renderTree();
      await act(async () => {
        api.success('Calm', { id: 'c' });
      });
      expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
      expect(progress('c', false)).toBeNull();
    });

    it('shows the progress bar when the preference is off, and stops listening on unmount', async () => {
      const query = {
        matches: false,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      };
      (globalThis as { window?: unknown }).window = { matchMedia: () => query };
      const view = await renderTree();
      await act(async () => {
        api.success('Lively', { id: 'l' });
      });
      expect(progress('l', true)).toBeTruthy();
      await view.unmount();
      expect(query.removeEventListener).toHaveBeenCalled();
    });
  });
});

describe('session isolation', () => {
  it('signing out clears every toast, shown and waiting', async () => {
    const view = await renderTree();
    await act(async () => {
      for (const n of [1, 2, 3, 4, 5]) api.info(`Toast ${n}`, { persistent: true });
    });
    mockAuth = { status: 'signedOut', user: null };
    await view.rerender(tree());
    for (const n of [1, 2, 3, 4, 5]) expect(has(`Toast ${n}`)).toBe(false);
    // Nothing was left waiting to appear later either.
    mockAuth = { status: 'signedIn', user: { id: 'user-a' } };
    await view.rerender(tree());
    for (const n of [1, 2, 3, 4, 5]) expect(has(`Toast ${n}`)).toBe(false);
  });

  it('a toast made for user A is never visible to user B', async () => {
    const view = await renderTree();
    await act(async () => {
      api.success('Trip created!', { description: 'A secret trip', persistent: true });
    });
    expect(has('A secret trip')).toBe(true);
    mockAuth = { status: 'signedIn', user: { id: 'user-b' } };
    await view.rerender(tree());
    expect(has('A secret trip')).toBe(false);
    expect(has('Trip created!')).toBe(false);
  });

  it('a late answer for the old user, through a closure from before the switch, shows nothing', async () => {
    const view = await renderTree();
    const stale = held.api!; // what a pending request of user A kept
    mockAuth = { status: 'signedIn', user: { id: 'user-b' } };
    await view.rerender(tree());
    await act(async () => {
      stale.success('Late news for A', { description: 'secret' });
    });
    expect(has('Late news for A')).toBe(false);
    // The new user's own toasts still work.
    await act(async () => {
      api.success('For B');
    });
    expect(has('For B')).toBe(true);
    // And the old closure cannot dismiss them.
    await act(async () => stale.dismissAll());
    await advance(ANIMATION_MS + 10);
    expect(has('For B')).toBe(true);
  });

  it('a toast shown by the new user in the very render that follows the switch survives', async () => {
    function ShowOnMount() {
      const toast = useToast();
      // Runs in the same commit as the session change.
      return <Show toast={toast} />;
    }
    function Show({ toast }: { toast: ToastApi }) {
      const done = useRef(false);
      useEffect(() => {
        if (done.current) return;
        done.current = true;
        toast.success('Welcome B', { id: 'welcome' });
      }, [toast]);
      return <Text>child</Text>;
    }
    mockAuth = { status: 'signedOut', user: null };
    const view = await render(<FeedbackProvider>{null}</FeedbackProvider>);
    mockAuth = { status: 'signedIn', user: { id: 'user-b' } };
    await view.rerender(
      <FeedbackProvider>
        <ShowOnMount />
      </FeedbackProvider>,
    );
    expect(has('Welcome B')).toBe(true);
  });

  it('loading and unavailable keep the same stored session: toasts stay', async () => {
    const view = await renderTree();
    await act(async () => {
      api.info('Stays', { persistent: true });
    });
    mockAuth = { status: 'unavailable', user: null };
    await view.rerender(tree());
    expect(has('Stays')).toBe(true);
    mockAuth = { status: 'signedIn', user: { id: 'user-a' } };
    await view.rerender(tree());
    expect(has('Stays')).toBe(true);
  });
});

describe('viewports', () => {
  it('the root viewport draws the toasts; a modal viewport takes over while mounted, never both', async () => {
    const view = await renderTree();
    await act(async () => {
      api.info('Where am I', { id: 'w', persistent: true });
    });
    expect(screen.getByTestId('toast-viewport-root')).toBeTruthy();
    expect(screen.getAllByText('Where am I')).toHaveLength(1);

    await view.rerender(tree(<ToastViewport placement="modal" />));
    expect(screen.queryByTestId('toast-viewport-root')).toBeNull();
    expect(screen.getByTestId('toast-viewport-modal')).toBeTruthy();
    expect(screen.getAllByText('Where am I')).toHaveLength(1);

    await view.rerender(tree());
    expect(screen.getByTestId('toast-viewport-root')).toBeTruthy();
    expect(screen.queryByTestId('toast-viewport-modal')).toBeNull();
    expect(screen.getAllByText('Where am I')).toHaveLength(1);
  });

  it('native: a toast while the More sheet is open is drawn above the sheet, inside its modal', async () => {
    const view = await renderTree(
      <BottomSheet open title="More" onClose={() => {}} testID="sheet">
        <Text>Checklists</Text>
      </BottomSheet>,
    );
    await act(async () => {
      api.info('Saved elsewhere', { id: 's', persistent: true });
    });
    expect(screen.queryByTestId('toast-viewport-root')).toBeNull();
    expect(screen.getByTestId('toast-viewport-modal')).toBeTruthy();
    expect(screen.getAllByText('Saved elsewhere')).toHaveLength(1);
    await view.rerender(tree());
    expect(screen.getByTestId('toast-viewport-root')).toBeTruthy();
    expect(screen.getAllByText('Saved elsewhere')).toHaveLength(1);
  });

  it('the overlay lets touches through (box-none): it takes no space and shifts nothing', async () => {
    await renderTree();
    expect(screen.getByTestId('toast-viewport-root').props.pointerEvents).toBe('box-none');
  });

  it('a viewport without a provider draws nothing', async () => {
    await render(<ToastViewport placement="modal" />);
    expect(screen.queryByTestId('toast-viewport-modal')).toBeNull();
  });
});
