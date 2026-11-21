import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';

import { colors } from '@/theme';

import { useAlert } from './alertContext';
import { initialFocusOf, MAX_DEPTH, type AlertApi, type AlertOptions } from './alertTypes';
import { FeedbackProvider } from './FeedbackProvider';
import { useToast } from './toastContext';
import type { ToastApi } from './toastTypes';

let mockAuth: { status: string; user: { id: string } | null } = {
  status: 'signedIn',
  user: { id: 'user-a' },
};
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

/** The APIs of the provider under test, as the latest render saw them. */
const held: { alerts?: AlertApi; toasts?: ToastApi } = {};
const alerts = {
  alert: (options: AlertOptions) => held.alerts!.alert(options),
  confirm: (options: AlertOptions) => held.alerts!.confirm(options),
};
function Grab() {
  const alertApi = useAlert();
  const toastApi = useToast();
  useEffect(() => {
    held.alerts = alertApi;
    held.toasts = toastApi;
  });
  return null;
}
const tree = () => (
  <FeedbackProvider>
    <Grab />
  </FeedbackProvider>
);

const warn: AlertOptions = {
  variant: 'warning',
  title: 'Discard changes?',
  description: 'Your unsaved trip details will be lost.',
  cancelLabel: 'Keep editing',
  confirmLabel: 'Discard changes',
};

/** Starts a request and tracks how it settles, so double resolution would show. */
async function ask(kind: 'confirm' | 'alert', options: AlertOptions) {
  const settled: unknown[] = [];
  await act(async () => {
    void (kind === 'confirm' ? alerts.confirm(options) : alerts.alert(options)).then((v) => {
      settled.push(v);
    });
  });
  return { settled };
}
const flush = () => act(async () => {});
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await flush();
};

beforeEach(() => {
  mockAuth = { status: 'signedIn', user: { id: 'user-a' } };
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false as never);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  (AccessibilityInfo.announceForAccessibility as jest.Mock).mockClear();
});
afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
});

describe('useAlert', () => {
  it('throws a clear error outside the provider', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    function Bad() {
      useAlert();
      return null;
    }
    await expect(render(<Bad />)).rejects.toThrow('useAlert must be used within an AlertProvider');
    spy.mockRestore();
  });
});

describe('initialFocusOf', () => {
  it('defaults to the safe button for warning and danger confirmations, else to confirm', () => {
    expect(initialFocusOf('confirm', { variant: 'danger', title: 't' })).toBe('cancel');
    expect(initialFocusOf('confirm', { variant: 'warning', title: 't' })).toBe('cancel');
    expect(initialFocusOf('confirm', { variant: 'info', title: 't' })).toBe('confirm');
    expect(initialFocusOf('confirm', { variant: 'success', title: 't' })).toBe('confirm');
    expect(initialFocusOf('confirm', { variant: 'error', title: 't' })).toBe('confirm');
  });
  it('an explicit defaultFocus wins; an alert has only the one button', () => {
    expect(
      initialFocusOf('confirm', { variant: 'danger', title: 't', defaultFocus: 'confirm' }),
    ).toBe('confirm');
    expect(initialFocusOf('confirm', { variant: 'info', title: 't', defaultFocus: 'cancel' })).toBe(
      'cancel',
    );
    expect(initialFocusOf('alert', { variant: 'danger', title: 't', defaultFocus: 'cancel' })).toBe(
      'confirm',
    );
  });
});

describe('confirm', () => {
  it('shows the question and resolves true on the confirm button', async () => {
    await render(tree());
    const { settled } = await ask('confirm', warn);
    expect(await screen.findByText('Discard changes?')).toBeTruthy();
    expect(screen.getByText('Your unsaved trip details will be lost.')).toBeTruthy();
    expect(settled).toEqual([]);
    await press('Discard changes');
    expect(settled).toEqual([true]);
    expect(screen.queryByText('Discard changes?')).toBeNull();
  });

  it('resolves false on the cancel button', async () => {
    await render(tree());
    const { settled } = await ask('confirm', warn);
    await screen.findByText('Discard changes?');
    await press('Keep editing');
    expect(settled).toEqual([false]);
    expect(screen.queryByText('Discard changes?')).toBeNull();
  });

  it('resolves false on a press on the backdrop and on Back (Android), when dismissible', async () => {
    await render(tree());
    const one = await ask('confirm', warn);
    await screen.findByText('Discard changes?');
    await fireEvent.press(screen.getByTestId('alert-backdrop', { includeHiddenElements: true }));
    await flush();
    expect(one.settled).toEqual([false]);

    const two = await ask('confirm', warn);
    await screen.findByText('Discard changes?');
    await fireEvent(screen.getByTestId('alert-modal'), 'requestClose');
    await flush();
    expect(two.settled).toEqual([false]);
    expect(screen.queryByText('Discard changes?')).toBeNull();
  });

  it('dismissible: false ignores the backdrop and Back; only the buttons answer', async () => {
    await render(tree());
    const { settled } = await ask('confirm', { ...warn, dismissible: false });
    await screen.findByText('Discard changes?');
    await fireEvent.press(screen.getByTestId('alert-backdrop', { includeHiddenElements: true }));
    await fireEvent(screen.getByTestId('alert-modal'), 'requestClose');
    await flush();
    expect(settled).toEqual([]);
    expect(screen.getByText('Discard changes?')).toBeTruthy();
    await press('Keep editing');
    expect(settled).toEqual([false]);
  });

  it('settles once: pressing again, or pressing both buttons, cannot resolve twice', async () => {
    await render(tree());
    const { settled } = await ask('confirm', warn);
    await screen.findByText('Discard changes?');
    const confirm = screen.getByRole('button', { name: 'Discard changes' });
    const cancel = screen.getByRole('button', { name: 'Keep editing' });
    await fireEvent.press(confirm);
    await fireEvent.press(confirm);
    await fireEvent.press(cancel);
    await flush();
    expect(settled).toEqual([true]);
  });

  it('uses default labels', async () => {
    await render(tree());
    await ask('confirm', { variant: 'info', title: 'Sure?' });
    expect(await screen.findByRole('button', { name: 'Confirm' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('a danger confirm button uses the error color', async () => {
    await render(tree());
    await ask('confirm', { variant: 'danger', title: 'Delete?', confirmLabel: 'Delete' });
    const button = await screen.findByRole('button', { name: 'Delete' });
    expect(StyleSheet.flatten(button.props.style).backgroundColor).toBe(colors.error);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(StyleSheet.flatten(cancel.props.style).backgroundColor).not.toBe(colors.error);
  });
});

describe('alert', () => {
  it('shows one button and resolves when it is pressed', async () => {
    await render(tree());
    const { settled } = await ask('alert', { variant: 'success', title: 'All done' });
    expect(await screen.findByText('All done')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(settled).toEqual([]);
    await press('OK');
    expect(settled).toEqual([undefined]);
    expect(screen.queryByText('All done')).toBeNull();
  });

  it('resolves when dismissed with the backdrop, and not when it is not dismissible', async () => {
    await render(tree());
    const stuck = await ask('alert', { variant: 'error', title: 'Stuck', dismissible: false });
    await screen.findByText('Stuck');
    await fireEvent.press(screen.getByTestId('alert-backdrop', { includeHiddenElements: true }));
    await flush();
    expect(stuck.settled).toEqual([]);
    await press('OK');
    expect(stuck.settled).toEqual([undefined]);

    const loose = await ask('alert', { variant: 'info', title: 'Loose' });
    await screen.findByText('Loose');
    await fireEvent.press(screen.getByTestId('alert-backdrop', { includeHiddenElements: true }));
    await flush();
    expect(loose.settled).toEqual([undefined]);
  });
});

describe('accessibility', () => {
  it('native: a modal alertdialog named by its title and described by its description, announced', async () => {
    await render(tree());
    await ask('confirm', warn);
    const dialog = await screen.findByTestId('alert-dialog');
    expect(dialog.props.role).toBe('alertdialog');
    expect(dialog.props['aria-modal']).toBe(true);
    expect(dialog.props.accessibilityViewIsModal).toBe(true);
    const title = screen.getByRole('header', { name: 'Discard changes?' });
    expect(dialog.props['aria-labelledby']).toBe(title.props.id);
    const description = screen.getByText('Your unsaved trip details will be lost.');
    expect(dialog.props['aria-describedby']).toBe(description.props.id);
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
      'Discard changes?. Your unsaved trip details will be lost.',
    );
  });

  it('the backdrop is out of the accessibility tree', async () => {
    await render(tree());
    await ask('alert', { variant: 'info', title: 'Hi' });
    await screen.findByText('Hi');
    const backdrop = screen.getByTestId('alert-backdrop', { includeHiddenElements: true });
    expect(backdrop.props.accessible).toBe(false);
    expect(backdrop.props['aria-hidden']).toBe(true);
  });

  it('native: toasts show inside the modal while a dialog is open, once, and return afterwards', async () => {
    await render(tree());
    await act(async () => {
      held.toasts!.info('Meanwhile', { persistent: true, id: 'm' });
    });
    expect(screen.getByTestId('toast-viewport-root')).toBeTruthy();
    await ask('alert', { variant: 'info', title: 'Dialog' });
    await screen.findByText('Dialog');
    expect(screen.queryByTestId('toast-viewport-root')).toBeNull();
    expect(screen.getByTestId('toast-viewport-modal')).toBeTruthy();
    expect(screen.getAllByText('Meanwhile')).toHaveLength(1);
    await press('OK');
    expect(screen.getByTestId('toast-viewport-root')).toBeTruthy();
    expect(screen.getAllByText('Meanwhile')).toHaveLength(1);
  });
});

describe('stacking', () => {
  it('stacks dialogs; only the topmost is modal, interactive and visible to assistive technology', async () => {
    await render(tree());
    const lower = await ask('confirm', { ...warn, title: 'Lower' });
    await screen.findByText('Lower');
    const upper = await ask('confirm', { variant: 'danger', title: 'Upper', confirmLabel: 'Yes' });
    await screen.findByText('Upper');

    const dialogs = screen.getAllByTestId('alert-dialog', { includeHiddenElements: true });
    expect(dialogs).toHaveLength(2);
    expect(dialogs[0].props.accessibilityViewIsModal).toBe(false);
    expect(dialogs[0].props['aria-modal']).toBe(false);
    expect(dialogs[1].props.accessibilityViewIsModal).toBe(true);
    // The one below cannot be reached by touch or assistive technology.
    const layers = screen.getAllByTestId('alert-layer', { includeHiddenElements: true });
    expect(layers[0].props.pointerEvents).toBe('none');
    expect(layers[0].props.importantForAccessibility).toBe('no-hide-descendants');
    expect(layers[1].props.pointerEvents).toBe('auto');

    // Answering the top one leaves the lower one pending and active again.
    await press('Yes');
    expect(upper.settled).toEqual([true]);
    expect(lower.settled).toEqual([]);
    const remaining = screen.getByTestId('alert-dialog');
    expect(remaining.props.accessibilityViewIsModal).toBe(true);
    await press('Discard changes');
    expect(lower.settled).toEqual([true]);
  });

  it('a press on the backdrop only dismisses the top dialog', async () => {
    await render(tree());
    const lower = await ask('confirm', { ...warn, title: 'Lower' });
    await screen.findByText('Lower');
    const upper = await ask('confirm', { ...warn, title: 'Upper' });
    await screen.findByText('Upper');
    const backdrops = screen.getAllByTestId('alert-backdrop', { includeHiddenElements: true });
    await fireEvent.press(backdrops[0]); // the lower one's
    await flush();
    expect(lower.settled).toEqual([]);
    expect(upper.settled).toEqual([]);
    await fireEvent.press(backdrops[1]);
    await flush();
    expect(upper.settled).toEqual([false]);
    expect(lower.settled).toEqual([]);
  });

  it(`allows ${MAX_DEPTH} dialogs at once; one more is answered "no" without showing`, async () => {
    await render(tree());
    const open = [];
    for (let i = 0; i < MAX_DEPTH; i++) {
      open.push(await ask('confirm', { ...warn, title: `Dialog ${i + 1}` }));
    }
    await screen.findByText(`Dialog ${MAX_DEPTH}`);
    const extra = await ask('confirm', { ...warn, title: 'One too many' });
    await flush();
    expect(extra.settled).toEqual([false]);
    expect(screen.queryByText('One too many')).toBeNull();
    expect(open.every((o) => o.settled.length === 0)).toBe(true);
  });

  describe('Escape on the web goes to the topmost dialog only', () => {
    const original = Platform.OS;
    const realWindow = (globalThis as { window?: unknown }).window;
    let target: EventTarget;
    beforeEach(() => {
      Platform.OS = 'web';
      target = new EventTarget();
      (globalThis as { window?: unknown }).window = target;
    });
    afterEach(async () => {
      await cleanup();
      Platform.OS = original;
      (globalThis as { window?: unknown }).window = realWindow;
    });
    const escape = () =>
      act(async () => {
        const event = new Event('keydown', { cancelable: true });
        Object.assign(event, { key: 'Escape' });
        target.dispatchEvent(event);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

    it('Escape answers "no" to the top one, then the next one, then nothing is left', async () => {
      await render(tree());
      const lower = await ask('confirm', { ...warn, title: 'Lower' });
      await screen.findByText('Lower');
      const upper = await ask('confirm', { ...warn, title: 'Upper' });
      await screen.findByText('Upper');
      await escape();
      expect(upper.settled).toEqual([false]);
      expect(lower.settled).toEqual([]);
      await escape();
      expect(lower.settled).toEqual([false]);
      expect(screen.queryByText('Lower')).toBeNull();
    });

    it('a dialog that is not dismissible ignores Escape (and does not pass it down)', async () => {
      await render(tree());
      const lower = await ask('confirm', { ...warn, title: 'Lower' });
      await screen.findByText('Lower');
      const upper = await ask('alert', { variant: 'error', title: 'Upper', dismissible: false });
      await screen.findByText('Upper');
      await escape();
      expect(upper.settled).toEqual([]);
      expect(lower.settled).toEqual([]);
    });

    it('on the web the dialog is an overlay in the page, not a native modal', async () => {
      await render(tree());
      await ask('alert', { variant: 'info', title: 'Page overlay' });
      await screen.findByText('Page overlay');
      expect(screen.queryByTestId('toast-viewport-modal')).toBeNull();
      expect(screen.getByTestId('toast-viewport-root')).toBeTruthy();
    });

    it('remembers the element that had focus, to give it back', async () => {
      const opener = { id: 'cancel-button' };
      const realDocument = (globalThis as { document?: unknown }).document;
      const realHTMLElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;
      class FakeHTMLElement {}
      const focused = Object.assign(new FakeHTMLElement(), opener);
      (globalThis as { document?: unknown }).document = { activeElement: focused, body: {} };
      (globalThis as { HTMLElement?: unknown }).HTMLElement = FakeHTMLElement;
      try {
        await render(tree());
        const asked = await ask('confirm', warn);
        await screen.findByText('Discard changes?');
        // The opener is stored with the dialog; closing it must not touch anything else.
        await press('Keep editing');
        expect(asked.settled).toEqual([false]);
      } finally {
        (globalThis as { document?: unknown }).document = realDocument;
        (globalThis as { HTMLElement?: unknown }).HTMLElement = realHTMLElement;
      }
    });
  });
});

describe('lifecycle', () => {
  it('unmounting resolves every pending request "no" and leaves nothing waiting', async () => {
    const view = await render(tree());
    const a = await ask('confirm', { ...warn, title: 'A' });
    await screen.findByText('A');
    const b = await ask('confirm', { ...warn, title: 'B' });
    const c = await ask('alert', { variant: 'info', title: 'C' });
    await screen.findByText('C');
    await view.unmount();
    await flush();
    expect(a.settled).toEqual([false]);
    expect(b.settled).toEqual([false]);
    expect(c.settled).toEqual([undefined]);
  });

  it('does not update state after unmount (no warnings)', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const view = await render(tree());
    await ask('confirm', warn);
    await screen.findByText('Discard changes?');
    await view.unmount();
    await flush();
    expect(spy).not.toHaveBeenCalled();
  });

  it('signing out closes every dialog and answers "no"', async () => {
    const view = await render(tree());
    const a = await ask('confirm', { ...warn, title: 'A' });
    const b = await ask('alert', { variant: 'info', title: 'B' });
    await screen.findByText('B');
    mockAuth = { status: 'signedOut', user: null };
    await view.rerender(tree());
    await flush();
    expect(a.settled).toEqual([false]);
    expect(b.settled).toEqual([undefined]);
    expect(screen.queryByText('A')).toBeNull();
    expect(screen.queryByText('B')).toBeNull();
  });

  it('another user signing in closes the dialogs of the previous one', async () => {
    const view = await render(tree());
    const a = await ask('confirm', warn);
    await screen.findByText('Discard changes?');
    mockAuth = { status: 'signedIn', user: { id: 'user-b' } };
    await view.rerender(tree());
    await flush();
    expect(a.settled).toEqual([false]);
    expect(screen.queryByText('Discard changes?')).toBeNull();
  });

  it('a request from a closure of the previous session resolves "no" and shows nothing', async () => {
    const view = await render(tree());
    const stale = held.alerts!;
    mockAuth = { status: 'signedIn', user: { id: 'user-b' } };
    await view.rerender(tree());
    let result: boolean | undefined;
    await act(async () => {
      result = await stale.confirm(warn);
    });
    expect(result).toBe(false);
    expect(screen.queryByText('Discard changes?')).toBeNull();
    // The new session's own requests work.
    const fresh = await ask('confirm', { ...warn, title: 'Fresh' });
    await screen.findByText('Fresh');
    await press('Discard changes');
    expect(fresh.settled).toEqual([true]);
  });

  it('loading and unavailable (the same stored session) keep an open dialog', async () => {
    const view = await render(tree());
    const a = await ask('confirm', warn);
    await screen.findByText('Discard changes?');
    mockAuth = { status: 'unavailable', user: null };
    await view.rerender(tree());
    expect(screen.getByText('Discard changes?')).toBeTruthy();
    expect(a.settled).toEqual([]);
  });
});
