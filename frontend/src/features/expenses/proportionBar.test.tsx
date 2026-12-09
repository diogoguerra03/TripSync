import { act, cleanup, render } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';

import { duration } from '@/theme';

import { ProportionBar } from './ProportionBar';

afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
});

const started = (spy: jest.SpyInstance) =>
  spy.mock.calls.map(([, config]) => [config.toValue, config.duration]);

function watch(reduced: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
  return jest
    .spyOn(Animated, 'timing')
    .mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }) as never);
}

/** The frame after the first drawing, which is when an animation may start. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });

describe('an animated proportion bar', () => {
  it('does not animate its first drawing, nor a ratio that has not changed', async () => {
    const timing = watch(false);
    const view = await render(<ProportionBar animated ratio={0.25} />);
    await settle();
    await view.rerender(<ProportionBar animated ratio={0.25} />);
    expect(timing).not.toHaveBeenCalled();
  });

  it('eases to a new ratio in the normal duration', async () => {
    const timing = watch(false);
    const view = await render(<ProportionBar animated ratio={0.25} />);
    await settle();
    await view.rerender(<ProportionBar animated ratio={0.5} />);
    expect(started(timing)).toEqual([[0.5, duration.normal]]);
  });

  it('jumps, with no animation at all, when motion is reduced', async () => {
    const timing = watch(true);
    const view = await render(<ProportionBar animated ratio={0.25} />);
    await settle();
    await view.rerender(<ProportionBar animated ratio={0.5} />);
    expect(timing).not.toHaveBeenCalled();
  });

  it('is not animated unless asked to be', async () => {
    const timing = watch(false);
    const view = await render(<ProportionBar ratio={0.25} />);
    await settle();
    await view.rerender(<ProportionBar ratio={0.5} />);
    expect(timing).not.toHaveBeenCalled();
  });
});
