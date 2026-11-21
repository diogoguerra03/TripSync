import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';

import { FeedbackProvider } from './feedback';
import { useToast } from './feedback/toastContext';

import { ModalSheet } from './ModalSheet';

jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'user-a' } }),
}));

const onClose = jest.fn();

function renderSheet(props: Partial<React.ComponentProps<typeof ModalSheet>> = {}) {
  return render(
    <ModalSheet
      title="New trip"
      subtitle="Where are you going, and when?"
      onClose={onClose}
      footer={<Text>footer content</Text>}
      {...props}
    >
      <Text>body content</Text>
    </ModalSheet>,
  );
}

beforeEach(() => onClose.mockClear());

describe('ModalSheet', () => {
  it('shows the title, subtitle, body, footer and a labelled Close button', async () => {
    await renderSheet();
    expect(screen.getByRole('header', { name: 'New trip' })).toBeTruthy();
    expect(screen.getByText('Where are you going, and when?')).toBeTruthy();
    expect(screen.getByText('body content')).toBeTruthy();
    expect(screen.getByText('footer content')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('is a modal dialog named by its title', async () => {
    await renderSheet();
    const dialog = screen.getByTestId('modal-dialog');
    expect(dialog.props.role).toBe('dialog');
    expect(dialog.props['aria-modal']).toBe(true);
    expect(dialog.props.accessibilityViewIsModal).toBe(true);
    const title = screen.getByRole('header', { name: 'New trip' });
    expect(title.props.id).toBeTruthy();
    expect(dialog.props['aria-labelledby']).toBe(title.props.id);
  });

  it('keeps the backdrop out of the accessibility tree and the tab order', async () => {
    await renderSheet();
    const backdrop = screen.getByTestId('modal-backdrop', { includeHiddenElements: true });
    expect(backdrop.props.accessible).toBe(false);
    expect(backdrop.props['aria-hidden']).toBe(true);
  });

  it('the Close button closes', async () => {
    await renderSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a press on the backdrop closes', async () => {
    await renderSheet();
    await fireEvent.press(screen.getByTestId('modal-backdrop', { includeHiddenElements: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a press that starts inside the card does not reach the backdrop', async () => {
    await renderSheet();
    // The backdrop sits behind the card as a sibling, so nothing inside the card can bubble to it.
    const backdrop = screen.getByTestId('modal-backdrop', { includeHiddenElements: true });
    const dialog = screen.getByTestId('modal-dialog');
    expect(backdrop.parent).toBe(dialog.parent?.parent);
    expect(dialog.parent?.parent?.children).toContain(backdrop);
    await fireEvent.press(screen.getByText('body content'));
    await fireEvent.press(screen.getByText('footer content'));
    await fireEvent.press(screen.getByRole('header', { name: 'New trip' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the backdrop does nothing when dismissOnBackdrop is off, the Close button still works', async () => {
    await renderSheet({ dismissOnBackdrop: false });
    await fireEvent.press(screen.getByTestId('modal-backdrop', { includeHiddenElements: true }));
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('nothing closes it while closeDisabled', async () => {
    await renderSheet({ closeDisabled: true });
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(close);
    await fireEvent.press(screen.getByTestId('modal-backdrop', { includeHiddenElements: true }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ModalSheet and toasts', () => {
  function Toaster() {
    const toast = useToast();
    return <Text onPress={() => toast.info('Over the sheet', { persistent: true })}>fire</Text>;
  }
  const withFeedback = () => (
    <FeedbackProvider>
      <Toaster />
      <ModalSheet title="New trip" onClose={onClose}>
        <Text>body content</Text>
      </ModalSheet>
    </FeedbackProvider>
  );

  it('native: a toast is drawn inside the sheet (the modal screen covers the app overlay), once', async () => {
    await render(withFeedback());
    expect(screen.getByTestId('toast-viewport-modal')).toBeTruthy();
    expect(screen.queryByTestId('toast-viewport-root')).toBeNull();
    await fireEvent.press(screen.getByText('fire'));
    expect(screen.getAllByText('Over the sheet')).toHaveLength(1);
  });

  it('works without a feedback provider, and the root overlay is back once the sheet closes', async () => {
    const view = await renderSheet();
    expect(screen.queryByTestId('toast-viewport-modal')).toBeNull();
    await view.unmount();
    const withProvider = await render(withFeedback());
    await withProvider.rerender(
      <FeedbackProvider>
        <Toaster />
      </FeedbackProvider>,
    );
    expect(screen.getByTestId('toast-viewport-root')).toBeTruthy();
  });

  describe('on the web the overlay of the page is used instead', () => {
    const original = Platform.OS;
    beforeEach(() => {
      Platform.OS = 'web';
    });
    afterEach(() => {
      Platform.OS = original;
    });
    it('does not mount a second viewport inside the sheet', async () => {
      await render(withFeedback());
      expect(screen.queryByTestId('toast-viewport-modal')).toBeNull();
      expect(screen.getByTestId('toast-viewport-root')).toBeTruthy();
    });
  });
});

describe('ModalSheet on the web', () => {
  const original = Platform.OS;
  const realWindow = (globalThis as { window?: unknown }).window;
  let target: EventTarget;

  beforeEach(() => {
    Platform.OS = 'web';
    target = new EventTarget();
    (globalThis as { window?: unknown }).window = target;
  });
  afterEach(async () => {
    // Unmount while the fake window is still there: the listener is removed from it.
    await cleanup();
    Platform.OS = original;
    (globalThis as { window?: unknown }).window = realWindow;
  });

  // The listener decides one tick after the key, once the controls inside have seen it.
  async function press(key: string, usedByAControl = false) {
    const event = new Event('keydown', { cancelable: true });
    Object.assign(event, { key });
    target.dispatchEvent(event);
    if (usedByAControl) event.preventDefault();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it('Escape closes', async () => {
    await renderSheet();
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('other keys do not, and neither does an Escape a control already used', async () => {
    await renderSheet();
    await press('Enter');
    await press('Escape', true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Escape does nothing while closeDisabled, and works again once it ends', async () => {
    const view = await renderSheet({ closeDisabled: true });
    await press('Escape');
    expect(onClose).not.toHaveBeenCalled();
    await view.rerender(
      <ModalSheet title="New trip" onClose={onClose}>
        <Text>body content</Text>
      </ModalSheet>,
    );
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('listens in the capture phase (text inputs stop the key from bubbling)', async () => {
    const add = jest.spyOn(target, 'addEventListener');
    await renderSheet();
    expect(add).toHaveBeenCalledWith('keydown', expect.any(Function), { capture: true });
  });

  it('ignores Escape that ends an IME composition', async () => {
    await renderSheet();
    const event = new Event('keydown', { cancelable: true });
    Object.assign(event, { key: 'Escape', isComposing: true });
    target.dispatchEvent(event);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stops listening when it is unmounted', async () => {
    const view = await renderSheet();
    await view.unmount();
    await press('Escape');
    expect(onClose).not.toHaveBeenCalled();
  });
});
