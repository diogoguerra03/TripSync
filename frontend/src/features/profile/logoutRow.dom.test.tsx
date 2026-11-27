import { click, focus, mount, named, press, unmount } from '@/test/dom';

import { LogoutRow } from './LogoutRow';

/** The "Log out" row from a keyboard, in a real DOM. */

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

afterEach(unmount);

it.each(['Enter', ' '])('is a button that %j activates', async (key) => {
  const onPress = jest.fn();
  await mount(<LogoutRow busy={false} onPress={onPress} />);
  const row = named('Log out');
  expect(row.tagName).toBe('BUTTON');
  // Drawn inside the card, which clips.
  expect(row.getAttribute('data-focus')).toBe('inset');
  await focus(row);
  await press(row, key);
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('keeps the focus while signing out and ignores more presses', async () => {
  const onPress = jest.fn();
  const view = await mount(<LogoutRow busy={false} onPress={onPress} />);
  const row = named('Log out') as HTMLButtonElement;
  await focus(row);
  await view.rerender(<LogoutRow busy onPress={onPress} />);
  await click(row);
  await press(row, 'Enter');

  expect(onPress).not.toHaveBeenCalled();
  expect(row.disabled).toBe(false);
  expect(row.getAttribute('aria-busy')).toBe('true');
  expect(row.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(row);
});
