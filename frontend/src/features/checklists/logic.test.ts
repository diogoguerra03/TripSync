import type { ChecklistDto } from '@/api/checklists';

import {
  moveWithin,
  newItemLimit,
  newListLimit,
  overallProgress,
  progressLabel,
  progressOf,
  titleProblem,
} from './logic';
import { TEMPLATES } from './templates';
import { item } from './testServer';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const list = (id: string, count: number, done = 0): ChecklistDto => ({
  id,
  title: id,
  version: 0,
  canDelete: true,
  items: Array.from({ length: count }, (_, i) => item(`${id}${i}`, 'x', { completed: i < done })),
});

describe('progress', () => {
  it('counts every item, per checklist and overall', () => {
    expect(progressOf(list('a', 3, 2).items)).toEqual({ done: 2, total: 3 });
    expect(overallProgress([list('a', 3, 2), list('b', 2, 1), list('c', 0)])).toEqual({
      done: 3,
      total: 5,
    });
  });

  it('says empty, partial and complete in words', () => {
    expect(progressLabel({ done: 0, total: 0 })).toBe('No items yet');
    expect(progressLabel({ done: 0, total: 2 })).toBe('0 of 2 done');
    expect(progressLabel({ done: 2, total: 2 })).toBe('All 2 done');
  });
});

describe('moveWithin', () => {
  const all = ['a', 'b', 'c', 'd', 'e'];

  it('swaps neighbours', () => {
    expect(moveWithin(all, all, 'b', 1)).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(moveWithin(all, all, 'b', -1)).toEqual(['b', 'a', 'c', 'd', 'e']);
  });

  it('moves among the shown ones only, leaving hidden ones where they are', () => {
    const shown = ['a', 'c', 'e'];
    expect(moveWithin(all, shown, 'c', 1)).toEqual(['a', 'b', 'e', 'd', 'c']);
    expect(moveWithin(all, shown, 'c', -1)).toEqual(['c', 'b', 'a', 'd', 'e']);
  });

  it('is null past an end or for something not shown', () => {
    expect(moveWithin(all, all, 'a', -1)).toBeNull();
    expect(moveWithin(all, all, 'e', 1)).toBeNull();
    expect(moveWithin(all, ['a'], 'b', 1)).toBeNull();
  });

  it('does not change what it was given', () => {
    const ids = [...all];
    moveWithin(ids, ids, 'b', 1);
    expect(ids).toEqual(all);
  });
});

describe('titles', () => {
  it('normalises before judging, counting code points', () => {
    expect(titleProblem('  ok  ', 10)).toBeNull();
    expect(titleProblem('😀'.repeat(10), 10)).toBeNull();
    expect(titleProblem('x'.repeat(11), 10)).toBe('Use at most 10 characters.');
    expect(titleProblem('  ', 10)).toBe('Enter a title.');
    expect(titleProblem('a\tb', 10)).toBe('Remove characters that are not allowed.');
    expect(titleProblem('a​b', 10)).toBe('Remove characters that are not allowed.');
  });
});

describe('limits', () => {
  it('stops at 20 checklists and at 500 items in the trip', () => {
    expect(newListLimit([], 8)).toBeNull();
    expect(
      newListLimit(
        Array.from({ length: 20 }, (_, i) => list(`l${i}`, 0)),
        0,
      ),
    ).toMatch(/20 checklists/);
    const nearly = Array.from({ length: 5 }, (_, i) => list(`l${i}`, i === 0 ? 96 : 100));
    expect(newListLimit(nearly, 4)).toBeNull();
    expect(newListLimit(nearly, 5)).toMatch(/500 items/);
  });

  it('stops at 100 items in a checklist or 500 in the trip', () => {
    expect(newItemLimit(list('a', 99), 499)).toBeNull();
    expect(newItemLimit(list('a', 100), 100)).toMatch(/full/);
    expect(newItemLimit(list('a', 1), 500)).toMatch(/500/);
  });
});

describe('templates', () => {
  it('offers the four approved ones, all within the server limits', () => {
    expect(TEMPLATES.map((t) => t.label)).toEqual([
      'Blank',
      'Packing list',
      'Before departure',
      'Travel essentials',
    ]);
    for (const template of TEMPLATES) {
      expect(template.items.length).toBeLessThanOrEqual(50);
      expect(new Set(template.items).size).toBe(template.items.length);
      for (const title of template.items) expect(titleProblem(title, 200)).toBeNull();
      if (template.items.length > 0) expect(titleProblem(template.title, 100)).toBeNull();
    }
  });
});
