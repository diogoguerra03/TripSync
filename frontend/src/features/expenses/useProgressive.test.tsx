import { act, renderHook } from '@testing-library/react-native';

import { BATCH, useProgressive } from './useProgressive';

const turn = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(1);
  });

it('shows a batch, then the rest in turns, and starts over after being hidden', async () => {
  const { result, rerender } = await renderHook((total: number) => useProgressive(total), {
    initialProps: 100,
  });
  expect(result.current).toBe(BATCH);
  await turn();
  await turn();
  await turn();
  expect(result.current).toBe(100);

  await rerender(0);
  expect(result.current).toBe(0);
  await rerender(100);
  expect(result.current).toBe(BATCH);
});

it('shows a short list whole at once', async () => {
  const { result } = await renderHook(() => useProgressive(3));
  expect(result.current).toBe(3);
});
