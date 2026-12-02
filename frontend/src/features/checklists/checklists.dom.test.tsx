/** The checklist controls in a DOM: what exists only there (ARIA, keyboard, focus). */
import { act, useState } from 'react';

import { focus, focused, mount, named, press, unmount } from '@/test/dom';

import { Checkbox } from './Checkbox';
import { ChecklistCard, type ChecklistActions } from './ChecklistCard';
import { QuickAddItem } from './QuickAddItem';
import { item } from './testServer';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

beforeAll(() => {
  Element.prototype.scrollTo = () => {};
});
afterEach(unmount);

const toggled = jest.fn();
function Box({ busy = false }: { busy?: boolean }) {
  const [checked, setChecked] = useState(false);
  return (
    <Checkbox
      label="Passport"
      checked={checked}
      busy={busy}
      onToggle={() => {
        toggled();
        setChecked((now) => !now);
      }}
    />
  );
}

describe('an item checkbox', () => {
  beforeEach(() => toggled.mockReset());

  it('is a named, focusable checkbox that Space and a click each toggle once', async () => {
    await mount(<Box />);
    const box = named('Passport');
    expect(box.getAttribute('role')).toBe('checkbox');
    expect(box.getAttribute('aria-checked')).toBe('false');
    expect(box.getAttribute('tabindex')).toBe('0');

    await focus(box);
    await press(box, ' ');
    expect(toggled).toHaveBeenCalledTimes(1);
    expect(box.getAttribute('aria-checked')).toBe('true');

    await act(async () => box.click());
    expect(toggled).toHaveBeenCalledTimes(2);
  });

  it('keeps the focus while busy, says so and ignores Space and clicks', async () => {
    const view = await mount(<Box />);
    await focus(named('Passport'));
    await view.rerender(<Box busy />);

    const box = named('Passport');
    expect(box.getAttribute('aria-busy')).toBe('true');
    expect(box.getAttribute('aria-disabled')).toBe('true');
    expect(focused()).toBe('Passport');
    await press(box, ' ');
    await act(async () => box.click());
    expect(toggled).not.toHaveBeenCalled();
  });
});

const actions: ChecklistActions = {
  onToggle: jest.fn(),
  onAdd: jest.fn(),
  onEditItem: jest.fn(),
  onDeleteItem: jest.fn(),
  onMoveItem: jest.fn(),
  onRename: jest.fn(),
  onDelete: jest.fn(),
  onMove: jest.fn(),
  onVanish: jest.fn(),
};

const card = (items: ReturnType<typeof item>[], hideCompleted = false) => (
  <ChecklistCard
    {...actions}
    list={{ id: 'l', title: 'Packing', version: 0, canDelete: true, items }}
    canEarlier={false}
    canLater={false}
    hideCompleted={hideCompleted}
    assigneeName={() => 'Bruno'}
    menu={null}
    onMenu={() => {}}
    writing={new Set()}
    disabled={false}
    tripTotal={items.length}
  />
);

const three = () => [item('1', 'One'), item('2', 'Two'), item('3', 'Three')];

describe('a checklist card', () => {
  it('is a named group with a heading, a list of items and named controls', async () => {
    await mount(card([item('1', 'One', { assigneeUserId: 'u' })]));
    expect(document.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Packing');
    expect(document.querySelector('h3')?.textContent).toBe('Packing');
    expect(document.querySelector('[role="list"]')?.getAttribute('aria-label')).toBe(
      'Items of Packing',
    );
    // A list, or an element with that role: react-native-web draws `<ul>` and `<li>`.
    expect(document.querySelectorAll('[role="listitem"], li')).toHaveLength(1);
    expect(named('One, assigned to Bruno').getAttribute('role')).toBe('checkbox');
    expect(named('Actions for One').getAttribute('aria-haspopup')).toBe('menu');
    expect(named('Checklist actions for Packing').getAttribute('aria-expanded')).toBe('false');
    expect(named('Add an item to Packing').tagName).toBe('INPUT');
  });

  it('moves the focus to the next item when the focused one disappears', async () => {
    const view = await mount(card(three()));
    await focus(named('Two'));
    await view.rerender(card([item('1', 'One'), item('3', 'Three')]));
    expect(focused()).toBe('Three');
  });

  it('moves it to the one before when the last item is hidden as done', async () => {
    const view = await mount(card(three(), true));
    await focus(named('Three'));
    await view.rerender(
      card([item('1', 'One'), item('2', 'Two'), item('3', 'Three', { completed: true })], true),
    );
    expect(focused()).toBe('Two');
  });

  it('moves it to the heading when no item is left', async () => {
    const view = await mount(card([item('1', 'One')]));
    await focus(named('Actions for One'));
    await view.rerender(card([]));
    expect(document.activeElement?.textContent).toContain('Packing');
    expect(document.activeElement?.textContent).toContain('No items yet');
  });

  it('leaves the focus alone when another row goes', async () => {
    const view = await mount(card(three()));
    await focus(named('One'));
    await view.rerender(card([item('1', 'One'), item('3', 'Three')]));
    expect(focused()).toBe('One');
  });
});

describe('quick add', () => {
  it('submits on Enter and keeps the focus in the field', async () => {
    const onAdd = jest.fn(async () => ({ kind: 'added' as const }));
    await mount(
      <QuickAddItem
        listTitle="Packing"
        limit={null}
        pending={false}
        disabled={false}
        onAdd={onAdd}
      />,
    );
    const input = named('Add an item to Packing') as HTMLInputElement;
    await focus(input);
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, 'Hat');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(input, 'Enter');
    expect(onAdd).toHaveBeenCalledWith('Hat');
    expect(input.value).toBe('');
    expect(focused()).toBe('Add an item to Packing');
  });
});
