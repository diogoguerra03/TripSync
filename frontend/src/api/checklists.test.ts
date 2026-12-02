import { supabase } from '@/lib/supabase';

import {
  addItem,
  CHECKLIST_WRITE_DEADLINE_MS,
  createChecklist,
  deleteChecklist,
  deleteItem,
  listChecklists,
  renameChecklist,
  reorderChecklists,
  reorderItems,
  setItemCompletion,
  updateItem,
  type ChecklistDto,
} from './checklists';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const item = {
  id: 'i1',
  title: 'Passport',
  assigneeUserId: null,
  completed: false,
  completedAt: null,
  version: 2,
};
const list: ChecklistDto = {
  id: 'l1',
  title: 'Packing',
  version: 1,
  canDelete: false,
  items: [item],
};

const fetchMock = jest.fn();
const answer = (status: number, body?: unknown) =>
  fetchMock.mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({
    data: { session: { access_token: 'token', user: { id: 'user-1' } } },
    error: null,
  });
});

const sent = () => {
  const [url, init] = fetchMock.mock.calls[0];
  return {
    path: String(url).replace(/^.*\/api\/v1/, ''),
    method: init.method ?? 'GET',
    body: init.body === undefined ? undefined : JSON.parse(init.body),
  };
};

const BASE = '/trips/t1/checklists';

it('reads the checklists', async () => {
  answer(200, { items: [list] });
  await expect(listChecklists('t1')).resolves.toEqual([list]);
  expect(sent()).toEqual({ path: BASE, method: 'GET', body: undefined });
});

it.each([
  [
    'create',
    () => createChecklist('t1', { title: 'P', items: [{ title: 'a' }] }, 'user-1'),
    201,
    list,
    { path: BASE, method: 'POST', body: { title: 'P', items: [{ title: 'a' }] } },
  ],
  [
    'rename',
    () => renameChecklist('t1', 'l1', { version: 1, title: 'N' }, 'user-1'),
    200,
    list,
    { path: `${BASE}/l1`, method: 'PATCH', body: { version: 1, title: 'N' } },
  ],
  [
    'delete',
    () => deleteChecklist('t1', 'l1', 'user-1'),
    204,
    undefined,
    { path: `${BASE}/l1`, method: 'DELETE', body: undefined },
  ],
  [
    'order checklists',
    () => reorderChecklists('t1', ['b', 'a'], 'user-1'),
    204,
    undefined,
    { path: `${BASE}/order`, method: 'PUT', body: { checklistIds: ['b', 'a'] } },
  ],
  [
    'add item',
    () => addItem('t1', 'l1', { title: 'a' }, 'user-1'),
    201,
    item,
    { path: `${BASE}/l1/items`, method: 'POST', body: { title: 'a' } },
  ],
  [
    'unassign',
    () => updateItem('t1', 'l1', 'i1', { version: 2, assigneeUserId: null }, 'user-1'),
    200,
    item,
    { path: `${BASE}/l1/items/i1`, method: 'PATCH', body: { version: 2, assigneeUserId: null } },
  ],
  [
    'complete',
    () => setItemCompletion('t1', 'l1', 'i1', false, 'user-1'),
    200,
    item,
    { path: `${BASE}/l1/items/i1/completion`, method: 'PUT', body: { completed: false } },
  ],
  [
    'delete item',
    () => deleteItem('t1', 'l1', 'i1', 'user-1'),
    204,
    undefined,
    { path: `${BASE}/l1/items/i1`, method: 'DELETE', body: undefined },
  ],
  [
    'order items',
    () => reorderItems('t1', 'l1', ['i1'], 'user-1'),
    204,
    undefined,
    { path: `${BASE}/l1/items/order`, method: 'PUT', body: { itemIds: ['i1'] } },
  ],
])('sends %s as the backend expects', async (_name, call, status, body, expected) => {
  answer(status, body);
  await call();
  expect(sent()).toEqual(expected);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([
  ['no items array', {}],
  ['a checklist without canDelete', { items: [{ ...list, canDelete: undefined }] }],
  ['a checklist without items', { items: [{ ...list, items: null }] }],
  ['an item without a version', { items: [{ ...list, items: [{ ...item, version: '2' }] }] }],
  ['an item without the assignee key', { items: [{ ...list, items: [{ id: 'i' }] }] }],
])('treats %s as unreadable', async (_name, body) => {
  answer(200, body);
  await expect(listChecklists('t1')).rejects.toMatchObject({ kind: 'invalid_response' });
});

it('treats an unreadable answer to a write as unreadable, so as unclear', async () => {
  answer(201, { id: 'x' });
  await expect(addItem('t1', 'l1', { title: 'a' }, 'user-1')).rejects.toMatchObject({
    kind: 'invalid_response',
  });
});

it('sends nothing for another account', async () => {
  await expect(deleteChecklist('t1', 'l1', 'user-2')).rejects.toMatchObject({
    kind: 'session_changed',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('never retries a write that got no answer', async () => {
  fetchMock.mockRejectedValue(new TypeError('offline'));
  await expect(addItem('t1', 'l1', { title: 'a' }, 'user-1')).rejects.toMatchObject({
    kind: 'network',
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('gives up on a write after its deadline', async () => {
  jest.useFakeTimers();
  try {
    (supabase.auth.getSession as jest.Mock).mockReturnValue(new Promise(() => {}));
    const result = expect(deleteItem('t1', 'l1', 'i1', 'user-1')).rejects.toMatchObject({
      kind: 'timeout',
    });
    await jest.advanceTimersByTimeAsync(CHECKLIST_WRITE_DEADLINE_MS);
    await result;
  } finally {
    jest.useRealTimers();
  }
});

it('carries the code of a refusal', async () => {
  answer(409, { code: 'checklist_changed', detail: 'This checklist was changed.' });
  await expect(
    renameChecklist('t1', 'l1', { version: 0, title: 'x' }, 'user-1'),
  ).rejects.toMatchObject({ status: 409, code: 'checklist_changed' });
});
