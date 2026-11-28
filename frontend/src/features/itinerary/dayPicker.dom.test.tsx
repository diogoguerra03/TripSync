import { useState } from 'react';

import { DatePickerPanel } from '@/features/trips/DateField';
import { click, focus, focused, mount, named, press, unmount } from '@/test/dom';

import { DayPicker } from './DayPicker';

/** Where the calendar puts the keyboard focus, in a real DOM. */

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

afterEach(unmount);

const days = ['2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-05'];

function Days() {
  const [selected, setSelected] = useState(days[0]);
  return (
    <DayPicker
      days={days}
      selected={selected}
      countFor={() => 0}
      onSelect={setSelected}
      panelId="panel"
    />
  );
}

const open = async () => {
  await focus(named('Jump to a date'));
  await click(named('Jump to a date'));
};

it('moves into the calendar and comes back to its button on Escape and on Close', async () => {
  await mount(<Days />);
  await open();
  expect(focused()).toBe('Tuesday 1 June 2027, selected');
  expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true');
  expect(named('Jump to a date').getAttribute('aria-expanded')).toBe('true');
  // What opens is not a menu.
  expect(named('Jump to a date').getAttribute('aria-haspopup')).toBeNull();
  expect(document.querySelector('h3')?.textContent).toBe('June 2027');

  await press(document.activeElement!, 'Escape');
  expect(focused()).toBe('Jump to a date');
  expect(named('Jump to a date').getAttribute('aria-expanded')).toBe('false');

  await open();
  await click(named('Close calendar'));
  expect(focused()).toBe('Jump to a date');
});

it('keeps the focus on a month button that reaches the end of the range', async () => {
  await mount(
    <DatePickerPanel
      label="day"
      value=""
      min={{ y: 2027, m: 3, d: 12 }}
      max={{ y: 2027, m: 4, d: 2 }}
      onSelect={() => {}}
      onClose={() => {}}
    />,
  );
  expect(focused()).toBe('Friday 12 March 2027');
  const next = named('Next month') as HTMLButtonElement;
  await focus(next);
  await click(next);
  expect(document.activeElement).toBe(next);
  expect(next.disabled).toBe(false);
  expect(next.getAttribute('aria-disabled')).toBe('true');
});
