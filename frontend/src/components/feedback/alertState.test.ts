import {
  alertReducer,
  initialAlertState,
  settleRequest,
  type AlertAction,
  type AlertState,
  type DialogEntry,
  type PendingRequest,
} from './alertState';

const entry = (key: number): DialogEntry => ({
  key,
  kind: 'confirm',
  options: { variant: 'warning', title: `Dialog ${key}` },
  opener: null,
  closing: false,
});
const start = () => alertReducer(initialAlertState, { type: 'session', key: 'u1' });
const keys = (state: AlertState) => state.dialogs.map((d) => d.key);

describe('alertReducer', () => {
  it('opens a dialog of the current generation', () => {
    const state = start();
    const next = alertReducer(state, {
      type: 'open',
      generation: state.generation,
      entry: entry(1),
    });
    expect(keys(next)).toEqual([1]);
  });

  it('drops a dialog requested for an earlier generation: it can never enter the state', () => {
    const before = start();
    const after = alertReducer(before, { type: 'session', key: 'u2' });
    const next = alertReducer(after, {
      type: 'open',
      generation: before.generation,
      entry: entry(1),
    });
    expect(next).toBe(after);
    expect(next.dialogs).toEqual([]);
  });

  it('a session change clears every dialog, including the ones still fading out', () => {
    let state = start();
    state = alertReducer(state, { type: 'open', generation: 1, entry: entry(1) });
    state = alertReducer(state, { type: 'open', generation: 1, entry: entry(2) });
    state = alertReducer(state, { type: 'close', key: 1 });
    state = alertReducer(state, { type: 'session', key: 'u2' });
    expect(state.dialogs).toEqual([]);
    expect(alertReducer(state, { type: 'session', key: 'u2' })).toBe(state);
  });

  it('close marks the dialog as closing (it stays until removed); closing twice changes nothing', () => {
    let state = start();
    state = alertReducer(state, { type: 'open', generation: 1, entry: entry(1) });
    const closing = alertReducer(state, { type: 'close', key: 1 });
    expect(closing.dialogs[0].closing).toBe(true);
    expect(alertReducer(closing, { type: 'close', key: 1 })).toBe(closing);
    expect(alertReducer(closing, { type: 'close', key: 99 })).toBe(closing);
    expect(keys(alertReducer(closing, { type: 'remove', key: 1 }))).toEqual([]);
    expect(alertReducer(closing, { type: 'remove', key: 99 })).toBe(closing);
  });
});

describe('settleRequest', () => {
  function setup() {
    const dispatched: AlertAction[] = [];
    const pending = new Map<number, PendingRequest>();
    const answers: boolean[] = [];
    return { dispatched, pending, answers, dispatch: (a: AlertAction) => dispatched.push(a) };
  }

  it('closes the dialog and resolves the request with the answer', () => {
    const s = setup();
    s.pending.set(1, { generation: 1, resolve: (v) => s.answers.push(v) });
    settleRequest(s.pending, s.dispatch, 1, true);
    expect(s.dispatched).toEqual([{ type: 'close', key: 1 }]);
    expect(s.answers).toEqual([true]);
    expect(s.pending.size).toBe(0);
  });

  it('with no pending entry it STILL closes the dialog (it would be stuck on screen otherwise)', () => {
    const s = setup();
    settleRequest(s.pending, s.dispatch, 7, false);
    expect(s.dispatched).toEqual([{ type: 'close', key: 7 }]);
    expect(s.answers).toEqual([]);
  });

  it('resolves at most once, however often it is settled', () => {
    const s = setup();
    s.pending.set(1, { generation: 1, resolve: (v) => s.answers.push(v) });
    settleRequest(s.pending, s.dispatch, 1, false);
    settleRequest(s.pending, s.dispatch, 1, true);
    settleRequest(s.pending, s.dispatch, 1, true);
    expect(s.answers).toEqual([false]);
  });

  it('a dialog left in the state without a request is removed from the screen by settling it', () => {
    let state = start();
    state = alertReducer(state, { type: 'open', generation: 1, entry: entry(1) });
    const pending = new Map<number, PendingRequest>(); // nobody waits for it any more
    settleRequest(pending, (action) => (state = alertReducer(state, action)), 1, false);
    expect(state.dialogs.every((d) => d.closing)).toBe(true);
    state = alertReducer(state, { type: 'remove', key: 1 });
    expect(state.dialogs).toEqual([]);
  });
});
