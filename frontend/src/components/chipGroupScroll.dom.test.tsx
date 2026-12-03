import { act } from 'react';

import { mount, named, unmount } from '@/test/dom';

import { ChipGroup } from './ChipGroup';

/**
 * The row that scrolls sideways. jsdom has no layout, so what react-native-web would measure is
 * handed to the handlers it keeps on each element.
 */

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

type Layout = (event: { nativeEvent: { layout: { x: number; width: number } } }) => void;

const scrolls: number[] = [];
beforeAll(() => {
  Element.prototype.scroll = function (options?: ScrollToOptions | number) {
    scrolls.push((options as ScrollToOptions).left ?? 0);
  } as Element['scroll'];
});
beforeEach(() => (scrolls.length = 0));
afterEach(unmount);

const handler = (node: Element) =>
  (node as unknown as { __reactLayoutHandler: Layout }).__reactLayoutHandler;
const report = (layout: Layout, x: number, width: number) =>
  act(async () => layout({ nativeEvent: { layout: { x, width } } }));

const options = ['a', 'b', 'c'].map((value) => ({ value, label: value }));
const group = (value: string) => (
  <ChipGroup
    label="Group"
    kind="choice"
    scroll
    options={options}
    value={value}
    onChange={() => {}}
  />
);

/** A 100 wide room over three 80 wide chips: only the first is whole at the start. */
async function laidOut() {
  const view = await mount(group('a'));
  const frame = document.querySelector('[role="radiogroup"]')!;
  let outer: Element | null = frame.parentElement;
  while (outer && !handler(outer)) outer = outer.parentElement;
  // The scroll view itself listens too: the frame is the outermost one that does.
  while (outer?.parentElement && handler(outer.parentElement)) outer = outer.parentElement;
  await report(handler(outer!), 0, 100);
  for (const [i, v] of options.entries()) await report(handler(named(v.value)), i * 80, 80);
  scrolls.length = 0;
  return view;
}

it('brings the chosen chip into sight', async () => {
  const view = await laidOut();
  await view.rerender(group('c'));
  expect(scrolls).toEqual([136]);
});

it('is not scrolled back by a measurement that was asked for before the choice changed', async () => {
  const view = await laidOut();
  // react-native-web takes the handler, measures, and calls it a moment later.
  const late = handler(named('a'));
  await view.rerender(group('c'));
  await report(late, 0, 80);
  expect(scrolls).toEqual([136]);
});
