/** The web marker storage on a real localStorage, and the notice that offers to check a marker. */
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

import { cancelCreation } from '@/api/finance';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { FeedbackProvider } from '@/components/feedback';
import { click, mount, unmount } from '@/test/dom';

import { markerStorage } from './markerStorage';
import { UncheckedNotice } from './UncheckedNotice';
import { useMarkers } from './useMarkers';

jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'u1' } }),
}));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/finance', () => ({
  ...jest.requireActual('@/api/finance'),
  cancelCreation: jest.fn(async () => 'CANCELLED'),
}));

const scope = { userId: 'u1', tripId: 't1', kind: 'expense' as const };
const keys = () => Object.keys(window.localStorage).sort();

let client = createQueryClient();
beforeEach(() => {
  client = createQueryClient();
  window.localStorage.clear();
  (cancelCreation as jest.Mock).mockClear();
});
afterEach(async () => {
  await unmount();
  clearQueryClient(client);
});

it('keeps one entry per operation, with its time and nothing else', async () => {
  await markerStorage.add(scope, { clientKey: 'b', createdAt: 2 });
  await markerStorage.add(scope, { clientKey: 'a', createdAt: 1 });
  await markerStorage.add({ ...scope, userId: 'u2' }, { clientKey: 'c', createdAt: 3 });

  expect(keys()).toEqual([
    'tripsync.pending.v1.u1.t1.expense.a',
    'tripsync.pending.v1.u1.t1.expense.b',
    'tripsync.pending.v1.u2.t1.expense.c',
  ]);
  expect(window.localStorage.getItem(keys()[0])).toBe('1');
  expect(await markerStorage.list(scope)).toEqual([
    { clientKey: 'a', createdAt: 1 },
    { clientKey: 'b', createdAt: 2 },
  ]);
});

it('rejects, rather than pretending, when nothing can be kept', async () => {
  const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('QuotaExceededError');
  });
  await expect(markerStorage.add(scope, { clientKey: 'a', createdAt: 1 })).rejects.toThrow();
  set.mockRestore();
});

function Notice() {
  const { orphans } = useMarkers('u1', 't1', 'expense');
  return <UncheckedNotice tripId="t1" kind="expense" orphans={orphans} />;
}
const text = () => document.body.textContent ?? '';
const flush = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
const show = async () => {
  await mount(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <Notice />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await flush();
};

it('appears for another tab’s marker, cancels nothing by itself, and goes once checked', async () => {
  await show();
  expect(text()).not.toMatch(/no known result/);

  // As another tab would: written directly, announced by the storage event.
  window.localStorage.setItem('tripsync.pending.v1.u1.t1.expense.k9', '1');
  await act(async () => {
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'tripsync.pending.v1.u1.t1.expense.k9' }),
    );
  });
  await flush();

  expect(text()).toMatch(/no known result.*permanently cancelled/);
  expect(cancelCreation).not.toHaveBeenCalled();

  await click(
    [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Check what happened'),
    )!,
  );
  await flush();

  expect(cancelCreation).toHaveBeenCalledWith('t1', 'expense', 'k9', 'u1');
  expect(keys()).toEqual([]);
  expect(text()).not.toMatch(/no known result/);
});
