import {
  initialToastState,
  timeLeft,
  toastReducer,
  type NewToast,
  type ToastAction,
  type ToastState,
} from './toastState';
import { MAX_QUEUED, MAX_VISIBLE } from './toastTypes';

const toast = (id: string, duration: number | null = 4_500): NewToast => ({
  id,
  title: id,
  variant: 'info',
  duration,
  createdAt: 0,
});

function run(actions: ToastAction[], from?: ToastState) {
  let state = from ?? toastReducer(initialToastState, { type: 'session', key: 'u1' });
  for (const action of actions) state = toastReducer(state, action);
  return state;
}
const show = (id: string, duration: number | null = 4_500, generation = 1): ToastAction => ({
  type: 'show',
  generation,
  toast: toast(id, duration),
});
const ids = (list: { id: string }[]) => list.map((t) => t.id);

describe('toastReducer', () => {
  it('shows up to MAX_VISIBLE toasts, oldest first, and queues the rest', () => {
    const state = run(['a', 'b', 'c', 'd', 'e'].map((id) => show(id)));
    expect(MAX_VISIBLE).toBe(3);
    expect(ids(state.active)).toEqual(['a', 'b', 'c']);
    expect(ids(state.queue)).toEqual(['d', 'e']);
  });

  it('promotes the oldest queued toast when one is removed', () => {
    const state = run([
      ...['a', 'b', 'c', 'd', 'e'].map((id) => show(id)),
      { type: 'remove', id: 'b', now: 0 },
    ]);
    expect(ids(state.active)).toEqual(['a', 'c', 'd']);
    expect(ids(state.queue)).toEqual(['e']);
  });

  it('dismiss marks a visible toast as leaving (it keeps its slot until removed)', () => {
    const state = run([show('a'), { type: 'dismiss', generation: 1, id: 'a' }]);
    expect(state.active[0]).toMatchObject({ id: 'a', leaving: true });
  });

  it('dismiss drops a queued toast at once', () => {
    const state = run([
      ...['a', 'b', 'c', 'd'].map((id) => show(id)),
      { type: 'dismiss', generation: 1, id: 'd' },
    ]);
    expect(state.queue).toEqual([]);
  });

  it('dismissAll leaves every visible toast and empties the queue', () => {
    const state = run([
      ...['a', 'b', 'c', 'd'].map((id) => show(id)),
      { type: 'dismissAll', generation: 1 },
    ]);
    expect(state.active.every((t) => t.leaving)).toBe(true);
    expect(state.queue).toEqual([]);
  });

  it('a toast with the id of a visible one replaces it in place and bumps rev', () => {
    const state = run([
      show('a'),
      show('b'),
      { type: 'show', generation: 1, toast: { ...toast('a'), title: 'changed' } },
    ]);
    expect(ids(state.active)).toEqual(['a', 'b']);
    expect(state.active[0]).toMatchObject({ title: 'changed', rev: 1, leaving: false });
  });

  it('replacing a toast that is leaving brings it back', () => {
    const state = run([show('a'), { type: 'dismiss', generation: 1, id: 'a' }, show('a')]);
    expect(state.active).toHaveLength(1);
    expect(state.active[0].leaving).toBe(false);
  });

  it('a toast with the id of a queued one replaces it in the queue', () => {
    const state = run([
      ...['a', 'b', 'c', 'd'].map((id) => show(id)),
      { type: 'show', generation: 1, toast: { ...toast('d'), title: 'changed' } },
    ]);
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0].title).toBe('changed');
  });

  describe('the queue is bounded', () => {
    it('drops the oldest waiting toast when it is full', () => {
      const all = Array.from({ length: MAX_VISIBLE + MAX_QUEUED + 2 }, (_, i) => `t${i}`);
      const state = run(all.map((id) => show(id)));
      expect(state.active).toHaveLength(MAX_VISIBLE);
      expect(state.queue).toHaveLength(MAX_QUEUED);
      expect(ids(state.queue)).toEqual(all.slice(MAX_VISIBLE + 2));
    });

    it('prefers dropping a timed toast over a persistent one', () => {
      const state = run([
        ...['a', 'b', 'c'].map((id) => show(id)),
        show('p1', null),
        show('t1'),
        show('p2', null),
        show('t2'),
        show('p3', null),
        show('new'),
      ]);
      expect(ids(state.queue)).toEqual(['p1', 'p2', 't2', 'p3', 'new']);
    });

    it('never pushes persistent toasts out for a timed newcomer: the newcomer is refused', () => {
      const state = run([
        ...['a', 'b', 'c'].map((id) => show(id)),
        ...Array.from({ length: MAX_QUEUED }, (_, i) => show(`p${i}`, null)),
        show('timed'),
      ]);
      expect(ids(state.queue)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    });

    it('drops the oldest persistent one only for another persistent toast', () => {
      const state = run([
        ...['a', 'b', 'c'].map((id) => show(id)),
        ...Array.from({ length: MAX_QUEUED }, (_, i) => show(`p${i}`, null)),
        show('p5', null),
      ]);
      expect(ids(state.queue)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    });
  });

  describe('sessions', () => {
    it('a new session key clears everything and advances the generation', () => {
      const before = run(['a', 'b', 'c', 'd'].map((id) => show(id)));
      const after = toastReducer(before, { type: 'session', key: 'u2' });
      expect(after.active).toEqual([]);
      expect(after.queue).toEqual([]);
      expect(after.generation).toBe(before.generation + 1);
      expect(after.sessionKey).toBe('u2');
    });

    it('the same key changes nothing', () => {
      const before = run([show('a')]);
      expect(toastReducer(before, { type: 'session', key: 'u1' })).toBe(before);
    });

    it('actions made for an earlier generation do nothing', () => {
      const before = run([show('a')]);
      const next = toastReducer(before, { type: 'session', key: 'u2' });
      expect(toastReducer(next, show('stale', 4_500, before.generation))).toBe(next);
      expect(toastReducer(next, { type: 'dismissAll', generation: before.generation })).toBe(next);
    });
  });
});

/** The clocks live in the state: a viewport only draws them. */
describe('toast clocks', () => {
  const at = (now: number, id: string, duration: number | null = 4_000): ToastAction => ({
    type: 'show',
    generation: 1,
    toast: { ...toast(id, duration), createdAt: now },
  });
  const hold = (
    id: string,
    source: 'hover' | 'focus',
    value: boolean,
    now: number,
  ): ToastAction => ({ type: 'hold', id, source, value, now });
  const find = (state: ToastState, id: string) => state.active.find((t) => t.id === id)!;

  it('a shown toast starts running with its whole lifetime; a persistent one has no clock', () => {
    const state = run([at(1_000, 'a'), at(1_000, 'p', null)]);
    expect(find(state, 'a')).toMatchObject({ remaining: 4_000, since: 1_000 });
    expect(timeLeft(find(state, 'a'), 2_500)).toBe(2_500);
    expect(find(state, 'p')).toMatchObject({ remaining: null, since: null });
    expect(timeLeft(find(state, 'p'), 9_999)).toBeNull();
  });

  it('hover pauses it, keeping the time left, and leaving resumes from there', () => {
    let state = run([at(0, 'a'), hold('a', 'hover', true, 3_000)]);
    expect(find(state, 'a')).toMatchObject({ remaining: 1_000, since: null, hovered: true });
    expect(timeLeft(find(state, 'a'), 50_000)).toBe(1_000);
    state = run([hold('a', 'hover', false, 60_000)], state);
    expect(find(state, 'a')).toMatchObject({ remaining: 1_000, since: 60_000 });
  });

  it('hover and focus are separate reasons: it runs again only when both are gone', () => {
    let state = run([at(0, 'a'), hold('a', 'hover', true, 1_000), hold('a', 'focus', true, 2_000)]);
    state = run([hold('a', 'hover', false, 3_000)], state);
    expect(find(state, 'a').since).toBeNull();
    state = run([hold('a', 'focus', false, 4_000)], state);
    expect(find(state, 'a')).toMatchObject({ remaining: 3_000, since: 4_000 });
  });

  it('a hold that changes nothing returns the very same state (no re-render)', () => {
    const state = run([at(0, 'a')]);
    expect(toastReducer(state, hold('a', 'hover', false, 10))).toBe(state);
    expect(toastReducer(state, hold('missing', 'hover', true, 10))).toBe(state);
  });

  it('the app in the background stops every clock and bringing it back starts them again', () => {
    let state = run([
      at(0, 'a'),
      at(0, 'b', 10_000),
      { type: 'appActive', active: false, now: 1_000 },
    ]);
    expect(state.appActive).toBe(false);
    expect(find(state, 'a')).toMatchObject({ remaining: 3_000, since: null });
    expect(find(state, 'b')).toMatchObject({ remaining: 9_000, since: null });
    // A toast shown while the app is in the background waits as well.
    state = run([at(5_000, 'c')], state);
    expect(find(state, 'c')).toMatchObject({ remaining: 4_000, since: null });
    state = run([{ type: 'appActive', active: true, now: 30_000 }], state);
    expect(find(state, 'a')).toMatchObject({ remaining: 3_000, since: 30_000 });
    expect(find(state, 'c')).toMatchObject({ remaining: 4_000, since: 30_000 });
    expect(toastReducer(state, { type: 'appActive', active: true, now: 31_000 })).toBe(state);
  });

  it('a replaced toast gets a full lifetime again but keeps the user holding it', () => {
    const state = run([at(0, 'a'), hold('a', 'hover', true, 1_000), at(2_000, 'a')]);
    expect(find(state, 'a')).toMatchObject({ remaining: 4_000, since: null, hovered: true });
  });

  it('a waiting toast has no running clock; it starts when it gets a slot', () => {
    const many = ['a', 'b', 'c', 'd'].map((id) => at(0, id));
    let state = run(many);
    expect(state.queue[0]).toMatchObject({ id: 'd', remaining: 4_000, since: null });
    state = run([{ type: 'remove', id: 'a', now: 9_000 }], state);
    expect(find(state, 'd')).toMatchObject({ remaining: 4_000, since: 9_000 });
  });

  it('survives a session change: the app is still in the background', () => {
    const state = run([
      { type: 'appActive', active: false, now: 0 },
      { type: 'session', key: 'u2' },
    ]);
    expect(state.appActive).toBe(false);
  });
});

describe('revoking a scope', () => {
  const scoped = (id: string, scope: string): ToastAction => ({
    type: 'show',
    generation: 1,
    toast: { ...toast(id), scope },
  });
  const revoke: ToastAction = { type: 'revoke', generation: 1, scope: 'trip:a', now: 0 };

  it('removes its messages at once, shown or waiting, and leaves the others', () => {
    const state = run([
      scoped('a1', 'trip:a'),
      scoped('b1', 'trip:b'),
      show('plain'),
      scoped('a2', 'trip:a'),
      scoped('b2', 'trip:b'),
      revoke,
    ]);
    expect(ids(state.active)).toEqual(['b1', 'plain', 'b2']);
    expect(state.queue).toEqual([]);
  });

  it('refuses new ones until restored', () => {
    const revoked = run([revoke, scoped('a1', 'trip:a'), scoped('b1', 'trip:b')]);
    expect(ids(revoked.active)).toEqual(['b1']);
    const restored = run(
      [{ type: 'restore', generation: 1, scope: 'trip:a' }, scoped('a2', 'trip:a')],
      revoked,
    );
    expect(ids(restored.active)).toEqual(['b1', 'a2']);
  });

  it('is forgotten with the session', () => {
    const state = run([revoke, { type: 'session', key: 'u2' }]);
    expect(state.revoked).toEqual([]);
  });
});
