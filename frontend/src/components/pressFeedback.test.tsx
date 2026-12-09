import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, StyleSheet } from 'react-native';

import { MIN_TOUCH, PRESS_IN_MS } from '@/theme';

import { Button } from './Button';
import { IconButton } from './IconButton';

afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
});

const size = (element: { props: Record<string, any> }) => StyleSheet.flatten(element.props.style);

describe('the touch target of a button', () => {
  it('is 44 px high whatever size is drawn in it', async () => {
    await render(
      <>
        <Button label="Default" />
        <Button label="Compact" size="compact" />
      </>,
    );
    for (const name of ['Default', 'Compact']) {
      const target = screen.getByRole('button', { name });
      expect(size(target).minHeight).toBeGreaterThanOrEqual(MIN_TOUCH);
      expect(size(target).minWidth).toBeGreaterThanOrEqual(MIN_TOUCH);
    }
  });

  it('draws a compact button lighter than the target around it', async () => {
    await render(<Button label="Compact" size="compact" />);
    const drawn = screen.getByText('Compact').parent!;
    expect(size(drawn).minHeight).toBe(32);
    expect(size(drawn).minHeight).toBeLessThan(MIN_TOUCH);
  });

  it('keeps an icon button 44 × 44, compact or not', async () => {
    await render(
      <>
        <IconButton icon="close" label="Plain" onPress={() => {}} />
        <IconButton icon="close" label="Small" size="compact" onPress={() => {}} />
      </>,
    );
    for (const name of ['Plain', 'Small']) {
      const target = screen.getByRole('button', { name });
      expect(size(target).width).toBe(MIN_TOUCH);
      expect(size(target).height).toBe(MIN_TOUCH);
    }
  });
});

describe('press feedback', () => {
  /** The animations started so far, as [toValue, duration]. */
  const started = (spy: jest.SpyInstance) =>
    spy.mock.calls.map(([, config]) => [config.toValue, config.duration]);

  beforeEach(() => {
    // The native driver is not available in the test renderer: what matters is what is asked of it.
    jest
      .spyOn(Animated, 'timing')
      .mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }) as never);
  });

  it('shrinks to 0.97 within 90 ms of the press and returns in 120 ms on release', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<Button label="Save" />);
    await act(async () => {});
    const button = screen.getByRole('button', { name: 'Save' });
    await fireEvent(button, 'pressIn');
    expect(started(timing)).toEqual([[0.97, PRESS_IN_MS]]);
    expect(PRESS_IN_MS).toBeLessThanOrEqual(90);
    await fireEvent(button, 'pressOut');
    expect(started(timing)).toEqual([
      [0.97, PRESS_IN_MS],
      [1, 120],
    ]);
  });

  it('does the same for an icon button', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<IconButton icon="close" label="Close" onPress={() => {}} />);
    await act(async () => {});
    await fireEvent(screen.getByRole('button', { name: 'Close' }), 'pressIn');
    expect(started(timing)).toEqual([[0.97, PRESS_IN_MS]]);
  });

  it('never scales a control when motion is reduced', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<Button label="Close" />);
    await act(async () => {});
    const button = screen.getByRole('button', { name: 'Close' });
    await fireEvent(button, 'pressIn');
    await fireEvent(button, 'pressOut');
    expect(timing).not.toHaveBeenCalled();
  });

  it('does nothing to a control that cannot be used', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<Button label="Save" disabled />);
    await act(async () => {});
    await fireEvent(screen.getByRole('button', { name: 'Save' }), 'pressIn');
    expect(timing).not.toHaveBeenCalled();
  });
});
