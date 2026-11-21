import { act, renderHook } from '@testing-library/react-native';
import { Keyboard, Platform } from 'react-native';

import { useKeyboardVisible } from './useKeyboardVisible';

describe('useKeyboardVisible', () => {
  const original = Platform.OS;
  afterEach(() => {
    Platform.OS = original;
    jest.restoreAllMocks();
  });

  it('follows the Android keyboardDid* events and unsubscribes', async () => {
    Platform.OS = 'android';
    const handlers: Record<string, () => void> = {};
    const remove = jest.fn();
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: () => void) => {
      handlers[name] = fn;
      return { remove };
    }) as never);

    const { result, unmount } = await renderHook(() => useKeyboardVisible());
    expect(result.current).toBe(false);
    await act(async () => handlers.keyboardDidShow());
    expect(result.current).toBe(true);
    await act(async () => handlers.keyboardDidHide());
    expect(result.current).toBe(false);
    await unmount();
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('never subscribes on web', async () => {
    Platform.OS = 'web';
    const add = jest.spyOn(Keyboard, 'addListener');
    const { result } = await renderHook(() => useKeyboardVisible());
    expect(result.current).toBe(false);
    expect(add).not.toHaveBeenCalled();
  });
});
