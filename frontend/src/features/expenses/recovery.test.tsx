/**
 * The write rules for creations of unknown outcome, and the device markers, without screens: the real
 * hook, caches and marker storage (native: the in-memory keychain of the test setup).
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import type { ReactNode } from 'react';

import { ApiError } from '@/api/client';
import { cancelCreation, createExpense, createSettlement } from '@/api/finance';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';

import { readPending } from './financeCache';
import { markerStorage } from './markerStorage';
import { refusal } from './testServer';
import { expense, settlement } from './testFixtures';
import { useFinanceWrites } from './useFinanceWrites';

let mockUserId = 'u1';
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: mockUserId } }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/finance', () => ({
  ...jest.requireActual('@/api/finance'),
  cancelCreation: jest.fn(),
  createExpense: jest.fn(),
  createSettlement: jest.fn(),
}));

const post = createExpense as jest.Mock;
const pay = createSettlement as jest.Mock;
const cancel = cancelCreation as jest.Mock;

const scope = { userId: 'u1', tripId: 't1', kind: 'expense' as const };
const input = {
  clientKey: 'k1',
  currency: 'EUR' as const,
  description: 'Secret dinner',
  category: 'OTHER' as const,
  amountMinor: 4321,
  date: '2099-03-13',
  payerParticipantId: 'p',
  splitMethod: 'EQUAL' as const,
  shares: [{ participantId: 'p' }],
  notes: 'private',
};
const network = () => new ApiError('network', 0, 'x');
const tripGone = () => new ApiError('http', 404, 'x', { detail: 'Trip not found.' });

let client = createQueryClient();
beforeEach(() => {
  client = createQueryClient();
  mockUserId = 'u1';
  [post, pay, cancel].forEach((m) => m.mockReset());
  post.mockResolvedValue(expense());
  pay.mockResolvedValue(settlement());
  cancel.mockResolvedValue('CANCELLED');
});
afterEach(() => clearQueryClient(client));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const writes = async () => (await renderHook(() => useFinanceWrites('t1'), { wrapper })).result;
const run = async <T,>(work: () => Promise<T>): Promise<T> => {
  let value!: T;
  await act(async () => {
    value = await work();
  });
  return value;
};
const marks = async (of: Parameters<typeof markerStorage.list>[0] = scope) =>
  (await markerStorage.list(of)).map((m) => m.clientKey);
const pending = () => readPending(client, 'u1', 't1');

/** A first send with no answer: the usual start. */
async function unanswered(hook: Awaited<ReturnType<typeof writes>>) {
  post.mockRejectedValueOnce(network());
  await run(() => hook.current.create(input));
}

it('notes the operation before sending, with nothing of the request, and forgets it on success', async () => {
  let during: string[] = [];
  let stored: [string, string][] = [];
  post.mockImplementation(async () => {
    during = await marks();
    stored = [...(globalThis as any).mockSecureStore.entries()];
    return expense();
  });
  const hook = await writes();

  expect(await run(() => hook.current.create(input))).toEqual({
    kind: 'created',
    changedSince: false,
  });

  expect(during).toEqual(['k1']);
  // The scope in the name; the key and a time in the value; nothing else anywhere.
  expect(stored).toEqual([
    ['tripsync.pending.v1.u1.t1.expense', expect.stringMatching(/^\[.*\]$/)],
  ]);
  expect(JSON.parse(stored[0][1])).toEqual([{ clientKey: 'k1', createdAt: expect.any(Number) }]);
  expect(await marks()).toEqual([]);
  expect(pending()).toBeNull();
});

it('keeps both after no answer, and after signing out keeps the marker for that account alone', async () => {
  const hook = await writes();
  await unanswered(hook);
  expect(pending()).toMatchObject({ state: 'unknown', stored: true });
  expect(await marks()).toEqual(['k1']);

  clearQueryClient(client);

  expect(await marks()).toEqual(['k1']);
  expect(await marks({ ...scope, userId: 'u2' })).toEqual([]);
  expect(await marks({ ...scope, tripId: 't2' })).toEqual([]);
  expect(await marks({ ...scope, kind: 'settlement' })).toEqual([]);
});

it('sends no replacement while a marker of that kind is unresolved; the other kind is free', async () => {
  await markerStorage.add(scope, { clientKey: 'earlier', createdAt: 1 });
  const hook = await writes();

  expect(await run(() => hook.current.create(input))).toEqual({ kind: 'blocked' });
  expect(post).not.toHaveBeenCalled();
  expect(pending()).toBeNull();
  expect(await marks()).toEqual(['earlier']);

  const payment = {
    clientKey: 's',
    currency: 'EUR' as const,
    fromParticipantId: 'a',
    toParticipantId: 'b',
    amountMinor: 1,
    date: '2099-03-13',
    note: null,
  };
  expect((await run(() => hook.current.pay(payment))).kind).toBe('created');
});

it('says so when no note can be kept, and still sends', async () => {
  const broken = jest.spyOn(SecureStore, 'setItemAsync').mockRejectedValue(new Error('full'));
  const hook = await writes();
  await unanswered(hook);

  expect(post).toHaveBeenCalledTimes(1);
  expect(pending()).toMatchObject({ state: 'unknown', stored: false });
  broken.mockRestore();
});

it.each([
  ['a validation refusal', refusal(400)],
  ['a permission refusal', refusal(403)],
  ['a coded conflict', refusal(409, 'currency_changed')],
])('takes %s of a first send as final', async (_name, error) => {
  post.mockRejectedValueOnce(error);
  const hook = await writes();

  expect(await run(() => hook.current.create(input))).toEqual({ kind: 'failed', error });
  expect(cancel).not.toHaveBeenCalled();
  expect(await marks()).toEqual([]);
});

it.each([
  ['a rate limit', refusal(429)],
  ['a proxy refusing the size', refusal(413)],
  ['an uncoded conflict', refusal(409)],
  ['an expired session', new ApiError('session_expired', 401, 'x')],
  ['a server error', refusal(503)],
])('takes %s for no proof, first or resent, and cancels nothing', async (_name, error) => {
  post.mockRejectedValue(error);
  const hook = await writes();

  expect((await run(() => hook.current.create(input))).kind).toBe('unknown');
  expect((await run(() => hook.current.create(input))).kind).toBe('unknown');
  expect(cancel).not.toHaveBeenCalled();
  expect(await marks()).toEqual(['k1']);
});

it.each([
  ['CANCELLED', 'failed'],
  ['RECORDED', 'created'],
  ['DELETED', 'gone'],
] as const)('cancels after a refused resend, which answers %s', async (answer, kind) => {
  const hook = await writes();
  await unanswered(hook);
  post.mockRejectedValueOnce(refusal(409, 'participant_not_eligible'));
  cancel.mockResolvedValueOnce(answer);

  expect((await run(() => hook.current.create(input))).kind).toBe(kind);
  expect(cancel).toHaveBeenCalledWith('t1', 'expense', 'k1', 'u1');
  expect(await marks()).toEqual([]);
  expect(pending()).toBeNull();
});

it('treats a similar-payment answer to a resend as nothing proven until cancelled', async () => {
  const payment = {
    clientKey: 's1',
    currency: 'EUR' as const,
    fromParticipantId: 'a',
    toParticipantId: 'b',
    amountMinor: 1,
    date: '2099-03-13',
    note: null,
  };
  pay.mockRejectedValueOnce(network()).mockRejectedValueOnce(refusal(409, 'similar_settlement'));
  cancel.mockResolvedValueOnce('RECORDED');
  const hook = await writes();
  await run(() => hook.current.pay(payment));

  expect((await run(() => hook.current.pay(payment))).kind).toBe('created');
  expect(cancel).toHaveBeenCalledWith('t1', 'settlement', 's1', 'u1');
});

it.each([
  ['no answer', network(), { kind: 'unknown' }],
  [
    'the capacity refusal',
    refusal(409, 'cancellation_limit_reached'),
    { kind: 'unknown', full: true },
  ],
])('stays unresolved when the cancellation gets %s', async (_name, error, outcome) => {
  const hook = await writes();
  await unanswered(hook);
  post.mockRejectedValueOnce(refusal(409, 'currency_changed'));
  cancel.mockRejectedValueOnce(error);

  expect(await run(() => hook.current.create(input))).toEqual(outcome);
  expect(await marks()).toEqual(['k1']);
  expect(pending()?.state).toBe('unknown');
});

it('keeps the operation through lost access, from the send and from the cancellation', async () => {
  const hook = await writes();
  post.mockRejectedValueOnce(tripGone());
  expect((await run(() => hook.current.create(input))).kind).toBe('unavailable');
  expect(await marks()).toEqual(['k1']);

  // Rejoined: the resend is refused, and cancelling finds the access gone again.
  post.mockRejectedValueOnce(refusal(403));
  cancel.mockRejectedValueOnce(tripGone());
  expect((await run(() => hook.current.create(input))).kind).toBe('unavailable');
  expect(await marks()).toEqual(['k1']);
  expect(pending()?.state).toBe('unknown');
});

it('ends on the answer that the key was cancelled elsewhere', async () => {
  const hook = await writes();
  await unanswered(hook);
  post.mockRejectedValueOnce(refusal(409, 'creation_cancelled'));

  expect((await run(() => hook.current.create(input))).kind).toBe('failed');
  expect(cancel).not.toHaveBeenCalled();
  expect(await marks()).toEqual([]);
});

it.each([
  ['RECORDED', 'recorded'],
  ['DELETED', 'deleted'],
  ['CANCELLED', 'cancelled'],
] as const)('checks a marker when asked: %s', async (answer, kind) => {
  await markerStorage.add(scope, { clientKey: 'old', createdAt: 1 });
  await markerStorage.add(scope, { clientKey: 'newer', createdAt: 2 });
  cancel.mockResolvedValue(answer);
  const hook = await writes();

  expect(await run(() => hook.current.check('expense', 'old'))).toEqual({ kind });
  // Only the one asked about.
  expect(await marks()).toEqual(['newer']);
});

it.each([
  ['no answer', network(), 'unknown'],
  ['a rate limit', refusal(429), 'unknown'],
  ['the capacity refusal', refusal(409, 'cancellation_limit_reached'), 'full'],
  ['lost access', tripGone(), 'unavailable'],
  ['a refusal', refusal(403), 'failed'],
])('keeps the marker when a check gets %s', async (_name, error, kind) => {
  await markerStorage.add(scope, { clientKey: 'old', createdAt: 1 });
  cancel.mockRejectedValue(error);
  const hook = await writes();

  expect((await run(() => hook.current.check('expense', 'old'))).kind).toBe(kind);
  expect(await marks()).toEqual(['old']);
});

it('removes the marker on a late success after the account changed, and touches no other', async () => {
  let answer!: () => void;
  post.mockImplementation(() => new Promise((resolve) => (answer = () => resolve(expense()))));
  await markerStorage.add({ ...scope, userId: 'u2' }, { clientKey: 'theirs', createdAt: 1 });
  const { result, rerender } = await renderHook(() => useFinanceWrites('t1'), { wrapper });
  let outcome!: Promise<{ kind: string }>;
  await act(async () => {
    outcome = result.current.create(input);
  });

  mockUserId = 'u2';
  await rerender(undefined);
  clearQueryClient(client);
  await act(async () => {
    answer();
    await outcome;
  });

  expect(await outcome).toEqual({ kind: 'ignored' });
  expect(await marks()).toEqual([]);
  expect(await marks({ ...scope, userId: 'u2' })).toEqual(['theirs']);
});

it('sends nothing for an account that changed before the post; only an earlier send stays', async () => {
  const hook = await renderHook(() => useFinanceWrites('t1'), { wrapper });
  const remove = jest.spyOn(markerStorage, 'remove');
  /** A send during whose marker write the account changes. */
  const sendAcrossSwitch = async () => {
    let written!: () => void;
    const add = jest
      .spyOn(markerStorage, 'add')
      .mockImplementationOnce(() => new Promise<void>((resolve) => (written = resolve)));
    let outcome!: Promise<{ kind: string }>;
    await act(async () => {
      outcome = hook.result.current.create(input);
    });
    mockUserId = 'u2';
    await hook.rerender(undefined);
    await act(async () => {
      written();
      await outcome;
    });
    add.mockRestore();
    return outcome;
  };

  expect(await sendAcrossSwitch()).toEqual({ kind: 'ignored' });
  expect(post).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledWith(scope, 'k1');

  mockUserId = 'u1';
  clearQueryClient(client);
  await hook.rerender(undefined);
  await unanswered(hook.result);
  remove.mockClear();
  expect(await sendAcrossSwitch()).toEqual({ kind: 'ignored' });
  expect(remove).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(1);
  remove.mockRestore();
});

it.each([
  ['no answer', network()],
  ['a refusal', refusal(409, 'currency_changed')],
])('keeps the marker when %s arrives after the account changed', async (_name, error) => {
  let fail!: () => void;
  post.mockImplementation(() => new Promise((_, reject) => (fail = () => reject(error))));
  const hook = await renderHook(() => useFinanceWrites('t1'), { wrapper });
  let outcome!: Promise<{ kind: string }>;
  await act(async () => {
    outcome = hook.result.current.create(input);
  });
  mockUserId = 'u2';
  await hook.rerender(undefined);
  await act(async () => {
    fail();
    await outcome;
  });

  expect(await outcome).toEqual({ kind: 'ignored' });
  expect(cancel).not.toHaveBeenCalled();
  expect(await marks()).toEqual(['k1']);
});

it('sends all the same when the storage cannot be read, and settles when it cannot be cleared', async () => {
  const list = jest.spyOn(markerStorage, 'list').mockRejectedValueOnce(new Error('locked'));
  const remove = jest.spyOn(markerStorage, 'remove').mockRejectedValueOnce(new Error('locked'));
  const hook = await writes();

  expect((await run(() => hook.current.create(input))).kind).toBe('created');
  expect(pending()).toBeNull();
  list.mockRestore();
  remove.mockRestore();
  // What could not be removed is simply checked later.
  expect(await marks()).toEqual(['k1']);
});

it('sends no second request with a key while one is in flight, so no refusal can end it', async () => {
  let answer!: () => void;
  post.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(expense()))));
  post.mockRejectedValue(refusal(409, 'currency_changed'));
  // Two screens of the same trip, as a rebuilt dialog and its predecessor.
  const first = await writes();
  const second = await writes();
  let outcome!: Promise<{ kind: string }>;
  await act(async () => {
    outcome = first.current.create(input);
  });

  expect(await run(() => second.current.create(input))).toEqual({ kind: 'ignored' });
  expect(post).toHaveBeenCalledTimes(1);
  expect(await marks()).toEqual(['k1']);
  expect(pending()?.state).toBe('sending');

  await act(async () => {
    answer();
    await outcome;
  });
  expect(await marks()).toEqual([]);
});

it('keeps markers written at the same time apart', async () => {
  await Promise.all(
    ['a', 'b', 'c'].map((clientKey, i) => markerStorage.add(scope, { clientKey, createdAt: i })),
  );
  expect(await marks()).toEqual(['a', 'b', 'c']);
  await Promise.all([markerStorage.remove(scope, 'a'), markerStorage.remove(scope, 'c')]);
  expect(await marks()).toEqual(['b']);
});
