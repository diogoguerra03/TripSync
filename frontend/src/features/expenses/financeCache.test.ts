import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { dropFromList } from '@/features/trips/tripCache';

import {
  financeKeys,
  readPending,
  refreshFinance,
  writePending,
  type PendingCreation,
} from './financeCache';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const pending = { input: { clientKey: 'k' }, state: 'unknown' } as unknown as PendingCreation;

it('keeps an unsettled submission per account and trip, and forgets it with the session', () => {
  const client = createQueryClient();
  writePending(client, 'u1', 't1', pending);

  expect(readPending(client, 'u1', 't1')).toBe(pending);
  expect(readPending(client, 'u2', 't1')).toBeNull();
  expect(readPending(client, 'u1', 't2')).toBeNull();
  // Not collected after the usual five minutes.
  expect(
    client.getQueryCache().find({ queryKey: financeKeys.pending('u1', 't1') })?.options.gcTime,
  ).toBe(Infinity);

  clearQueryClient(client);
  expect(readPending(client, 'u1', 't1')).toBeNull();
});

it('drops a trip’s figures with the trip, but not what is still unsettled', () => {
  const client = createQueryClient();
  for (const trip of ['t1', 't2']) {
    client.setQueryData(financeKeys.trip('u1', trip), { expenses: [] });
    writePending(client, 'u1', trip, pending);
  }

  // What every loss of access goes through.
  dropFromList(client, 'u1', 't1');

  expect(client.getQueryData(financeKeys.trip('u1', 't1'))).toBeUndefined();
  // Access may come back; losing it says nothing about what was sent.
  expect(readPending(client, 'u1', 't1')).toBe(pending);
  expect(client.getQueryData(financeKeys.trip('u1', 't2'))).toBeDefined();
  expect(readPending(client, 'u1', 't2')).toBe(pending);
  clearQueryClient(client);
});

it('marks the money stale after a change, without making an entry that was not there', async () => {
  const client = createQueryClient();
  client.setQueryData(financeKeys.trip('u1', 't1'), { expenses: [] });

  await refreshFinance(client, 'u1', 't1');
  await refreshFinance(client, 'u1', 't2');

  expect(client.getQueryState(financeKeys.trip('u1', 't1'))?.isInvalidated).toBe(true);
  expect(client.getQueryState(financeKeys.trip('u1', 't2'))).toBeUndefined();
  clearQueryClient(client);
});
