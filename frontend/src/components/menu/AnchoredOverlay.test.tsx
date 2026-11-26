import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, Text, useWindowDimensions } from 'react-native';

// eslint-disable-next-line import/no-duplicates
import { AnchoredOverlay, DISMISS_FALLBACK_MS } from './AnchoredOverlay';
// The lint resolver reads './AnchoredOverlay' as the web file too; Jest does not.
// eslint-disable-next-line import/no-duplicates
import { AnchoredOverlay as WebOverlay } from './AnchoredOverlay.web';
import { MENU_GAP } from './placeMenu';

/**
 * The two overlays, with a stand-in trigger that reports where it is. What is checked is where the
 * box is told to go and when it closes; how it really looks needs a browser and devices.
 */

// The web overlay's portal: here its content is simply rendered where it is.
jest.mock('react-dom', () => ({ createPortal: (children: unknown) => children }));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

let rect = { x: 40, y: 100, width: 90, height: 24 };
const anchor = {
  current: {
    measureInWindow: (done: (x: number, y: number, w: number, h: number) => void) =>
      done(rect.x, rect.y, rect.width, rect.height),
  },
};
const onClose = jest.fn();
const after = jest.fn();
let dismiss: (after?: () => void) => void;
const content = (close: typeof dismiss) => {
  dismiss = close;
  return <Text>menu content</Text>;
};

const os = Platform.OS;
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  rect = { x: 40, y: 100, width: 90, height: 24 };
});
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  Platform.OS = os;
});

/** The style of the floating box: the nearest ancestor of the content that has a `left`. */
function boxStyle() {
  let node = screen.getByText('menu content').parent;
  while (node) {
    const style = StyleSheet.flatten(node.props.style) as Record<string, unknown> | undefined;
    if (style && typeof style.left === 'number') return style;
    node = node.parent;
  }
  throw new Error('no positioned box');
}

const native = () =>
  render(
    <AnchoredOverlay anchor={anchor} align="start" estimatedHeight={150} onClose={onClose}>
      {content}
    </AnchoredOverlay>,
  );

describe('native overlay', () => {
  it('puts the menu right below its trigger, left edges aligned, in a Modal', async () => {
    await native();
    expect(boxStyle()).toMatchObject({ left: 40, top: 124 + MENU_GAP, position: 'absolute' });
    expect(screen.getByTestId('menu-modal').props.transparent).toBe(true);
  });

  it('moves it above once its real height does not fit below', async () => {
    let height = 0;
    function Height() {
      height = useWindowDimensions().height;
      return null;
    }
    await render(<Height />);
    await cleanup();
    rect = { x: 40, y: height - 250, width: 90, height: 24 };
    await native();
    expect(boxStyle().top).toBe(rect.y + 24 + MENU_GAP);
    // It turns out taller than estimated (large text).
    await fireEvent(screen.getByText('menu content').parent!, 'layout', {
      nativeEvent: { layout: { height: 298 } },
    });
    expect(boxStyle().top).toBe(rect.y - MENU_GAP - 300);
  });

  it('closes on a press outside and on Android Back', async () => {
    await native();
    await fireEvent.press(screen.getByTestId('menu-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
    await fireEvent(screen.getByTestId('menu-modal'), 'requestClose');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes when its trigger is no longer in the window', async () => {
    rect = { x: 40, y: -100, width: 90, height: 24 };
    await native();
    expect(onClose).toHaveBeenCalled();
  });

  it('on iOS opens a dialog or screen only after the Modal has gone, once', async () => {
    Platform.OS = 'ios';
    await native();
    await act(async () => {
      dismiss(after);
      dismiss(after);
    });
    expect(after).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(DISMISS_FALLBACK_MS));
    expect(after).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('on iOS runs it as soon as the Modal reports it has gone, and not again later', async () => {
    Platform.OS = 'ios';
    await native();
    const { onDismiss } = screen.getByTestId('menu-modal').props;
    await act(async () => dismiss(after));
    expect(after).not.toHaveBeenCalled();
    await act(async () => onDismiss());
    expect(after).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(DISMISS_FALLBACK_MS));
    expect(after).toHaveBeenCalledTimes(1);
  });

  it('on Android runs it at once', async () => {
    Platform.OS = 'android';
    await native();
    await act(async () => dismiss(after));
    expect(after).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('web overlay', () => {
  const listeners = new Map<string, () => void>();
  const removed: string[] = [];
  const globals = globalThis as unknown as Record<string, unknown>;
  const window_ = window as unknown as Record<string, unknown>;
  const saved = { add: window_.addEventListener, remove: window_.removeEventListener };

  beforeEach(() => {
    Platform.OS = 'web';
    listeners.clear();
    removed.length = 0;
    globals.document = { body: {} };
    window_.addEventListener = (type: string, listener: () => void) =>
      listeners.set(type, listener);
    window_.removeEventListener = (type: string) => removed.push(type);
  });
  afterEach(async () => {
    await cleanup();
    delete globals.document;
    window_.addEventListener = saved.add;
    window_.removeEventListener = saved.remove;
  });

  const web = () =>
    render(
      <WebOverlay anchor={anchor} align="end" estimatedHeight={150} onClose={onClose}>
        {content}
      </WebOverlay>,
    );

  it('is fixed to the window, right edges aligned, with no backdrop over the page', async () => {
    rect = { x: 500, y: 100, width: 44, height: 44 };
    await web();
    expect(boxStyle()).toMatchObject({ left: 544 - 208, top: 144 + MENU_GAP, position: 'fixed' });
    expect(screen.queryByTestId('menu-backdrop')).toBeNull();
    expect(screen.queryByTestId('menu-modal')).toBeNull();
  });

  it('follows its trigger on scroll and resize, and closes when it leaves the window', async () => {
    await web();
    rect = { ...rect, y: 60 };
    await act(async () => listeners.get('scroll')!());
    expect(boxStyle().top).toBe(84 + MENU_GAP);
    rect = { ...rect, x: 12 };
    await act(async () => listeners.get('resize')!());
    expect(boxStyle().left).toBe(8);
    expect(onClose).not.toHaveBeenCalled();
    rect = { ...rect, y: -200 };
    await act(async () => listeners.get('scroll')!());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stops listening when it closes', async () => {
    const view = await web();
    await view.unmount();
    expect(removed.sort()).toEqual(['resize', 'scroll']);
  });
});
