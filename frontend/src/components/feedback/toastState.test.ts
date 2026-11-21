import {
  initialToastState,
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
      { type: 'remove', id: 'b' },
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
