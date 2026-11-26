import { cleanup, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { useWebBusy } from './useWebBusy';

const os = Platform.OS;
const setAttribute = jest.fn();
const removeAttribute = jest.fn();
const ref = { current: { setAttribute, removeAttribute } };

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'web';
});
afterEach(async () => {
  await cleanup();
  Platform.OS = os;
});

const mount = (busy: boolean, disabled = false) =>
  renderHook((props: { busy: boolean }) => useWebBusy(ref, props.busy, disabled), {
    initialProps: { busy },
  });

it('marks a busy button as unavailable, and takes the mark off when it is free', async () => {
  const { rerender } = await mount(false);
  expect(setAttribute).not.toHaveBeenCalled();
  await rerender({ busy: true });
  expect(setAttribute).toHaveBeenCalledWith('aria-disabled', 'true');
  expect(removeAttribute).not.toHaveBeenCalled();
  await rerender({ busy: false });
  expect(removeAttribute).toHaveBeenCalledWith('aria-disabled');
});

it('keeps the mark when the busy button becomes disabled', async () => {
  const node = { setAttribute, removeAttribute, hasAttribute: () => true };
  const { unmount } = await renderHook(() => useWebBusy({ current: node }, true, false));
  await unmount();
  expect(removeAttribute).not.toHaveBeenCalled();
});

it('leaves a disabled button to its own attribute', async () => {
  await mount(true, true);
  expect(setAttribute).not.toHaveBeenCalled();
});

it('does nothing off the web', async () => {
  Platform.OS = os;
  await mount(true);
  expect(setAttribute).not.toHaveBeenCalled();
});
