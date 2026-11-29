import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { removeMember } from '@/api/collaboration';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { financeKeys } from '@/features/expenses/financeCache';

import { useRemoveMember, type RemoveOutcome } from './useRemoveMember';

let mockUserId = 'user-1';
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: mockUserId } }),
}));
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/collaboration', () => ({ removeMember: jest.fn() }));

const client = createQueryClient({ retryDelay: 0 });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
afterAll(() => clearQueryClient(client));

it('an answer for a previous account is reported as ignored and does not block the next one', async () => {
  let finish!: () => void;
  (removeMember as jest.Mock).mockImplementationOnce(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  const view = await renderHook(() => useRemoveMember('t1'), { wrapper });
  let first!: Promise<RemoveOutcome>;
  await act(async () => {
    first = view.result.current.remove('m1');
  });
  expect(view.result.current.removing).toBe('m1');

  mockUserId = 'user-2';
  await view.rerender(undefined);
  expect(view.result.current.removing).toBeNull();

  (removeMember as jest.Mock).mockResolvedValueOnce(undefined);
  let second!: RemoveOutcome;
  await act(async () => {
    second = await view.result.current.remove('m2');
  });
  expect(second).toEqual({ kind: 'removed' });

  await act(async () => finish());
  await expect(first).resolves.toEqual({ kind: 'ignored' });
});

it('has the money read again: who is a former member changed', async () => {
  mockUserId = 'user-1';
  const key = financeKeys.trip('user-1', 't1');
  client.setQueryData(key, { expenses: [] });
  (removeMember as jest.Mock).mockResolvedValueOnce(undefined);
  const view = await renderHook(() => useRemoveMember('t1'), { wrapper });

  await act(async () => {
    await view.result.current.remove('m1');
  });

  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});
