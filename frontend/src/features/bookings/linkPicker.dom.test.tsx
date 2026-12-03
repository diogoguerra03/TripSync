import { useState } from 'react';

import { click, focus, focused, mount, named, press, unmount } from '@/test/dom';

import { LinkPicker } from './LinkPicker';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

afterEach(unmount);

function Picker() {
  const [value, setValue] = useState('');
  return (
    <LinkPicker
      noun="activity"
      value={value}
      savedTitle={null}
      options={[
        { id: 'a', title: 'Fado night' },
        { id: 'b', title: 'Tram 28' },
      ]}
      loading={false}
      failed={false}
      onOpen={() => {}}
      onRetry={() => {}}
      onChange={setValue}
      disabled={false}
      emptyText="None yet."
    />
  );
}

const list = () => document.querySelector('[aria-label="Choose activity"]');
const move = (key: string) => press(document.activeElement!, key);

it('keeps the list while the arrows move through it', async () => {
  await mount(<Picker />);
  await click(named('Link an activity'));
  await focus(named('No activity'));
  await move('ArrowDown');
  await move('ArrowDown');
  expect(focused()).toBe('Tram 28');
  expect(named('Tram 28').getAttribute('aria-checked')).toBe('true');
  expect(list()).not.toBeNull();
});

it('closes on a press and leaves the focus on the button of the list', async () => {
  await mount(<Picker />);
  await click(named('Link an activity'));
  await focus(named('Fado night'));
  await click(named('Fado night'));
  expect(list()).toBeNull();
  expect(focused()).toBe('Change the linked activity');
});
