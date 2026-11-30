import { getFinance } from '@/api/finance';

import { ANA, BRUNO, expense, person, settlement, summaryOf } from './testFixtures';
import {
  deleteWarning,
  leaveWarning,
  readForWarning,
  removeWarning,
  WARNING_DEADLINE_MS,
} from './warnings';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/finance', () => ({
  ...jest.requireActual('@/api/finance'),
  getFinance: jest.fn(),
}));

const read = getFinance as jest.Mock;
beforeEach(() => read.mockReset());
afterEach(() => jest.useRealTimers());

const people = () => [person(ANA, 'user-1', 'Ana'), person(BRUNO, 'user-2', 'Bruno')];
const dinner = expense({
  amountMinor: 1000,
  shares: [
    { participantId: ANA, amountMinor: 500 },
    { participantId: BRUNO, amountMinor: 500 },
  ],
});
const open = (me: string) => summaryOf([dinner], { me, people: people() });
const settled = summaryOf([dinner], {
  me: 'user-2',
  people: people(),
  settlements: [settlement({ amountMinor: 500 })],
});
const empty = summaryOf([], { people: people() });

describe('the words', () => {
  it('for leaving say what is owed or owing, settled, or nothing at all', () => {
    expect(leaveWarning(open('user-2'))).toMatch(
      /^You still owe €5\.00 overall\. .*stay on the trip/,
    );
    expect(leaveWarning(open('user-1'))).toMatch(/^You are still owed €5\.00 overall\./);
    expect(leaveWarning(settled)).toMatch(/^You're settled up\. .*history stays/);
    expect(leaveWarning(empty)).toBe('');
  });

  it('for removal name the person, and are silent for somebody with nothing recorded', () => {
    expect(removeWarning(open('user-1'), 'user-2', 'Bruno')).toMatch(
      /^Bruno still owes €5\.00 overall\./,
    );
    expect(removeWarning(open('user-1'), 'user-1', 'Ana')).toMatch(/^Ana is still owed €5\.00/);
    expect(removeWarning(settled, 'user-2', 'Bruno')).toMatch(/^Bruno is settled up\./);
    expect(removeWarning(empty, 'user-2', 'Bruno')).toBe('');
    expect(removeWarning(open('user-1'), 'nobody-prepared', 'Dora')).toBe('');
  });

  it('for deleting always say the records go, more strongly while something is open', () => {
    expect(deleteWarning(open('user-1'))).toEqual({
      unsettled: true,
      message: expect.stringMatching(/Not everyone is settled up.*permanently deleted/),
    });
    for (const summary of [settled, empty]) {
      expect(deleteWarning(summary)).toEqual({
        unsettled: false,
        message: 'Its expenses and payments will be permanently deleted too.',
      });
    }
  });

  it('never take unread figures for zero', () => {
    expect(leaveWarning(null)).toMatch(/couldn't check your balance/);
    expect(removeWarning(null, 'user-2', 'Bruno')).toMatch(/couldn't check their balance/);
    expect(deleteWarning(null).message).toMatch(/couldn't check the expenses.*unsettled balances/);
  });
});

describe('the read', () => {
  it('is a fresh one for the account that asks', async () => {
    read.mockResolvedValue(empty);
    await expect(readForWarning('user-1', 't1')).resolves.toBe(empty);
    expect(read).toHaveBeenCalledWith('t1', expect.anything(), 'user-1');
    await expect(readForWarning(null, 't1')).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('gives nothing when it fails', async () => {
    read.mockRejectedValue(new Error('x'));
    await expect(readForWarning('user-1', 't1')).resolves.toBeNull();
  });

  it('says it is slow, and gives up after the deadline, aborting the request', async () => {
    jest.useFakeTimers();
    let signal: AbortSignal | undefined;
    read.mockImplementation((_t, s) => {
      signal = s;
      return new Promise(() => {});
    });
    const slow = jest.fn();
    const answer = readForWarning('user-1', 't1', slow);
    await jest.advanceTimersByTimeAsync(399);
    expect(slow).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(slow).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(WARNING_DEADLINE_MS);
    await expect(answer).resolves.toBeNull();
    expect(signal?.aborted).toBe(true);
  });

  it('does not announce a quick one', async () => {
    jest.useFakeTimers();
    read.mockResolvedValue(empty);
    const slow = jest.fn();
    await readForWarning('user-1', 't1', slow);
    await jest.advanceTimersByTimeAsync(1000);
    expect(slow).not.toHaveBeenCalled();
  });
});
