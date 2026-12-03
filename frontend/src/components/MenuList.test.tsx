import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Modal, Platform } from 'react-native';

import { MenuList, type MenuOption } from './MenuList';

// React Native loads each part on first use, and `Modal` (the menu floats in one) takes seconds
// with a cold cache: load it here, so that it is not counted against the first test's time limit.
void Modal;

/**
 * The web behaviour of the menu: keys, the outside press and handing the focus back to the button.
 * There is no DOM here: the button is a stand-in and `document` a stub holding the listeners. Focus
 * moving between the options themselves (on open, arrows, Home, End) cannot be observed here and is
 * checked by hand.
 */

const os = Platform.OS;
let listeners: Record<string, (event: unknown) => void>;
let captured: Record<string, boolean | undefined>;
let focused: string[];
const removed: [string, boolean | undefined][] = [];

beforeEach(() => {
  Platform.OS = 'web';
  listeners = {};
  captured = {};
  focused = [];
  removed.length = 0;
  (globalThis as { document?: unknown }).document = {
    addEventListener: (type: string, listener: (event: unknown) => void, capture?: boolean) => {
      listeners[type] = listener;
      captured[type] = capture;
    },
    removeEventListener: (type: string, _listener: unknown, capture?: boolean) =>
      removed.push([type, capture]),
  };
});
afterEach(async () => {
  await cleanup();
  Platform.OS = os;
  delete (globalThis as { document?: unknown }).document;
});

const events: string[] = [];
const triggerTarget = {};
const trigger = {
  current: {
    focus: () => {
      focused.push('trigger');
      events.push('focus trigger');
    },
    contains: (node: unknown) => node === triggerTarget,
  },
};
const onClose = jest.fn();
const onSelect = jest.fn(() => events.push('select'));
const options = (checked: number): MenuOption[] =>
  ['One', 'Two', 'Three'].map((label, i) => ({
    key: label,
    label,
    checked: i === checked,
    onSelect,
  }));

const mount = () =>
  render(<MenuList label="Pick" options={options(1)} trigger={trigger} onClose={onClose} />);

const preventDefault = jest.fn();
const key = (label: string, name: string) =>
  fireEvent(screen.getByLabelText(label), 'keyDown', {
    nativeEvent: { key: name },
    preventDefault,
    stopPropagation: () => {},
  });

beforeEach(() => {
  jest.clearAllMocks();
  events.length = 0;
});

it('closes on a click outside, not on the pointer going down, and not on its own button', async () => {
  const view = await mount();
  expect(listeners.pointerdown).toBeUndefined();
  // In the capture phase: a button that stops the event cannot keep the menu open.
  expect(captured.click).toBe(true);
  listeners.click({ target: triggerTarget });
  expect(onClose).not.toHaveBeenCalled();
  listeners.click({ target: {} });
  expect(onClose).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(removed).toEqual([['click', true]]);
});

it('Escape and Tab close and give the focus back to the button', async () => {
  await mount();
  await key('Two', 'Escape');
  await key('Two', 'Tab');
  expect(onClose).toHaveBeenCalledTimes(2);
  expect(focused.filter((name) => name === 'trigger')).toHaveLength(2);
});

it('returns the focus before running the chosen action', async () => {
  await mount();
  await fireEvent.press(screen.getByLabelText('Three'));
  expect(events).toEqual(['focus trigger', 'select']);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('ignores other keys', async () => {
  await mount();
  await key('One', 'a');
  expect(onClose).not.toHaveBeenCalled();
  expect(preventDefault).not.toHaveBeenCalled();
});

it('takes the arrow, Home and End keys for itself', async () => {
  await mount();
  for (const name of ['ArrowDown', 'ArrowUp', 'Home', 'End']) await key('One', name);
  expect(preventDefault).toHaveBeenCalledTimes(4);
  expect(onClose).not.toHaveBeenCalled();
});
