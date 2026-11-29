/** The expense controls in a DOM: what exists only there (ARIA, keyboard). */
import { useState } from 'react';

import { ChipGroup } from '@/components/ChipGroup';
import { click, focus, focused, mount, named, press, unmount } from '@/test/dom';

import { ParticipantRow } from './ParticipantRows';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

beforeAll(() => {
  Element.prototype.scrollTo = () => {};
});
afterEach(unmount);

const toggled = jest.fn();
function Row() {
  const [checked, setChecked] = useState(true);
  return (
    <ParticipantRow
      person={{ id: 'a', name: 'Ana', former: false }}
      checked={checked}
      disabled={false}
      onToggle={() => {
        toggled();
        setChecked((c) => !c);
      }}
      preview={checked ? '€3.34' : null}
      amount={null}
      onAmount={() => {}}
      amountError={null}
    />
  );
}

it('is a named checkbox that Space and a click each toggle exactly once', async () => {
  toggled.mockReset();
  await mount(<Row />);
  const box = () => document.querySelector<HTMLElement>('[role="checkbox"]')!;
  expect(box().getAttribute('aria-label')).toBe('Ana, €3.34');
  expect(box().getAttribute('aria-checked')).toBe('true');
  expect(box().getAttribute('tabindex')).toBe('0');

  await focus(box());
  await press(box(), ' ');
  expect(toggled).toHaveBeenCalledTimes(1);
  expect(box().getAttribute('aria-checked')).toBe('false');

  await click(box());
  expect(toggled).toHaveBeenCalledTimes(2);
  expect(box().getAttribute('aria-checked')).toBe('true');
});

it('names a compact amount field that shows no label of its own', async () => {
  await mount(
    <ParticipantRow
      person={{ id: 'a', name: 'Ana', former: false }}
      checked
      disabled={false}
      onToggle={() => {}}
      preview={null}
      amount=""
      amountPlaceholder="0.00"
      onAmount={() => {}}
      amountError="Not a valid amount."
    />,
  );
  const input = document.querySelector('input')!;
  expect(input.getAttribute('aria-label')).toBe('Amount for Ana');
  expect(input.hasAttribute('aria-labelledby')).toBe(false);
  expect(input.getAttribute('placeholder')).toBe('0.00');
  expect(document.body.textContent).not.toContain('Amount for Ana');
  const message = document.getElementById(input.getAttribute('aria-describedby')!)!;
  expect(message.textContent).toBe('Not a valid amount.');
});

function Tabs() {
  const [value, setValue] = useState<'a' | 'b' | 'c' | 'd'>('c');
  return (
    <ChipGroup
      label="Trip sections"
      kind="tabs"
      scroll
      value={value}
      onChange={setValue}
      options={[
        { value: 'a', label: 'Overview' },
        { value: 'b', label: 'Itinerary' },
        { value: 'c', label: 'Expenses' },
        { value: 'd', label: 'Members' },
      ]}
    />
  );
}

it('stays one tab list with one tab stop when it scrolls, and the arrows move in it', async () => {
  await mount(<Tabs />);
  const tabs = [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
  expect(document.querySelector('[role="tablist"]')!.getAttribute('aria-label')).toBe(
    'Trip sections',
  );
  expect(tabs.map((t) => t.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1']);
  await focus(named('Expenses'));
  await press(named('Expenses'), 'ArrowRight');
  expect(focused()).toBe('Members');
  // As on the other tab rows, the arrows move and a press chooses.
  await click(named('Members'));
  expect(named('Members').getAttribute('aria-selected')).toBe('true');
});
