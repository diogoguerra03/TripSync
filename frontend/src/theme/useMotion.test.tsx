import { act, cleanup, renderHook } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { useMotion, useMotionReady } from './useMotion';

afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
});

function reduceMotion(enabled: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(enabled);
}

describe('useMotion', () => {
  it('passes durations, distances and scales through when motion is welcome', async () => {
    reduceMotion(false);
    const { result } = await renderHook(() => useMotion());
    expect(result.current.reduced).toBe(false);
    expect(result.current.ms(200)).toBe(200);
    expect(result.current.distance()).toBe(12);
    expect(result.current.scale()).toBe(0.97);
  });

  it('turns every duration to 0 and drops translation and scale when motion is reduced', async () => {
    reduceMotion(true);
    const { result } = await renderHook(() => useMotion());
    await act(async () => {});
    expect(result.current.reduced).toBe(true);
    expect(result.current.ms(200)).toBe(0);
    expect(result.current.distance(40)).toBe(0);
    expect(result.current.scale(0.5)).toBe(1);
  });
});

describe('useMotionReady', () => {
  it('is false for the first committed frame and true after it', async () => {
    jest.useFakeTimers();
    try {
      const { result } = await renderHook(() => useMotionReady());
      expect(result.current).toBe(false);
      await act(async () => {
        jest.advanceTimersByTime(50);
      });
      expect(result.current).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});
