import { act, renderHook } from '@testing-library/react-native';

import { BATCH, useProgressive } from './useProgressive';

// Faked, so that a turn happens only when asked for.
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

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

it('forgets what a filtered list no longer has, so unfiltering mounts in batches again', async () => {
  const { result, rerender } = await renderHook((total: number) => useProgressive(total), {
    initialProps: 200,
  });
  for (let i = 0; i < 5; i++) await turn();
  expect(result.current).toBe(200);

  await rerender(10);
  expect(result.current).toBe(10);
  await rerender(200);
  expect(result.current).toBe(BATCH);
});

// The ways the lists that share the hook use it.
describe('as the expense and settlement lists use it', () => {
  it('expenses: leaving the tab starts over, and a new expense is no reset', async () => {
    const { result, rerender } = await renderHook(
      ({ tab, n }: { tab: string; n: number }) => useProgressive(tab === 'expenses' ? n : 0),
      { initialProps: { tab: 'expenses', n: 120 } },
    );
    for (let i = 0; i < 4; i++) await turn();
    expect(result.current).toBe(120);

    await rerender({ tab: 'expenses', n: 121 });
    expect(result.current).toBe(120);
    await turn();
    expect(result.current).toBe(121);

    await rerender({ tab: 'balances', n: 121 });
    expect(result.current).toBe(0);
    await rerender({ tab: 'expenses', n: 121 });
    expect(result.current).toBe(BATCH);
  });

  it('settlements: paid down to a few and back up mounts in batches, not at once', async () => {
    const { result, rerender } = await renderHook((n: number) => useProgressive(n), {
      initialProps: 90,
    });
    for (let i = 0; i < 4; i++) await turn();
    expect(result.current).toBe(90);
    await rerender(3);
    expect(result.current).toBe(3);
    await rerender(90);
    expect(result.current).toBe(BATCH);
    for (let i = 0; i < 4; i++) await turn();
    expect(result.current).toBe(90);
  });
});
