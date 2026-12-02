/** The cache edits, and the places elsewhere in the app that must keep the checklists right. */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { ChecklistDto } from '@/api/checklists';
import { ApiError } from '@/api/client';
import { removeMember, transferOwnership } from '@/api/collaboration';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { afterAccepted } from '@/features/invitations/invitationCache';
import { useRemoveMember } from '@/features/members/useRemoveMember';
import { useTransferOwnership } from '@/features/members/useTransferOwnership';
import { dropFromList } from '@/features/trips/tripCache';
import { useDeleteTrip } from '@/features/trips/useDeleteTrip';
import { useLeaveTrip } from '@/features/trips/useLeaveTrip';

import {
  addList,
  checklistKeys,
  orderItems,
  orderLists,
  putItem,
  renameList,
} from './checklistCache';
import { item } from './testServer';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'u1' } }),
}));
jest.mock('@/api/collaboration', () => ({
  removeMember: jest.fn(async () => undefined),
  transferOwnership: jest.fn(async () => undefined),
  leaveTrip: jest.fn(),
}));

const lists = (): ChecklistDto[] => [
  {
    id: 'a',
    title: 'A',
    version: 1,
    canDelete: true,
    items: [item('1', 'One', { version: 2 }), item('2', 'Two')],
  },
  { id: 'b', title: 'B', version: 0, canDelete: false, items: [] },
];

let client = createQueryClient();
const key = checklistKeys.trip('u1', 't1');
const data = () => client.getQueryData<ChecklistDto[]>(key);
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  client = createQueryClient();
  client.setQueryData(key, lists());
});
afterEach(() => clearQueryClient(client));

describe('answers applied to the cache', () => {
  it('an item answer older than what is cached changes nothing', () => {
    putItem(client, 'u1', 't1', 'a', item('1', 'Old', { version: 1 }));
    expect(data()![0].items[0].title).toBe('One');
    putItem(client, 'u1', 't1', 'a', item('1', 'New', { version: 3 }));
    expect(data()![0].items[0].title).toBe('New');
  });

  it('a rename takes the title and version only, keeping the items as they are now', () => {
    renameList(client, 'u1', 't1', { ...lists()[0], title: 'Renamed', version: 2, items: [] });
    expect(data()![0]).toMatchObject({ title: 'Renamed', version: 2 });
    expect(data()![0].items).toHaveLength(2);
    renameList(client, 'u1', 't1', { ...lists()[0], title: 'Stale', version: 1 });
    expect(data()![0].title).toBe('Renamed');
  });

  it('applies orders, keeping anything unnamed at the end', () => {
    orderLists(client, 'u1', 't1', ['b', 'a']);
    expect(data()!.map((l) => l.id)).toEqual(['b', 'a']);
    orderItems(client, 'u1', 't1', 'a', ['2']);
    expect(data()![1].items.map((i) => i.id)).toEqual(['2', '1']);
  });

  it('creates no entry for an account that has none', () => {
    addList(client, 'someone-else', 't1', lists()[0]);
    putItem(client, 'someone-else', 't1', 'a', item('9', 'Nine'));
    expect(client.getQueryData(checklistKeys.trip('someone-else', 't1'))).toBeUndefined();
  });
});

describe('forgetting a trip', () => {
  it('when it leaves the list (access lost)', () => {
    dropFromList(client, 'u1', 't1');
    expect(data()).toBeUndefined();
  });

  it('when it is joined again', () => {
    afterAccepted(client, 'u1', 'invitation', 't1');
    expect(data()).toBeUndefined();
  });

  it.each([
    ['left', useLeaveTrip],
    ['deleted', useDeleteTrip],
  ])('once the page of a trip that was %s is left', async (_name, hook) => {
    const { result } = await renderHook(() => hook('t1'), { wrapper });
    await act(async () => result.current.forget());
    expect(data()).toBeUndefined();
  });
});

describe('after a change of members', () => {
  const invalidated = () => client.getQueryState(key)?.isInvalidated;

  it('reads again once a member is removed: their items are unassigned', async () => {
    const { result } = await renderHook(() => useRemoveMember('t1'), { wrapper });
    await act(async () => {
      await result.current.remove('u2');
    });
    expect(removeMember).toHaveBeenCalled();
    expect(invalidated()).toBe(true);
  });

  it('reads again once ownership moves: who may delete changed', async () => {
    const { result } = await renderHook(() => useTransferOwnership('t1'), { wrapper });
    await act(async () => {
      await result.current.transfer('u2');
    });
    expect(transferOwnership).toHaveBeenCalled();
    expect(invalidated()).toBe(true);
  });

  it('a refused removal or transfer reads them again too: what was refused may mean the roles moved', async () => {
    (removeMember as jest.Mock).mockRejectedValueOnce(new ApiError('http', 400, 'x'));
    (transferOwnership as jest.Mock).mockRejectedValueOnce(new ApiError('http', 400, 'x'));
    const removal = await renderHook(() => useRemoveMember('t1'), { wrapper });
    const transfer = await renderHook(() => useTransferOwnership('t1'), { wrapper });
    await act(async () => {
      await removal.result.current.remove('u2');
      await transfer.result.current.transfer('u2');
    });
    expect(invalidated()).toBe(true);
  });

  /** A read that started before the change would bring the old state back: it is cancelled. */
  async function readOnItsWay(change: () => Promise<unknown>) {
    let answer!: (lists: ChecklistDto[]) => void;
    const reading = client
      .fetchQuery({
        queryKey: key,
        queryFn: () => new Promise<ChecklistDto[]>((resolve) => (answer = resolve)),
        staleTime: 0,
      })
      .catch(() => undefined);
    await act(change);
    answer([{ id: 'old', title: 'Old', version: 0, canDelete: true, items: [] }]);
    await reading;
    expect(data()?.map((l) => l.id)).not.toContain('old');
  }

  it('a removal cancels a read on its way, which may predate it', async () => {
    const { result } = await renderHook(() => useRemoveMember('t1'), { wrapper });
    await readOnItsWay(() => result.current.remove('u2'));
  });

  it('a transfer cancels a read on its way, which may predate it', async () => {
    const { result } = await renderHook(() => useTransferOwnership('t1'), { wrapper });
    await readOnItsWay(() => result.current.transfer('u2'));
  });
});
