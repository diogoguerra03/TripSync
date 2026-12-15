import {
  amongBefore,
  isMovable,
  layoutOf,
  overlayOrder,
  placeAmong,
  sameOrder,
  stepAmong,
  withMoved,
  type Slot,
} from './dragOrder';

const slot = (id: string, movable = true): Slot => ({ id, movable });
// a, b, [done], c, [cancelled], d
const group = [
  slot('a'),
  slot('b'),
  slot('done', false),
  slot('c'),
  slot('gone', false),
  slot('d'),
];

describe('isMovable', () => {
  it('is planned and untimed only', () => {
    expect(isMovable({ status: 'PLANNED', startTime: null })).toBe(true);
    expect(isMovable({ status: 'COMPLETED', startTime: null })).toBe(false);
    expect(isMovable({ status: 'CANCELLED', startTime: null })).toBe(false);
    expect(isMovable({ status: 'PLANNED', startTime: '09:00' })).toBe(false);
  });
});

describe('withMoved', () => {
  it('moves down among the movable rows and leaves the others where they are', () => {
    expect(withMoved(group, 'a', 2)).toEqual(['b', 'c', 'done', 'a', 'gone', 'd']);
  });

  it('moves up', () => {
    expect(withMoved(group, 'd', 0)).toEqual(['d', 'a', 'done', 'b', 'gone', 'c']);
  });

  it('puts a row back where it was when dropped in its own place', () => {
    expect(withMoved(group, 'b', 1)).toEqual(group.map((s) => s.id));
    expect(withMoved(group, 'c', 2)).toEqual(group.map((s) => s.id));
  });

  it('never moves a completed or cancelled row, whatever is moved', () => {
    for (const id of ['a', 'b', 'c', 'd']) {
      for (let among = 0; among < 4; among += 1) {
        const next = withMoved(group, id, among);
        expect(next[2]).toBe('done');
        expect(next[4]).toBe('gone');
        expect([...next].sort()).toEqual(group.map((s) => s.id).sort());
      }
    }
  });

  it('clamps a place beyond the ends', () => {
    expect(withMoved(group, 'a', 99)).toEqual(['b', 'c', 'done', 'd', 'gone', 'a']);
    expect(withMoved(group, 'd', -3)).toEqual(['d', 'a', 'done', 'b', 'gone', 'c']);
  });

  it('applies several moves one after the other', () => {
    const once = withMoved(group, 'a', 2);
    const twice = withMoved(
      once.map((id) => group.find((s) => s.id === id)!),
      'd',
      0,
    );
    expect(twice).toEqual(['d', 'b', 'done', 'c', 'gone', 'a']);
  });

  it('has nothing to do for one movable row', () => {
    const one = [slot('x'), slot('y', false)];
    expect(withMoved(one, 'x', 0)).toEqual(['x', 'y']);
  });
});

describe('amongBefore', () => {
  it('counts the rows whose middle is above the dragged middle', () => {
    const others = [
      { id: 'a', centre: 20 },
      { id: 'b', centre: 90 },
      { id: 'c', centre: 160 },
    ];
    expect(amongBefore(10, others)).toBe(0);
    expect(amongBefore(100, others)).toBe(2);
    expect(amongBefore(500, others)).toBe(3);
  });
});

describe('stepAmong and placeAmong', () => {
  it('steps over rows that cannot move', () => {
    expect(stepAmong(group, 'b', 1)).toBe(2);
    expect(withMoved(group, 'b', stepAmong(group, 'b', 1)!)).toEqual([
      'a',
      'c',
      'done',
      'b',
      'gone',
      'd',
    ]);
  });

  it('is null at the ends and for a row that cannot move', () => {
    expect(stepAmong(group, 'a', -1)).toBeNull();
    expect(stepAmong(group, 'd', 1)).toBeNull();
    expect(stepAmong(group, 'done', 1)).toBeNull();
  });

  it('says the place among the movable ones', () => {
    expect(placeAmong(group, 'c')).toEqual({ place: 3, of: 4 });
  });
});

describe('layoutOf and sameOrder', () => {
  it('stacks the rows with the gap', () => {
    expect(layoutOf(['b', 'a'], { a: 50, b: 80 }, 10, 8)).toEqual({ b: 10, a: 98 });
  });

  it('compares orders', () => {
    expect(sameOrder(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameOrder(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameOrder(['a'], ['a', 'b'])).toBe(false);
  });
});

describe('overlayOrder', () => {
  it('gives the listed activities the positions of their place, and leaves the rest', () => {
    const list = [
      { id: 'a', position: 0, date: 'x' },
      { id: 'b', position: 1, date: 'x' },
      { id: 'z', position: 7, date: 'y' },
    ];
    expect(overlayOrder(list, ['b', 'a'])).toEqual([
      { id: 'a', position: 1, date: 'x' },
      { id: 'b', position: 0, date: 'x' },
      { id: 'z', position: 7, date: 'y' },
    ]);
    // The list itself is not touched.
    expect(list[0].position).toBe(0);
  });
});
