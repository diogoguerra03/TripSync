/** The keyboard and the ARIA of the drag handles, in a DOM. Dragging with a pointer is checked in a browser. */
import { act, useEffect, useState } from 'react';
import { Text } from 'react-native';

import { ToastInternalContext } from '@/components/feedback/toastContext';
import { focus, mount, named, press, unmount } from '@/test/dom';

import { ReorderableList, type ReorderRow } from './ReorderableList';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

afterEach(unmount);

const ROWS: ReorderRow[] = [
  { id: 'a', movable: true, label: 'Alpha' },
  { id: 'b', movable: true, label: 'Bravo' },
  { id: 'done', movable: false, label: 'Done thing' },
  { id: 'c', movable: true, label: 'Charlie' },
];

const said: string[] = [];
const commits: { ids: string[]; moved: string }[] = [];

function List({ rows = ROWS, disabled = false }: { rows?: ReorderRow[]; disabled?: boolean }) {
  const [order, setOrder] = useState(rows.map((r) => r.id));
  const shown = order.map((id) => rows.find((r) => r.id === id)!);
  return (
    <ToastInternalContext
      value={{ announce: (_p: string, text: string) => said.push(text) } as never}
    >
      <ReorderableList
        label="Things"
        rows={shown}
        disabled={disabled}
        onCommit={(ids, moved) => {
          commits.push({ ids, moved });
          setOrder(ids);
          return true;
        }}
        renderRow={(id, handle) => (
          <>
            {handle}
            <Text>{rows.find((r) => r.id === id)!.label}</Text>
          </>
        )}
      />
    </ToastInternalContext>
  );
}

beforeEach(() => {
  said.length = 0;
  commits.length = 0;
});

const handle = (title: string) => named(`Reorder ${title}`);
const order = () =>
  [...document.querySelectorAll('[role="list"] [role="button"]')].map((e) =>
    e.getAttribute('aria-label')?.replace('Reorder ', ''),
  );

describe('the handles', () => {
  it('are on movable rows only and say what they are', async () => {
    await mount(<List />);
    expect(order()).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(handle('Alpha').getAttribute('aria-roledescription')).toBe('drag handle');
    expect(handle('Alpha').getAttribute('aria-pressed')).toBe('false');
    expect(handle('Alpha').getAttribute('aria-label')).toBe('Reorder Alpha');
  });

  it('are not offered for a single movable row', async () => {
    await mount(
      <List
        rows={[
          { id: 'a', movable: true, label: 'Alpha' },
          { id: 'x', movable: false, label: 'Fixed' },
        ]}
      />,
    );
    expect(order()).toEqual([]);
  });

  it('are off while an order is being saved', async () => {
    await mount(<List disabled />);
    await focus(handle('Alpha'));
    await press(handle('Alpha'), ' ');
    await press(handle('Alpha'), 'ArrowDown');
    await press(handle('Alpha'), ' ');
    expect(commits).toEqual([]);
  });
});

describe('the keyboard', () => {
  it('lifts with Space, moves with the arrows past the fixed row, and drops once with Space', async () => {
    await mount(<List />);
    const bravo = handle('Bravo');
    await focus(bravo);
    await press(bravo, ' ');
    expect(bravo.getAttribute('aria-pressed')).toBe('true');
    expect(said.at(-1)).toMatch(/Picked up Bravo, position 2 of 3/);
    await press(bravo, 'ArrowDown');
    expect(said.at(-1)).toBe('Position 3 of 3.');
    // Nothing is sent while moving.
    expect(commits).toEqual([]);
    await press(bravo, ' ');
    expect(commits).toEqual([{ ids: ['a', 'c', 'done', 'b'], moved: 'b' }]);
    expect(said.at(-1)).toMatch(/Dropped\. Bravo, position 3 of 3/);
  });

  it('stops at the first and last place', async () => {
    await mount(<List />);
    const alpha = handle('Alpha');
    await focus(alpha);
    await press(alpha, 'Enter');
    await press(alpha, 'ArrowUp');
    await press(alpha, 'ArrowUp');
    await press(alpha, 'Enter');
    // Dropped where it was: nothing to send.
    expect(commits).toEqual([]);
    expect(said.at(-1)).toBe('Dropped in the same place');
  });

  it('gives up with Escape, and sends nothing', async () => {
    await mount(<List />);
    const alpha = handle('Alpha');
    await focus(alpha);
    await press(alpha, ' ');
    await press(alpha, 'ArrowDown');
    await press(alpha, 'Escape');
    expect(commits).toEqual([]);
    expect(alpha.getAttribute('aria-pressed')).toBe('false');
    expect(said.at(-1)).toBe('Moving cancelled');
  });

  it('gives up when the focus leaves the handle', async () => {
    await mount(<List />);
    const alpha = handle('Alpha');
    await focus(alpha);
    await press(alpha, ' ');
    await act(async () => alpha.blur());
    expect(commits).toEqual([]);
    expect(alpha.getAttribute('aria-pressed')).toBe('false');
  });

  it('ignores other keys', async () => {
    await mount(<List />);
    const alpha = handle('Alpha');
    await focus(alpha);
    await press(alpha, 'ArrowDown');
    await press(alpha, 'a');
    expect(alpha.getAttribute('aria-pressed')).toBe('false');
    expect(commits).toEqual([]);
  });

  it('can be done again on the new order', async () => {
    await mount(<List />);
    let alpha = handle('Alpha');
    await focus(alpha);
    await press(alpha, ' ');
    await press(alpha, 'ArrowDown');
    await press(alpha, ' ');
    alpha = handle('Alpha');
    await focus(alpha);
    await press(alpha, ' ');
    await press(alpha, 'ArrowUp');
    await press(alpha, ' ');
    expect(commits.map((c) => c.ids)).toEqual([
      ['b', 'a', 'done', 'c'],
      ['a', 'b', 'done', 'c'],
    ]);
  });
});

describe('a drag that the list can no longer finish', () => {
  let change: (next: { rows?: ReorderRow[]; disabled?: boolean }) => void = () => {};
  function Changing() {
    const [state, setState] = useState<{ rows: ReorderRow[]; disabled: boolean }>({
      rows: ROWS,
      disabled: false,
    });
    useEffect(() => {
      change = (next) => setState((s) => ({ ...s, ...next }));
    }, []);
    return <List key="same" rows={state.rows} disabled={state.disabled} />;
  }

  it('is given up when the list is disabled meanwhile, and sends nothing', async () => {
    await mount(<Changing />);
    const alpha = handle('Alpha');
    await focus(alpha);
    await press(alpha, ' ');
    await press(alpha, 'ArrowDown');
    await act(async () => change({ disabled: true }));
    expect(commits).toEqual([]);
    expect(said.at(-1)).toBe('Moving cancelled: the list changed.');
    expect(handle('Alpha').getAttribute('aria-pressed')).toBe('false');
  });

  it('is given up when someone else changes which rows can be moved', async () => {
    await mount(<Changing />);
    const alpha = handle('Alpha');
    await focus(alpha);
    await press(alpha, ' ');
    await press(alpha, 'ArrowDown');
    await act(async () =>
      change({ rows: ROWS.map((r) => (r.id === 'b' ? { ...r, movable: false } : r)) }),
    );
    expect(commits).toEqual([]);
    expect(handle('Alpha').getAttribute('aria-pressed')).toBe('false');
  });

  it('does not lift and drop in one go when a key is held down', async () => {
    await mount(<List />);
    const alpha = handle('Alpha');
    await focus(alpha);
    await act(async () => {
      alpha.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true }));
    });
    expect(alpha.getAttribute('aria-pressed')).toBe('false');
    expect(commits).toEqual([]);
  });
});
